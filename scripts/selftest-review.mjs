/* Offline checks for review/: evidence ledger, validation, screens, packet and review rules. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { recompute } from '../review/evidence.mjs';
import { buildReviewPacket, MAX_REVIEW_NOTES, REVIEW_OUTCOMES, reviewStateFor, validateReviewSubmission } from '../review/index.mjs';
import { renderReviewMarkdown } from '../review/report.mjs';
import {
  schemaProhibitedFields,
  screenComplianceClaims,
  screenDecisionLanguage,
  screenInputsForProhibitedBases,
  screenNarrativeForProhibitedBases,
} from '../review/screens.mjs';
import { validateLoanData } from '../review/validation.mjs';
import { loadConfig, loadSchema, workingDir } from './lib/load-core.mjs';

let failed = 0;
const check = (name, cond, detail = '') => {
  console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond ? '' : '  <- ' + detail));
  if (!cond) failed++;
};

const base = JSON.parse(readFileSync(join(workingDir, 'examples', 'cypress-ridge.draft-memo.json'), 'utf8'));
const config = loadConfig();
const clone = (o) => structuredClone(o);
const deepFreeze = (o) => { Object.values(o).forEach((v) => v && typeof v === 'object' && deepFreeze(v)); return Object.freeze(o); };
const withNarrative = (strengths, weaknesses = [], regarding = null) => {
  const m = clone(base);
  m.narrative_support = { regarding_summary: regarding, strengths, weaknesses };
  m._narrative_fact_check = [];
  return m;
};
const ids = (packet, category) => packet.flags.filter((f) => f.category === category).map((f) => f.id);

// --- packet basics ------------------------------------------------------------
console.log('review packet — synthetic cypress-ridge case');
const packet = buildReviewPacket(deepFreeze(clone(base)), { config });
const ev = (id) => packet.evidence.find((e) => e.id === id);
check('builds from a deep-frozen memo (input never mutated)', !!packet);
check('never carries a credit decision', packet.automated_credit_decision === null, String(packet.automated_credit_decision));
check('status is pending human review', packet.status === 'draft_pending_human_review', packet.status);
check('notice disclaims decisions and compliance claims', /does not approve, deny, or recommend/.test(packet.notice) && /makes no claim/.test(packet.notice), packet.notice);
check('every computed figure recomputes consistently', packet.evidence.filter((e) => e.integrity).every((e) => e.integrity === 'consistent'),
  JSON.stringify(packet.evidence.filter((e) => e.integrity && e.integrity !== 'consistent')));
check('DSCR exposes its formula and inputs', /÷ annual debt service/.test(ev('financial_analysis.dscr').formula) && ev('financial_analysis.dscr').inputs.length === 2, '');
check('DSCR value matches the independent recomputation', ev('financial_analysis.dscr').value === recompute(base)['financial_analysis.dscr'], '');
check('extracted figures cite the job documents', ev('loan_summary.loan_amount_requested').source_documents.length === 7, '');
check('extracted figures are labelled as AI-extracted', ev('financial_analysis.net_income').provenance === 'extracted', '');
check('configured DSCR minimum carries its provenance status', ev('financial_analysis.dscr_minimum_required').threshold_status === 'illustrative_default', '');
check('a missing figure is labelled missing, not zero', ev('financial_analysis.number_of_months').provenance === 'missing' && ev('financial_analysis.number_of_months').value === null, '');

const obsText = packet.threshold_observations.map((o) => o.observation).join(' ');
check('observations never use pass/fail/decision words', !/\b(pass|passes|fail|fails|approv\w*|den(y|ied)|eligible|ineligible)\b/i.test(obsText), obsText);
check('below-minimum DSCR described neutrally', obsText.includes('DSCR (after distributions) of 0.96 is below the configured minimum of 1.20'), obsText);
check('observation names the threshold as an illustrative default', obsText.includes('an illustrative default, not a lender policy'), obsText);
check('no maximum LTV configured -> no comparison made', obsText.includes('No maximum is configured, so no comparison is made'), obsText);

const tokens = new Set(base.extraction_meta.fields_needing_review.map((e) => e.trim().split(/[\s(]/)[0]));
check('one acknowledgement flag per uncertain field', ids(packet, 'field_review').length === tokens.size, `${ids(packet, 'field_review').length} vs ${tokens.size}`);
check('an uncertain input propagates to the figures computed from it',
  ev('financial_analysis.ebitda_before_distributions').review_reasons.includes('input needs review: financial_analysis.other_income_expenses'), '');
check('assumed 12 months is called out on annual debt service',
  ev('financial_analysis.annual_debt_service').review_reasons.some((r) => r.includes('12 assumed')), '');
check('illustrative DSCR minimum must be acknowledged', packet.review_requirements.required_acknowledgements.includes('threshold:dscr_minimum_required'), '');
check('invented benchmark in the narrative is flagged', packet.flags.some((f) => f.category === 'narrative_unsupported_figure' && f.message.includes('"700"')), '');
check('info flags do not require acknowledgement', packet.flags.filter((f) => f.severity === 'info').every((f) => !f.requires_acknowledgement), '');
check('uncertainty level with reasons', ['low', 'medium', 'high'].includes(packet.uncertainty.level) && packet.uncertainty.reasons.length > 0, JSON.stringify(packet.uncertainty));
check('no blockers on the clean synthetic case', packet.review_requirements.can_accept_draft === true, JSON.stringify(packet.review_requirements.blockers));
check('fingerprint is stable for the same memo', buildReviewPacket(clone(base), { config }).fingerprint === packet.fingerprint, '');
const moved = clone(base); moved.loan_summary.loan_amount_requested = 1200000;
check('fingerprint changes when a figure changes', buildReviewPacket(moved, { config }).fingerprint !== packet.fingerprint, '');
// SBA-M3 regression (audit probe E13): the fingerprint binds the whole draft.
check('fingerprint is a SHA-256 hex digest', /^[0-9a-f]{64}$/.test(packet.fingerprint), packet.fingerprint);
const rewritten = clone(base); rewritten.narrative_support.strengths[0] = 'A different claim about the borrower.';
check('fingerprint changes when the narrative is rewritten', buildReviewPacket(rewritten, { config }).fingerprint !== packet.fingerprint, '');
const renamed = clone(base); renamed.loan_summary.borrower_legal_name = 'Another Borrower, LLC';
check('fingerprint changes when the borrower name changes', buildReviewPacket(renamed, { config }).fingerprint !== packet.fingerprint, '');
const reordered = Object.fromEntries(Object.entries(clone(base)).reverse());
check('fingerprint ignores object key order (canonical JSON)', buildReviewPacket(reordered, { config }).fingerprint === packet.fingerprint, '');
let threw = '';
try { buildReviewPacket(null); } catch (e) { threw = e.message; }
check('a missing memo is rejected with a clear error', threw.includes('expected the draft memo object'), threw);
const noConfig = buildReviewPacket(clone(base));
check('without config, threshold origin is reported as unknown (still flagged)', noConfig.flags.some((f) => f.id === 'threshold:dscr_minimum_required' && /not recorded/.test(f.message)), '');

// --- SBA-H2: a model-stated annual debt service (audit probe E12) ---------------
{
  const stated = clone(base);
  stated.financial_analysis = { ...stated.financial_analysis, monthly_debt_payment_total: null, annual_debt_service: 200000, ebitda_before_distributions: 640000, ebitda_after_distributions: 460000, dscr: 2.3, dscr_before_distributions: 3.2 };
  const p = buildReviewPacket(stated, { config });
  const e = (id) => p.evidence.find((x) => x.id === id);
  const ads = e('financial_analysis.annual_debt_service');
  check('a stated annual debt service is labelled extracted, not computed', ads.provenance === 'extracted', ads.provenance);
  check('…with integrity stated_not_recomputable', ads.integrity === 'stated_not_recomputable', ads.integrity);
  check('…and a review reason saying why', ads.needs_review && ads.review_reasons.some((r) => r.includes('stated by the extraction model')), JSON.stringify(ads.review_reasons));
  check('DSCR rows derived from it carry a needs-review reason', ['financial_analysis.dscr', 'financial_analysis.dscr_before_distributions'].every((id) =>
    e(id).unverified_inputs.includes('financial_analysis.annual_debt_service') && e(id).review_reasons.some((r) => r.includes('stated by the model'))), '');
  check('the ratio arithmetic itself is still verified', e('financial_analysis.dscr').integrity === 'consistent', e('financial_analysis.dscr').integrity);
  const f = p.flags.find((x) => x.id === 'integrity:financial_analysis.annual_debt_service');
  check('a warning flag integrity:<id> is raised and must be acknowledged', f && f.severity === 'warning' && p.review_requirements.required_acknowledgements.includes(f.id), JSON.stringify(f));
  const obs = p.threshold_observations.filter((o) => o.metric.includes('dscr')).map((o) => o.observation).join(' ');
  check('no DSCR threshold comparison is shown for it', !/above|below|equal to/.test(obs) && obs.includes('could not be recomputed'), obs);
  check('uncertainty names the stated figure', p.uncertainty.reasons.some((r) => r.includes('stated by the model')), JSON.stringify(p.uncertainty.reasons));
  check('a computed debt service (cypress-ridge) raises no such flag', !packet.flags.some((x) => x.id === 'integrity:financial_analysis.annual_debt_service'), '');
}

// --- SBA-M4: other income / (expense) sign convention ---------------------------
{
  const f = packet.flags.find((x) => x.id === 'normalization:financial_analysis.other_income_expenses');
  check('a non-zero other income/(expense) raises a warning needing acknowledgement', f && f.severity === 'warning' && f.requires_acknowledgement, JSON.stringify(f));
  check('…that explains the sign convention and asks whether it recurs', f && /positive adds to cash/.test(f.message) && /recurring/.test(f.message) && f.message.includes('-$15,000'), f && f.message);
  const zero = clone(base); zero.financial_analysis = { ...zero.financial_analysis, other_income_expenses: 0, ebitda_before_distributions: 655000, ebitda_after_distributions: 475000, dscr: 0.9896, dscr_before_distributions: 1.3646 };
  check('zero or missing other income/(expense) raises none', !buildReviewPacket(zero, { config }).flags.some((x) => x.category === 'cash_flow_normalization'), '');
}

// --- SBA-M1 / SBA-H3: pipeline diagnostics reach the reviewer -------------------
{
  const diag = clone(base);
  diag._pipeline = { validation: {
    schema_issues: [
      { path: 'guarantors.0.net_worth', severity: 'warning', message: 'guarantors.0.net_worth: expected number or null, got object' },
      { path: 'financial_analysis', severity: 'blocker', message: 'financial_analysis: expected object, got string (required field)' },
    ],
    coercions: [{ path: 'financial_analysis.net_income', original: '$1.2M', value: null, action: 'nulled', message: 'financial_analysis.net_income: expected a plain number, got "$1.2M" -- set to null' }],
    warnings: [{ code: 'max_tokens', message: 'Response hit max_tokens (16000)' }],
  } };
  diag._narrative_issues = [{ code: 'normalized', message: 'strengths.0: an object was dropped (expected text)' }, { code: 'truncated', message: 'The narrative response was cut off.' }];
  const p = buildReviewPacket(diag, { config });
  const f = (id) => p.flags.find((x) => x.id === id);
  check('an optional-field schema issue becomes a warning flag', f('schema:guarantors.0.net_worth') && f('schema:guarantors.0.net_worth').severity === 'warning', '');
  check('a required-section type error becomes a blocker', f('schema:financial_analysis') && f('schema:financial_analysis').severity === 'blocker', '');
  check('a coercion becomes a warning flag', f('coercion:financial_analysis.net_income') && f('coercion:financial_analysis.net_income').requires_acknowledgement, '');
  check('extraction truncation (max_tokens) is a blocker', f('truncation:extraction') && f('truncation:extraction').severity === 'blocker', '');
  check('narrative truncation is a blocker', f('truncation:narrative') && f('truncation:narrative').severity === 'blocker', '');
  check('a narrative normalisation issue is a warning', f('narrative-normalization:0') && f('narrative-normalization:0').severity === 'warning', '');
  check('blockers stop acceptance', p.review_requirements.can_accept_draft === false && p.review_requirements.blockers.length === 3, JSON.stringify(p.review_requirements.blockers));
  check('uncertainty names the cut-off response', p.uncertainty.reasons.includes('a model response was cut off'), JSON.stringify(p.uncertainty.reasons));
  const legacy = clone(base);
  legacy._pipeline = { validation: { schema_issues: ['missing required key: collateral'], coercions: ['x: coerced "1" -> 1'], warnings: ['Response hit max_tokens (16000) — the extracted object may be truncated.'] } };
  const lp = buildReviewPacket(legacy, { config });
  check('older drafts with string diagnostics are still flagged', ['schema:0', 'coercion:0', 'truncation:extraction'].every((id) => lp.flags.some((x) => x.id === id)), JSON.stringify(lp.flags.map((x) => x.id)));
  check('flag ids stay unique', new Set(p.flags.map((x) => x.id)).size === p.flags.length, '');
}

// --- integrity ------------------------------------------------------------------
console.log('\nintegrity — stored figures are recomputed, not trusted');
const tampered = clone(base); tampered.financial_analysis.dscr = 1.45;
const tp = buildReviewPacket(tampered, { config });
check('a tampered DSCR is a blocker', tp.review_requirements.blockers.includes('integrity:financial_analysis.dscr'), JSON.stringify(tp.review_requirements.blockers));
check('a blocked draft cannot be accepted', tp.review_requirements.can_accept_draft === false, '');
check('no threshold comparison is shown for a mismatched figure',
  tp.threshold_observations.find((o) => o.metric === 'financial_analysis.dscr').observation.includes('no comparison is shown'), '');

// --- validation -------------------------------------------------------------------
console.log('\ninput validation — plausibility of extracted values');
const vfor = (mutate) => { const m = clone(base); mutate(m); return validateLoanData(m); };
const has = (list, idPart, sev) => list.some((i) => i.id.includes(idPart) && (!sev || i.severity === sev));
check('clean synthetic case has no validation blockers', !validateLoanData(base).some((i) => i.severity === 'blocker'), JSON.stringify(validateLoanData(base)));
check('non-positive loan amount is a blocker', has(vfor((m) => { m.loan_summary.loan_amount_requested = 0; }), 'non-positive', 'blocker'), '');
check('missing loan amount is a warning', has(vfor((m) => { m.loan_summary.loan_amount_requested = null; }), 'missing', 'warning'), '');
check('credit score outside 300–850 is flagged', has(vfor((m) => { m.guarantors[0].credit_score = 900; }), 'credit-score-range'), '');
check('ownership over 100% is flagged', has(vfor((m) => { m.principal_ownership = [{ ownership_pct: 70 }, { ownership_pct: 60 }]; }), 'ownership-sum'), '');
check('PFS that does not reconcile is flagged', has(vfor((m) => { m.guarantors[0].net_worth = 500000; }), 'pfs-reconcile'), '');
check('LTV over 100% is flagged', has(vfor((m) => { m.collateral.ltv_pct = 120; }), 'ltv-over-100'), '');
check('months outside 1–12 is flagged', has(vfor((m) => { m.financial_analysis.number_of_months = 18; }), 'months-range'), '');
check('negative appraised value is flagged', has(vfor((m) => { m.collateral.appraised_value = -5; }), 'negative'), '');
check('projection-based financials are flagged', has(vfor((m) => { m.borrower_financial_basis = { basis: 'projection_no_activity' }; }), 'projection-basis'), '');
check('implausible interest rate is flagged', has(vfor((m) => { m.loan_structure = { ...m.loan_structure, current_rate_pct: 85 }; }), 'rate-unusual'), '');
check('non-object memo is a blocker', has(validateLoanData([]), 'not-an-object', 'blocker'), '');

// --- screens ------------------------------------------------------------------------
console.log('\nscreens — decision language, compliance claims, prohibited bases');
const dl = (s) => screenDecisionLanguage(withNarrative([s])).length > 0;
check('"should be approved" is decision language', dl('The loan should be approved.'), '');
check('"recommended for approval" is decision language', dl('Recommended for approval.'), '');
check('"ineligible" is decision language', dl('The borrower is ineligible.'), '');
check('"revenue declined" is not decision language', !dl('Revenue declined 4% in 2024.'), '');
check('"eligibility could not be confirmed" is not decision language', !dl('SBA size-standard eligibility could not be confirmed from the file.'), '');
const cc = (s) => screenComplianceClaims(withNarrative([s])).length > 0;
check('"complies with SBA SOP" is a compliance claim', cc('The file fully complies with SBA SOP requirements.'), '');
check('"SBA-compliant" is a compliance claim', cc('Structure is SBA-compliant.'), '');
check('a neutral threshold sentence is not a compliance claim', !cc('DSCR of 0.96 is below the configured minimum of 1.20.'), '');

const pb = (s) => screenNarrativeForProhibitedBases(withNarrative([s])).map((h) => h.category);
const cats = pb('The principal, a 62-year-old married woman, has deep community ties.');
check('age, marital status and sex are all detected', ['age', 'marital_status', 'sex_gender'].every((c) => cats.includes(c)), JSON.stringify(cats));
check('ordinary business text is not flagged', pb('Dental office with 21 employees and stable revenue.').length === 0, JSON.stringify(pb('Dental office with 21 employees and stable revenue.')));
check('"minority interest" (finance term) is not flagged', pb('Guarantor holds a minority interest in an affiliate.').length === 0, '');
check('"female" does not double-count as "male"', JSON.stringify(pb('A female-owned business.')) === JSON.stringify(['sex_gender']), JSON.stringify(pb('A female-owned business.')));
check('citizenship in the narrative is reported for review', pb('Both shareholders are U.S. citizens.').includes('citizenship_immigration'), '');
const inputMemo = clone(base);
inputMemo.eligibility_checks.notes = 'Guarantor uses a wheelchair.';
check('prohibited-basis words in borrower-derived input are found', screenInputsForProhibitedBases(inputMemo).some((h) => h.location === 'eligibility_checks.notes' && h.category === 'disability_health'), '');
check('input screen does not scan the narrative', !screenInputsForProhibitedBases(withNarrative(['a married woman'])).some((h) => h.location.startsWith('narrative')), '');
check('input findings require a summary acknowledgement', buildReviewPacket(inputMemo, { config }).review_requirements.required_acknowledgements.includes('fair-lending-input:summary'), '');
check('extraction schema asks for no prohibited-basis characteristic', schemaProhibitedFields(loadSchema()).length === 0, JSON.stringify(schemaProhibitedFields(loadSchema())));
check('schema guard catches a prohibited field if one is added',
  schemaProhibitedFields({ properties: { guarantors: { type: 'array', items: { properties: { applicant_race: {}, marital_status: {} } } } } }).length === 2, '');

// --- review submission ----------------------------------------------------------------
console.log('\nhuman review — what a reviewer can record');
const required = packet.review_requirements.required_acknowledgements;
const submit = (s) => validateReviewSubmission(packet, s);
check('no outcome is a credit decision', REVIEW_OUTCOMES.every((o) => !/approv|den(y|ied)|declin|fund/.test(o)), REVIEW_OUTCOMES.join(','));
check('a loan decision is not an accepted outcome', !submit({ outcome: 'approve_loan', acknowledged_flags: required, attestation: true }).ok, '');
check('accepting without acknowledgements is refused', submit({ outcome: 'draft_accepted', acknowledged_flags: [], attestation: true }).errors.some((e) => e.includes('still need your acknowledgement')), '');
check('accepting without the attestation is refused', submit({ outcome: 'draft_accepted', acknowledged_flags: required }).errors.some((e) => e.includes('attestation')), '');
const ok = submit({ outcome: 'draft_accepted', acknowledged_flags: [...required].reverse(), attestation: true, notes: ' Checked against PFS.\u0007 ', packet_fingerprint: packet.fingerprint });
check('a complete acceptance is valid', ok.ok, JSON.stringify(ok.errors));
check('the record is bound to the packet fingerprint', ok.record && ok.record.packet_fingerprint === packet.fingerprint, '');
check('acknowledgements are stored sorted and de-duplicated', ok.record && JSON.stringify(ok.record.acknowledged_flags) === JSON.stringify([...new Set(required)].sort()), '');
check('control characters are stripped from notes', ok.record && ok.record.notes === 'Checked against PFS.', JSON.stringify(ok.record && ok.record.notes));
check('unknown flag ids are refused', !submit({ outcome: 'changes_requested', acknowledged_flags: ['made-up'], notes: 'Please fix the DSCR inputs.' }).ok, '');
check('requesting changes needs an explanation', !submit({ outcome: 'changes_requested', notes: 'no' }).ok, '');
check('requesting changes with an explanation needs no acknowledgements', submit({ outcome: 'changes_requested', notes: 'Months covered must be confirmed.', packet_fingerprint: packet.fingerprint }).ok, '');
check('a submission without the packet fingerprint is refused (SBA-M3)', submit({ outcome: 'changes_requested', notes: 'Months covered must be confirmed.' }).errors.some((e) => e.includes('packet_fingerprint is required')), '');
check('rejecting the draft needs an explanation', !submit({ outcome: 'draft_rejected' }).ok, '');
check('overlong notes are refused', !submit({ outcome: 'draft_rejected', notes: 'x'.repeat(MAX_REVIEW_NOTES + 1) }).ok, '');
check('a stale fingerprint is refused', submit({ outcome: 'changes_requested', notes: 'Months covered must be confirmed.', packet_fingerprint: 'deadbeef' }).errors.some((e) => e.includes('changed since you opened it')), '');
check('a non-object submission is refused', !validateReviewSubmission(packet, 'accept').ok, '');
check('acks must be an array', !submit({ outcome: 'changes_requested', notes: 'Months covered must be confirmed.', acknowledged_flags: 'all' }).ok, '');
const tpRequired = tp.review_requirements.required_acknowledgements;
check('a draft with blockers cannot be accepted even with every acknowledgement',
  validateReviewSubmission(tp, { outcome: 'draft_accepted', acknowledged_flags: tpRequired, attestation: true }).errors.some((e) => e.includes('blocking issues')), '');

console.log('\nstored review state');
const row = { outcome: 'draft_accepted', packet_fingerprint: packet.fingerprint, acknowledged_flags: ['a'], created_at: '2026-12-11T00:00:00Z', reviewed_by: 'u1' };
const state = reviewStateFor(packet, row, 'u1');
check('a current review is not stale', state && state.stale === false, JSON.stringify(state));
check('the viewer is told whether the review is theirs', state.reviewed_by_you === true && reviewStateFor(packet, row, 'u2').reviewed_by_you === false, '');
check('a review of an older draft is stale', reviewStateFor(packet, { outcome: 'draft_accepted', packet_fingerprint: 'old' }).stale === true, '');
check('no stored outcome -> no review', reviewStateFor(packet, {}) === null, '');

console.log('\nreport rendering');
const md = renderReviewMarkdown(packet, { memo: base, title: 'Test' });
check('report leads with the notice', md.includes(packet.notice), '');
check('report includes the evidence ledger and fingerprint', md.includes('## Evidence ledger') && md.includes(packet.fingerprint), '');
check('report escapes table pipes', !renderReviewMarkdown({ ...packet, evidence: [{ ...packet.evidence[0], label: 'a|b' }] }, { memo: base }).includes('| a|b |'), '');
check('report includes page-level source excerpts when available', renderReviewMarkdown({
  ...packet,
  evidence: [{ ...packet.evidence[0], source_references: [{ document: 'return.pdf', page: 3, excerpt: 'Net income | $525,000' }] }],
}, { memo: base }).includes('Source: p. 3 · return.pdf · “Net income \\| $525,000”'), '');
check('report escapes untrusted HTML in source excerpts', !renderReviewMarkdown({
  ...packet,
  evidence: [{ ...packet.evidence[0], source_references: [{ document: 'return.pdf', page: 3, excerpt: '<script>alert(1)</script>' }] }],
}, { memo: base }).includes('<script>'), '');
const deceptiveMarkdown = renderReviewMarkdown({
  ...packet,
  evidence: [{ ...packet.evidence[0], source_references: [{ document: 'return.pdf', page: 3, excerpt: '![open](https://example.test)' }] }],
}, { memo: base });
check('report source excerpts cannot create Markdown links or images', !deceptiveMarkdown.includes('![open](https://example.test)'), '');
check('borrower name source is included in the report', renderReviewMarkdown(packet, {
  memo: { ...base, loan_summary: { borrower_legal_name: 'Synthetic Borrower', loan_amount_requested: 1 } },
  borrowerReferences: [{ document: 'request.pdf', page: 1, excerpt: 'Applicant: Synthetic Borrower' }],
}).includes('Borrower source:'), '');
check('report cells use readable separators instead of escaped HTML tags', !md.includes('&lt;br&gt;'), '');

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
