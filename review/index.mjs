/*
 * Review packet: everything a human underwriter needs to check an AI-assisted
 * draft credit memo -- and the rules for recording their review of it.
 *
 *   buildReviewPacket(memo, { config })  -> packet (pure; never mutates memo)
 *   validateReviewSubmission(packet, s)  -> { ok, errors, record }
 *   reviewStateFor(packet, stored)       -> the stored review, marked stale if the draft changed
 *
 * The packet never contains a credit decision. `automated_credit_decision` is
 * always null and the only outcomes a reviewer can record are about the DRAFT
 * (accepted for the file / changes requested / rejected). The credit decision
 * itself happens outside this system, by people, under the lender's policy.
 */

import { createHash } from 'node:crypto';

import { buildEvidence, getPath, isNum, STATED_NOT_RECOMPUTABLE, thresholdObservations } from './evidence.mjs';
import {
  screenComplianceClaims,
  screenDecisionLanguage,
  screenInputsForProhibitedBases,
  screenNarrativeForProhibitedBases,
} from './screens.mjs';
import { validateLoanData } from './validation.mjs';

// 2: SHA-256 fingerprint over the whole draft; stated-figure and pipeline-diagnostic flags.
export const PACKET_VERSION = 2;
export const REVIEW_OUTCOMES = Object.freeze(['draft_accepted', 'changes_requested', 'draft_rejected']);
export const MAX_REVIEW_NOTES = 4000;
const MIN_NOTES_FOR_CHANGES = 10;

export const NOTICE =
  'AI-assisted DRAFT for review by a qualified human underwriter. This system does not approve, deny, ' +
  'or recommend credit decisions, and it makes no claim that a file meets SBA program or regulatory requirements.';

const BASIS_LABEL = {
  race_color_ethnicity: 'race, color or ethnicity',
  religion: 'religion',
  national_origin: 'national origin',
  sex_gender: 'sex or gender',
  marital_status: 'marital status',
  age: 'age',
  disability_health: 'disability or health',
  public_assistance: 'receipt of public assistance',
  familial_status: 'familial status',
  sexual_orientation_gender_identity: 'sexual orientation or gender identity',
  citizenship_immigration: 'citizenship or immigration status',
};
const basisLabel = (c) => BASIS_LABEL[c] || c.replace(/_/g, ' ');

const flag = (id, severity, category, message, extra = {}) => ({
  id,
  severity,
  category,
  message,
  requires_acknowledgement: severity !== 'info',
  ...extra,
});

function fieldReviewFlags(meta) {
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(meta.fields_needing_review) ? meta.fields_needing_review : []) {
    if (typeof entry !== 'string' || !entry.trim()) continue;
    const token = entry.trim().split(/[\s(]/)[0];
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(flag('field:' + token, 'warning', 'field_review',
      `The extraction step marked this field as uncertain: ${entry.trim()}. Check it against the source document.`));
  }
  return out;
}

const usd = (v) => (v < 0 ? '-$' : '$') + Math.abs(Math.round(v)).toLocaleString('en-US');

function integrityFlags(evidence) {
  const out = [];
  for (const e of evidence) {
    if (e.integrity === 'mismatch') {
      out.push(flag('integrity:' + e.id, 'blocker', 'integrity',
        `Stored ${e.label} (${e.value}) differs from an independent recomputation (${e.recomputed_value}). The draft is stale or was altered; regenerate it.`));
    } else if (e.integrity === STATED_NOT_RECOMPUTABLE) {
      const dependents = evidence.filter((d) => (d.unverified_inputs || []).includes(e.id)).map((d) => d.label);
      const shown = e.unit === 'usd' ? usd(e.value) : String(e.value);
      out.push(flag('integrity:' + e.id, 'warning', 'integrity',
        `${e.label} (${shown}) was stated by the extraction model and could not be recomputed by code ` +
          `(${e.id === 'financial_analysis.annual_debt_service' ? 'no monthly debt payment figure was extracted' : 'its inputs are missing'}). ` +
          'Confirm it against the source documents (e.g. the debt schedule)' +
          (dependents.length ? `; ${dependents.join(' and ')} use it and are shown without a threshold comparison.` : '.')));
    }
  }
  return out;
}

/*
 * Cash-flow normalisation (SBA-M4). other_income_expenses is added to EBITDA
 * as extracted: positive adds to cash available for debt service, negative
 * reduces it. Whether an item is recurring, and whether it is already inside
 * net income, is a judgement the documents rarely state, so any non-zero
 * value needs a reviewer to confirm it.
 */
function cashFlowNormalizationFlags(memo) {
  const v = getPath(memo, 'financial_analysis.other_income_expenses');
  if (!isNum(v) || v === 0) return [];
  return [flag('normalization:financial_analysis.other_income_expenses', 'warning', 'cash_flow_normalization',
    `Other income / (expense) of ${usd(v)} is added to EBITDA as extracted (sign convention: positive adds to cash ` +
      'available for debt service, negative reduces it). Confirm the sign, that the item is not already inside net income, ' +
      'and whether it is recurring: a one-time gain should not raise recurring cash flow, and a non-recurring expense is ' +
      'commonly added back.')];
}

function thresholdFlags(evidence) {
  const out = [];
  const dscrMin = evidence.find((e) => e.id === 'financial_analysis.dscr_minimum_required');
  if (dscrMin && dscrMin.value !== null && dscrMin.threshold_status !== 'lender_policy') {
    out.push(flag('threshold:dscr_minimum_required', 'warning', 'threshold_provenance',
      dscrMin.threshold_status === 'illustrative_default'
        ? `The DSCR minimum (${dscrMin.value}) is an illustrative default, not your institution's policy. Replace it in config/underwriting-config.json.`
        : `The origin of the DSCR minimum (${dscrMin.value}) is not recorded. Confirm it matches your institution's policy.`));
  }
  const dscr = evidence.find((e) => e.id === 'financial_analysis.dscr');
  if (dscr && dscr.value === null) {
    out.push(flag('missing:dscr', 'warning', 'missing_key_figure', 'DSCR could not be computed from the extracted data; see the calculation notes.'));
  }
  return out;
}

function confidenceFlag(meta) {
  const c = meta.overall_confidence;
  if (c === 'high') return [];
  if (c === 'medium') return [flag('confidence:overall', 'info', 'model_confidence', 'The extraction step reported MEDIUM overall confidence.')];
  return [flag('confidence:overall', 'warning', 'model_confidence',
    c === 'low' ? 'The extraction step reported LOW overall confidence.' : 'The extraction step did not report a confidence level.')];
}

function narrativeFlags(memo) {
  const out = [];
  (Array.isArray(memo._narrative_fact_check) ? memo._narrative_fact_check : []).forEach((msg, i) => {
    out.push(flag('narrative-figure:' + i, 'warning', 'narrative_unsupported_figure',
      `Narrative fact-check: ${msg} Verify the figure or remove it.`));
  });
  for (const h of screenDecisionLanguage(memo)) {
    out.push(flag('decision-language:' + h.location, 'warning', 'decision_language',
      `Narrative uses decision language ("${h.term}") in “${h.excerpt}” Drafts must describe, not decide.`, { location: h.location }));
  }
  for (const h of screenComplianceClaims(memo)) {
    out.push(flag('compliance-claim:' + h.location, 'warning', 'compliance_claim',
      `Narrative asserts compliance ("${h.term}") in “${h.excerpt}” This system cannot establish compliance; remove it or verify independently.`, { location: h.location }));
  }
  return out;
}

function fairLendingFlags(memo) {
  const out = [];
  for (const h of screenNarrativeForProhibitedBases(memo)) {
    const why = h.category === 'citizenship_immigration'
      ? 'Citizenship may be used only for the program-eligibility question, never as a credit strength or weakness.'
      : 'Remove it unless it is strictly necessary and permitted; it must not influence the credit analysis.';
    out.push(flag(`fair-lending-output:${h.location}:${h.category}`, 'warning', 'prohibited_basis_output',
      `Narrative references ${basisLabel(h.category)} ("${h.term}") in “${h.excerpt}” ${why}`, { location: h.location }));
  }
  const inputs = screenInputsForProhibitedBases(memo);
  for (const h of inputs) {
    out.push(flag(`fair-lending-input:${h.location}:${h.category}`, 'info', 'prohibited_basis_input',
      `Borrower-derived text at ${h.location} references ${basisLabel(h.category)} ("${h.term}").`, { location: h.location }));
  }
  if (inputs.length) {
    out.push(flag('fair-lending-input:summary', 'warning', 'prohibited_basis_input',
      `Borrower-derived text mentions ${inputs.length} item(s) related to prohibited bases for credit decisions. ` +
        'Confirm none of them shaped the figures or the narrative.'));
  }
  return out;
}

/*
 * Pipeline diagnostics (SBA-M1, SBA-H3). n8n stores them with the draft:
 *   _pipeline.validation.schema_issues  [{ path, severity, message }]  (strings in older drafts)
 *   _pipeline.validation.coercions      [{ path, action, message }]    (strings in older drafts)
 *   _pipeline.validation.warnings       [{ code, message }]            (strings in older drafts)
 *   _narrative_issues                   [{ code: 'normalized' | 'truncated', message }]
 * A truncated model response, or a required section of the wrong type, is a
 * blocker; every other diagnostic is a warning the reviewer acknowledges.
 */
const asList = (v) => (Array.isArray(v) ? v : []);
const messageOf = (entry) => (typeof entry === 'string' ? entry : entry && typeof entry.message === 'string' ? entry.message : JSON.stringify(entry));

function uniqueIds(flags) {
  const seen = new Map();
  return flags.map((f) => {
    const n = seen.get(f.id) || 0;
    seen.set(f.id, n + 1);
    return n ? { ...f, id: f.id + ':' + (n + 1) } : f;
  });
}

function pipelineFlags(memo) {
  const validation = (memo._pipeline && memo._pipeline.validation) || {};
  const out = [];
  asList(validation.schema_issues).forEach((issue, i) => {
    const path = issue && typeof issue.path === 'string' ? issue.path : String(i);
    const severity = issue && issue.severity === 'blocker' ? 'blocker' : 'warning';
    out.push(flag('schema:' + path, severity, 'schema_validation',
      `The extraction output did not match the schema: ${messageOf(issue)}.` +
        (severity === 'blocker' ? ' A required section has the wrong type, so figures built from it cannot be trusted; regenerate the draft.' : ' Check this field against the source document.')));
  });
  asList(validation.coercions).forEach((c, i) => {
    const path = c && typeof c.path === 'string' ? c.path : String(i);
    out.push(flag('coercion:' + path, 'warning', 'coercion',
      `The pipeline changed a value the extraction step returned in the wrong format: ${messageOf(c)}. Confirm the figure against the source document.`));
  });
  asList(validation.warnings).forEach((w, i) => {
    const truncated = (w && w.code === 'max_tokens') || /max_tokens|truncat/i.test(messageOf(w));
    out.push(truncated
      ? flag('truncation:extraction', 'blocker', 'truncation',
        `The extraction response was cut off (${messageOf(w)}). Fields may be missing or incomplete; regenerate the draft.`)
      : flag('pipeline-warning:' + i, 'warning', 'pipeline_warning', `Extraction warning: ${messageOf(w)}`));
  });
  asList(memo._narrative_issues).forEach((issue, i) => {
    out.push(issue && issue.code === 'truncated'
      ? flag('truncation:narrative', 'blocker', 'truncation', `${messageOf(issue)} Regenerate the narrative.`)
      : flag('narrative-normalization:' + i, 'warning', 'narrative_normalization',
        `The narrative returned by the model was reshaped before use: ${messageOf(issue)}. Check the drafted prose.`));
  });
  return uniqueIds(out);
}

function calculationNoteFlags(memo) {
  return (Array.isArray(memo.calculation_notes) ? memo.calculation_notes : []).map((n, i) =>
    flag('calc-note:' + i, 'info', 'calculation_note', String(n)));
}

/** Review-priority heuristic (not a probability of error). */
function assessUncertainty(memo, evidence, flags) {
  const meta = memo.extraction_meta || {};
  const reasons = [];
  let score = 0;
  const add = (pts, why) => { if (pts > 0) { score += pts; reasons.push(why); } };

  const conf = meta.overall_confidence;
  add(conf === 'low' ? 3 : conf === 'medium' ? 1 : conf === 'high' ? 0 : 2, `extraction confidence reported as ${conf || 'unreported'}`);
  const nReview = flags.filter((f) => f.category === 'field_review').length;
  add(Math.min(3, Math.ceil(nReview / 3)), `${nReview} field(s) marked uncertain by the extraction step`);
  add(flags.some((f) => f.category === 'integrity' && f.severity === 'blocker') ? 3 : 0, 'a stored figure disagrees with its recomputation');
  add(flags.some((f) => f.category === 'integrity' && f.severity === 'warning') ? 2 : 0, 'a key figure was stated by the model and could not be recomputed');
  const dscr = evidence.find((e) => e.id === 'financial_analysis.dscr');
  add(dscr && dscr.value === null ? 2 : 0, 'DSCR could not be computed');
  add(flags.some((f) => f.category === 'narrative_unsupported_figure') ? 1 : 0, 'narrative contains figures not found in the data');
  const projection = (memo.borrower_financial_basis || {}).basis === 'projection_no_activity';
  add(projection ? 2 : 0, 'financials are projections, not filed returns');
  const vBlockers = flags.filter((f) => f.category === 'validation' && f.severity === 'blocker').length;
  const vWarnings = flags.filter((f) => f.category === 'validation' && f.severity === 'warning').length;
  add(vBlockers ? 3 : 0, `${vBlockers} validation blocker(s)`);
  add(Math.min(2, vWarnings), `${vWarnings} validation warning(s)`);
  add(flags.some((f) => f.category === 'truncation') ? 3 : 0, 'a model response was cut off');
  const nPipeline = flags.filter((f) => ['schema_validation', 'coercion', 'narrative_normalization', 'pipeline_warning'].includes(f.category)).length;
  add(Math.min(2, nPipeline), `${nPipeline} schema, coercion or narrative-shape diagnostic(s) from the pipeline`);

  return {
    level: score <= 1 ? 'low' : score <= 4 ? 'medium' : 'high',
    score,
    model_reported_confidence: conf || null,
    reasons,
    note: 'Review-priority heuristic combining the signals listed; it is not a statistical estimate of error.',
  };
}

/** JSON with object keys sorted at every depth, so equal data always serialises identically. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map((v) => canonicalJson(v === undefined ? null : v)).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).filter((k) => value[k] !== undefined).sort()
      .map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
  }
  return JSON.stringify(value === undefined ? null : value);
}

/**
 * SHA-256 (hex) over the canonical JSON of the whole stored draft (figures,
 * narrative, names, pipeline diagnostics), the flag ids and the evidence
 * ledger. Any change to the draft, or to what the review layer derives from
 * it, gives a new fingerprint, so a stored review made against another
 * version is reported as stale.
 */
export function fingerprintOf(memo, evidence, flags) {
  const canonical = canonicalJson([PACKET_VERSION, memo, flags.map((f) => f.id), evidence]);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function buildReviewPacket(memo, { config = null } = {}) {
  if (!memo || typeof memo !== 'object' || Array.isArray(memo)) {
    throw new TypeError('buildReviewPacket: expected the draft memo object');
  }
  const meta = memo.extraction_meta || {};
  const evidence = buildEvidence(memo, config);
  const validation = validateLoanData(memo).map((v) => flag(v.id, v.severity, 'validation', v.message, { field: v.field }));

  const flags = [
    ...integrityFlags(evidence),
    ...pipelineFlags(memo),
    ...validation,
    ...thresholdFlags(evidence),
    ...cashFlowNormalizationFlags(memo),
    ...confidenceFlag(meta),
    ...fieldReviewFlags(meta),
    ...narrativeFlags(memo),
    ...fairLendingFlags(memo),
    ...calculationNoteFlags(memo),
  ];

  const blockers = flags.filter((f) => f.severity === 'blocker').map((f) => f.id);
  return {
    packet_version: PACKET_VERSION,
    status: 'draft_pending_human_review',
    automated_credit_decision: null,
    notice: NOTICE,
    source_documents: Array.isArray(meta.source_documents) ? meta.source_documents.slice() : [],
    evidence,
    threshold_observations: thresholdObservations(evidence),
    uncertainty: assessUncertainty(memo, evidence, flags),
    flags,
    review_requirements: {
      required_acknowledgements: flags.filter((f) => f.requires_acknowledgement).map((f) => f.id),
      blockers,
      can_accept_draft: blockers.length === 0,
      allowed_outcomes: REVIEW_OUTCOMES.slice(),
    },
    fingerprint: fingerprintOf(memo, evidence, flags),
  };
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/**
 * Validates a reviewer's submission against the packet they were shown.
 * submission: { outcome, acknowledged_flags: string[], notes: string, attestation: boolean, packet_fingerprint: string }
 */
export function validateReviewSubmission(packet, submission) {
  const errors = [];
  const s = submission && typeof submission === 'object' && !Array.isArray(submission) ? submission : null;
  if (!s) return { ok: false, errors: ['The review must be a JSON object.'], record: null };

  const outcome = s.outcome;
  if (!REVIEW_OUTCOMES.includes(outcome)) errors.push('outcome must be one of: ' + REVIEW_OUTCOMES.join(', ') + '.');

  const known = new Set(packet.flags.map((f) => f.id));
  const acks = Array.isArray(s.acknowledged_flags) ? s.acknowledged_flags : null;
  if (s.acknowledged_flags !== undefined && !acks) errors.push('acknowledged_flags must be an array of flag ids.');
  const ackList = acks || [];
  if (ackList.some((a) => typeof a !== 'string')) errors.push('acknowledged_flags must contain only strings.');
  const unknown = ackList.filter((a) => typeof a === 'string' && !known.has(a));
  if (unknown.length) errors.push('Unknown flag id(s): ' + unknown.slice(0, 5).join(', ') + '. Reload the draft.');
  const ackSet = new Set(ackList.filter((a) => typeof a === 'string' && known.has(a)));

  if (s.notes !== undefined && typeof s.notes !== 'string') errors.push('notes must be a string.');
  const notes = (typeof s.notes === 'string' ? s.notes : '').replace(CONTROL_CHARS, '').trim();
  if (notes.length > MAX_REVIEW_NOTES) errors.push(`notes must be at most ${MAX_REVIEW_NOTES} characters.`);

  // Required: a review is only meaningful against the exact draft the reviewer saw.
  if (typeof s.packet_fingerprint !== 'string' || !s.packet_fingerprint) {
    errors.push('packet_fingerprint is required. Reload the draft and review it again.');
  } else if (s.packet_fingerprint !== packet.fingerprint) {
    errors.push('The draft changed since you opened it. Reload it and review again.');
  }

  if (outcome === 'draft_accepted') {
    if (!packet.review_requirements.can_accept_draft) {
      errors.push('This draft has blocking issues and cannot be accepted; request changes or reject it.');
    }
    const missing = packet.review_requirements.required_acknowledgements.filter((id) => !ackSet.has(id));
    if (missing.length) errors.push(`${missing.length} flag(s) still need your acknowledgement before the draft can be accepted.`);
    if (s.attestation !== true) {
      errors.push('Confirm the attestation: you checked the flagged items against the source documents and understand this draft is not a credit decision.');
    }
  } else if (REVIEW_OUTCOMES.includes(outcome) && notes.length < MIN_NOTES_FOR_CHANGES) {
    errors.push('Explain what needs to change (at least ' + MIN_NOTES_FOR_CHANGES + ' characters).');
  }

  if (errors.length) return { ok: false, errors, record: null };
  return {
    ok: true,
    errors: [],
    // Column names of loan_job_reviews (supabase/schema.sql).
    record: {
      outcome,
      notes: notes || null,
      acknowledged_flags: [...ackSet].sort(),
      packet_fingerprint: packet.fingerprint,
    },
  };
}

/**
 * A loan_job_reviews row as the UI should show it. `stale` when the draft
 * changed after this review was recorded (its packet fingerprint differs).
 */
export function reviewStateFor(packet, row, viewerId = null) {
  if (!row || !row.outcome) return null;
  return {
    outcome: row.outcome,
    notes: row.notes ?? null,
    acknowledged_flags: Array.isArray(row.acknowledged_flags) ? row.acknowledged_flags : [],
    reviewed_at: row.created_at ?? null,
    reviewed_by_you: viewerId ? row.reviewed_by === viewerId : null,
    stale: Boolean(packet && row.packet_fingerprint && row.packet_fingerprint !== packet.fingerprint),
  };
}

