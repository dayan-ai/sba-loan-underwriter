/*
 * Evidence ledger: where every key figure in a draft credit memo came from.
 *
 * Each figure is tagged with its provenance -- `extracted` (read from the
 * borrower documents by the AI extraction step), `computed` (arithmetic done
 * in code from extracted inputs), `configured` (a threshold from
 * config/underwriting-config.json) or `missing`. Computed figures are
 * recomputed here independently of n8n/lib/extraction-core.js, so a stale or
 * tampered stored value shows up as an integrity mismatch instead of being
 * trusted. A "computed" slot that holds a value the code could NOT derive from
 * its inputs (the model stated it, e.g. an annual debt service with no monthly
 * payment figure) is labelled `extracted` with integrity
 * `stated_not_recomputable`, and every figure computed from it lists it in
 * `unverified_inputs`.
 *
 * Pure functions; the input memo is never mutated.
 */

const MONEY_TOLERANCE = 0.01;
const RATIO_TOLERANCE = 0.0001;
const PERCENT_TOLERANCE = 0.01;
const DEFAULT_MONTHS = 12;

/**
 * One row of the evidence ledger. Extracted, computed and configured rows add
 * their own fields (source_documents, formula/inputs/integrity, threshold_status).
 * @typedef {{ id: string, label: string, unit: string, value: number | null, provenance: string,
 *   needs_review: boolean, review_reasons: string[], integrity?: string, unverified_inputs?: string[],
 *   recomputed_value?: number | null, threshold_status?: string, [key: string]: unknown }} EvidenceItem
 */

/**
 * @param {unknown} v
 * @returns {v is number}
 */
export function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

export function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
}

const round = (v, dp) => Math.round(v * 10 ** dp) / 10 ** dp;

/** [path, label, unit] for figures the AI extraction step reads from the documents. */
const EXTRACTED_FIELDS = [
  ['loan_summary.loan_amount_requested', 'Loan amount requested', 'usd'],
  ['financial_analysis.total_revenue', 'Total revenue', 'usd'],
  ['financial_analysis.net_income', 'Net income', 'usd'],
  ['financial_analysis.depreciation', 'Depreciation (add-back)', 'usd'],
  ['financial_analysis.interest_expense', 'Interest expense (add-back)', 'usd'],
  ['financial_analysis.amortization', 'Amortization (add-back)', 'usd'],
  ['financial_analysis.other_income_expenses', 'Other income / (expense)', 'usd'],
  ['financial_analysis.distributions', 'Owner distributions', 'usd'],
  ['financial_analysis.monthly_debt_payment_total', 'Monthly debt payments (all debt incl. proposed)', 'usd'],
  ['financial_analysis.number_of_months', 'Months covered by the financials', 'count'],
  ['collateral.purchase_price', 'Purchase price', 'usd'],
  ['collateral.appraised_value', 'Appraised value', 'usd'],
];

const GUARANTOR_FIELDS = [
  ['net_worth', 'net worth', 'usd'],
  ['liquidity', 'liquidity', 'usd'],
  ['contingent_debt', 'contingent debt', 'usd'],
  ['credit_score', 'credit score', 'score'],
];

/**
 * fields_needing_review entries look like "guarantors.0.credit_score" or
 * "collateral.max_ltv_allowed_pct (not supplied in configuration)". An entry
 * covers a path when its leading token is that path, a child of it, or a
 * parent of it (a flagged "guarantors.1" covers every field of guarantor 2).
 */
export function reviewReasonsFor(path, fieldsNeedingReview) {
  return (fieldsNeedingReview || []).filter((entry) => {
    if (typeof entry !== 'string') return false;
    const token = entry.trim().split(/[\s(]/)[0];
    return token === path || token.startsWith(path + '.') || path.startsWith(token + '.');
  });
}

/** @returns {EvidenceItem} */
function extractedItem(memo, path, label, unit, sources, flagged) {
  const value = getPath(memo, path);
  const reasons = reviewReasonsFor(path, flagged);
  return {
    id: path,
    label,
    unit,
    value: isNum(value) ? value : null,
    provenance: isNum(value) ? 'extracted' : 'missing',
    source_documents: isNum(value) ? sources : [],
    source_scope: 'documents supplied for this job (per-field page citations are not captured)',
    needs_review: reasons.length > 0,
    review_reasons: reasons,
  };
}

/** Independent recomputation of the derived figures (same conventions as extraction-core.js). */
export function recompute(memo) {
  const fin = memo.financial_analysis || {};
  const col = memo.collateral || {};
  const loan = getPath(memo, 'loan_summary.loan_amount_requested');
  const z = (v) => (isNum(v) ? v : 0);

  const ebitdaBefore = isNum(fin.net_income)
    ? round(fin.net_income + z(fin.depreciation) + z(fin.interest_expense) + z(fin.amortization) + z(fin.other_income_expenses), 2)
    : null;
  const ebitdaAfter = isNum(ebitdaBefore) && isNum(fin.distributions) ? round(ebitdaBefore - fin.distributions, 2) : null;
  const months = isNum(fin.number_of_months) ? fin.number_of_months : DEFAULT_MONTHS;
  const ads = isNum(fin.monthly_debt_payment_total) ? round(fin.monthly_debt_payment_total * months, 2) : null;
  // Same fallback as extraction-core.js: with no monthly payment figure, the
  // ratios use the stated annual figure. The ratio arithmetic is still
  // verified; the stated input itself is not recomputable (see computedItem).
  const adsForRatios = isNum(ads) ? ads : isNum(fin.annual_debt_service) ? fin.annual_debt_service : null;
  const ratio = (num) => (isNum(num) && isNum(adsForRatios) && adsForRatios !== 0 ? round(num / adsForRatios, 4) : null);
  const basis = isNum(col.appraised_value) && isNum(col.purchase_price) ? Math.min(col.appraised_value, col.purchase_price) : null;

  return {
    'financial_analysis.ebitda_before_distributions': ebitdaBefore,
    'financial_analysis.ebitda_after_distributions': ebitdaAfter,
    'financial_analysis.annual_debt_service': ads,
    'financial_analysis.dscr_before_distributions': ratio(ebitdaBefore),
    'financial_analysis.dscr': ratio(ebitdaAfter),
    'collateral.ltv_pct': isNum(loan) && isNum(basis) && basis > 0 ? round((loan / basis) * 100, 2) : null,
    _months_assumed: !isNum(fin.number_of_months),
  };
}

const COMPUTED_FIELDS = [
  {
    id: 'financial_analysis.ebitda_before_distributions',
    label: 'EBITDA before distributions',
    unit: 'usd',
    tolerance: MONEY_TOLERANCE,
    formula: 'net income + depreciation + interest + amortization + other income/(expense)  (missing add-backs count as 0)',
    inputs: ['financial_analysis.net_income', 'financial_analysis.depreciation', 'financial_analysis.interest_expense', 'financial_analysis.amortization', 'financial_analysis.other_income_expenses'],
  },
  {
    id: 'financial_analysis.ebitda_after_distributions',
    label: 'EBITDA after distributions',
    unit: 'usd',
    tolerance: MONEY_TOLERANCE,
    formula: 'EBITDA before distributions − owner distributions',
    inputs: ['financial_analysis.ebitda_before_distributions', 'financial_analysis.distributions'],
  },
  {
    id: 'financial_analysis.annual_debt_service',
    label: 'Annual debt service',
    unit: 'usd',
    tolerance: MONEY_TOLERANCE,
    formula: 'monthly debt payments × months (12 when the months figure is missing)',
    inputs: ['financial_analysis.monthly_debt_payment_total', 'financial_analysis.number_of_months'],
  },
  {
    id: 'financial_analysis.dscr_before_distributions',
    label: 'DSCR before distributions',
    unit: 'ratio',
    tolerance: RATIO_TOLERANCE,
    formula: 'EBITDA before distributions ÷ annual debt service',
    inputs: ['financial_analysis.ebitda_before_distributions', 'financial_analysis.annual_debt_service'],
  },
  {
    id: 'financial_analysis.dscr',
    label: 'DSCR (after distributions)',
    unit: 'ratio',
    tolerance: RATIO_TOLERANCE,
    formula: 'EBITDA after distributions ÷ annual debt service',
    inputs: ['financial_analysis.ebitda_after_distributions', 'financial_analysis.annual_debt_service'],
  },
  {
    id: 'collateral.ltv_pct',
    label: 'Loan-to-value',
    unit: 'percent',
    tolerance: PERCENT_TOLERANCE,
    formula: 'loan amount ÷ min(appraised value, purchase price) × 100',
    inputs: ['loan_summary.loan_amount_requested', 'collateral.appraised_value', 'collateral.purchase_price'],
  },
];

function integrityOf(stored, recomputed, tolerance) {
  if (!isNum(recomputed)) return isNum(stored) ? 'stated_not_recomputable' : 'not_computable';
  if (!isNum(stored)) return 'missing_stored_value';
  return Math.abs(stored - recomputed) <= tolerance ? 'consistent' : 'mismatch';
}

export const STATED_NOT_RECOMPUTABLE = 'stated_not_recomputable';

/** Ids of stated (not recomputable) figures that `inputs` depend on, directly or through other computed figures. */
function unverifiedInputsOf(inputIds, itemsById) {
  const out = new Set();
  for (const p of inputIds) {
    const item = itemsById.get(p);
    if (!item) continue;
    if (item.integrity === STATED_NOT_RECOMPUTABLE) out.add(p);
    for (const u of item.unverified_inputs || []) out.add(u);
  }
  return [...out];
}

/** @returns {EvidenceItem} */
function computedItem(memo, spec, recomputed, flagged, itemsById) {
  const stored = getPath(memo, spec.id);
  const value = isNum(stored) ? stored : null;
  const integrity = integrityOf(stored, recomputed[spec.id], spec.tolerance);
  const inputs = spec.inputs.map((p) => ({ id: p, value: isNum(getPath(memo, p)) ? getPath(memo, p) : null }));
  const unverified = unverifiedInputsOf(spec.inputs, itemsById);
  // A stated value did not come from its inputs, so their review reasons do not apply to it.
  const inherited = integrity === STATED_NOT_RECOMPUTABLE ? []
    : spec.inputs.filter((p) => itemsById.get(p) && itemsById.get(p).needs_review && !unverified.includes(p));
  const reasons = reviewReasonsFor(spec.id, flagged).concat(inherited.map((p) => 'input needs review: ' + p));
  if (integrity === STATED_NOT_RECOMPUTABLE) {
    reasons.push(spec.id === 'financial_analysis.annual_debt_service'
      ? 'stated by the extraction model; no monthly payment figure to recompute it from (monthly × months)'
      : 'stated by the extraction model; could not be recomputed from its inputs');
  }
  for (const u of unverified) reasons.push('depends on a figure stated by the model and not recomputed: ' + u);
  if (spec.id === 'financial_analysis.annual_debt_service' && recomputed._months_assumed && isNum(value) && integrity !== STATED_NOT_RECOMPUTABLE) {
    reasons.push('months not stated in the documents; 12 assumed');
  }
  return {
    id: spec.id,
    label: spec.label,
    unit: spec.unit,
    value,
    // A value code could not derive is the model's, whatever slot it sits in.
    provenance: !isNum(value) ? 'missing' : integrity === STATED_NOT_RECOMPUTABLE ? 'extracted' : 'computed',
    formula: spec.formula,
    inputs,
    recomputed_value: recomputed[spec.id],
    integrity,
    unverified_inputs: unverified,
    needs_review: reasons.length > 0,
    review_reasons: reasons,
  };
}

/** @returns {EvidenceItem} */
function configuredItem(memo, path, label, unit, configKey, config) {
  const value = getPath(memo, path);
  const prov = (config && config.provenance && config.provenance[configKey]) || {};
  return {
    id: path,
    label,
    unit,
    value: isNum(value) ? value : null,
    provenance: isNum(value) ? 'configured' : 'missing',
    threshold_status: prov.status || 'unknown',
    threshold_source: prov.source || null,
    needs_review: false,
    review_reasons: [],
  };
}

/**
 * The full evidence ledger for one draft memo.
 * @param {Record<string, any>} memo
 * @param {Record<string, any> | null} [config]
 * @returns {EvidenceItem[]}
 */
export function buildEvidence(memo, config) {
  const meta = memo.extraction_meta || {};
  const sources = Array.isArray(meta.source_documents) ? meta.source_documents.slice() : [];
  const flagged = Array.isArray(meta.fields_needing_review) ? meta.fields_needing_review : [];

  /** @type {EvidenceItem[]} */
  const extracted = EXTRACTED_FIELDS.map(([p, l, u]) => extractedItem(memo, p, l, u, sources, flagged));
  const guarantors = (Array.isArray(memo.guarantors) ? memo.guarantors : []).flatMap((g, i) =>
    GUARANTOR_FIELDS.map(([k, l, u]) =>
      extractedItem(memo, `guarantors.${i}.${k}`, `Guarantor ${i + 1}${g && g.name ? ' (' + g.name + ')' : ''} ${l}`, u, sources, flagged),
    ),
  );

  const itemsById = new Map(extracted.concat(guarantors).map((it) => [it.id, it]));
  const recomputed = recompute(memo);
  const computed = [];
  for (const spec of COMPUTED_FIELDS) {
    const item = computedItem(memo, spec, recomputed, flagged, itemsById);
    itemsById.set(item.id, item);
    computed.push(item);
  }

  const configured = [
    configuredItem(memo, 'financial_analysis.dscr_minimum_required', 'Configured minimum DSCR', 'ratio', 'dscr_minimum_required', config),
    configuredItem(memo, 'collateral.max_ltv_allowed_pct', 'Configured maximum LTV', 'percent', 'max_ltv_allowed_pct', config),
  ];

  return extracted.concat(computed, configured, guarantors);
}

const STATUS_WORDS = {
  illustrative_default: 'an illustrative default, not a lender policy',
  lender_policy: "the lender's own policy value",
  unset_by_design: 'not configured',
  unknown: 'of unrecorded origin',
};

const fmt = (v, unit) => (unit === 'percent' ? v.toFixed(2) + '%' : v.toFixed(2));

function observe(label, value, threshold, unit, direction, status) {
  if (!isNum(value)) return `${label} could not be computed, so no comparison is made.`;
  if (!isNum(threshold)) return `${label} is ${fmt(value, unit)}. No ${direction === 'min' ? 'minimum' : 'maximum'} is configured, so no comparison is made.`;
  const rel = value === threshold ? 'equal to' : (value > threshold ? 'above' : 'below');
  return `${label} of ${fmt(value, unit)} is ${rel} the configured ${direction === 'min' ? 'minimum' : 'maximum'} of ${fmt(threshold, unit)} (${STATUS_WORDS[status] || STATUS_WORDS.unknown}).`;
}

/** Neutral threshold comparisons -- observations for a human, never pass/fail verdicts. */
export function thresholdObservations(evidence) {
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const dscrMin = byId.get('financial_analysis.dscr_minimum_required');
  const maxLtv = byId.get('collateral.max_ltv_allowed_pct');
  const rows = [
    ['financial_analysis.dscr', 'DSCR (after distributions)', dscrMin, 'min', 'ratio'],
    ['financial_analysis.dscr_before_distributions', 'DSCR before distributions', dscrMin, 'min', 'ratio'],
    ['collateral.ltv_pct', 'Loan-to-value', maxLtv, 'max', 'percent'],
  ];
  return rows.map(([id, label, thr, dir, unit]) => {
    const item = byId.get(id);
    const value = item ? item.value : null;
    const base = { metric: id, value, threshold: thr ? thr.value : null, threshold_status: thr ? thr.threshold_status : 'unknown' };
    // A figure that rests on a model-stated value code could not recompute is
    // not compared either, until a reviewer has confirmed that value.
    const unverified = item ? (item.integrity === STATED_NOT_RECOMPUTABLE ? [id] : []).concat(item.unverified_inputs || []) : [];
    if (item && item.integrity !== 'mismatch' && unverified.length) {
      return {
        ...base,
        observation: `${label}${isNum(value) ? ' of ' + fmt(value, unit) : ''} rests on a figure stated by the extraction model ` +
          `that could not be recomputed (${unverified.join(', ')}), so no comparison is shown until a reviewer confirms it.`,
      };
    }
    // A figure that failed its integrity check must not be compared against anything.
    if (item && item.integrity === 'mismatch') {
      return {
        ...base,
        observation: `${label}: the stored value (${fmt(value, unit)}) does not match its recomputation ` +
          `(${fmt(item.recomputed_value, unit)}), so no comparison is shown until the draft is regenerated.`,
      };
    }
    return { ...base, observation: observe(label, value, base.threshold, unit, dir, base.threshold_status) };
  });
}
