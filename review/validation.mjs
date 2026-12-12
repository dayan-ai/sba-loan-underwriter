/*
 * Plausibility checks on AI-extracted loan data.
 *
 * Schema validation (n8n/lib/extraction-core.js validateAgainstSchema) proves
 * the SHAPE is right. These checks look at the VALUES: impossible numbers,
 * internally inconsistent statements, and figures far enough outside normal
 * ranges that a human should look at the source document before relying on
 * them. They never change data and never decide anything -- each finding
 * becomes a review flag.
 *
 * Severity:
 *   blocker  the draft cannot be accepted as-is (e.g. a non-positive loan amount)
 *   warning  a human must look at the source and acknowledge
 */

import { getPath, isNum } from './evidence.mjs';

const CREDIT_SCORE_MIN = 300;
const CREDIT_SCORE_MAX = 850;
const OWNERSHIP_TOLERANCE_PCT = 0.5;
const PFS_RECONCILE_ABS = 1000;
const PFS_RECONCILE_REL = 0.01;
const DSCR_PLAUSIBLE_MAX = 10;
const LTV_PLAUSIBLE_MAX = 100;
const RATE_PLAUSIBLE_MAX_PCT = 25;
const VALUE_DIVERGENCE_REL = 0.5;

const NON_NEGATIVE_PATHS = [
  'collateral.purchase_price',
  'collateral.appraised_value',
  'financial_analysis.depreciation',
  'financial_analysis.interest_expense',
  'financial_analysis.amortization',
  'financial_analysis.distributions',
  'financial_analysis.monthly_debt_payment_total',
  'financial_analysis.total_revenue',
];

const PERCENT_PATHS = [
  'loan_structure.interest_rate_margin_pct',
  'loan_structure.interest_rate_floor_pct',
  'loan_structure.current_rate_pct',
  'loan_structure.origination_fee_pct',
];

const issue = (id, severity, field, message) => ({ id: 'validation:' + id + ':' + field, severity, field, message });

function checkLoanAmount(memo, out) {
  const v = getPath(memo, 'loan_summary.loan_amount_requested');
  if (v === null || v === undefined) {
    out.push(issue('missing', 'warning', 'loan_summary.loan_amount_requested', 'Loan amount was not found in the documents; LTV cannot be computed.'));
  } else if (!isNum(v) || v <= 0) {
    out.push(issue('non-positive', 'blocker', 'loan_summary.loan_amount_requested', `Loan amount must be a positive number (got ${JSON.stringify(v)}).`));
  }
}

function checkNonNegative(memo, out) {
  for (const p of NON_NEGATIVE_PATHS) {
    const v = getPath(memo, p);
    if (isNum(v) && v < 0) out.push(issue('negative', 'warning', p, `Expected a non-negative amount, got ${v}. Check the sign convention in the source.`));
  }
}

function checkPercents(memo, out) {
  for (const p of PERCENT_PATHS) {
    const v = getPath(memo, p);
    if (!isNum(v)) continue;
    if (v < 0 || v > 100) out.push(issue('percent-range', 'warning', p, `Percentage outside 0–100: ${v}.`));
    else if (p === 'loan_structure.current_rate_pct' && v > RATE_PLAUSIBLE_MAX_PCT) {
      out.push(issue('rate-unusual', 'warning', p, `Interest rate of ${v}% is unusually high; confirm it was not mis-read (e.g. a margin read as a rate).`));
    }
  }
}

function checkOwnership(memo, out) {
  const owners = Array.isArray(memo.principal_ownership) ? memo.principal_ownership : [];
  let total = 0;
  owners.forEach((o, i) => {
    const pct = o && o.ownership_pct;
    if (!isNum(pct)) return;
    if (pct < 0 || pct > 100) out.push(issue('percent-range', 'warning', `principal_ownership.${i}.ownership_pct`, `Ownership percentage outside 0–100: ${pct}.`));
    total += pct;
  });
  if (total > 100 + OWNERSHIP_TOLERANCE_PCT) {
    out.push(issue('ownership-sum', 'warning', 'principal_ownership', `Ownership percentages add up to ${total}%, more than 100%.`));
  }
}

function checkGuarantors(memo, out) {
  const gs = Array.isArray(memo.guarantors) ? memo.guarantors : [];
  gs.forEach((g, i) => {
    if (!g || typeof g !== 'object') return;
    const base = `guarantors.${i}`;
    if (isNum(g.credit_score) && (g.credit_score < CREDIT_SCORE_MIN || g.credit_score > CREDIT_SCORE_MAX)) {
      out.push(issue('credit-score-range', 'warning', base + '.credit_score', `Credit score ${g.credit_score} is outside the ${CREDIT_SCORE_MIN}–${CREDIT_SCORE_MAX} range of common scoring models.`));
    }
    if (isNum(g.liquidity) && g.liquidity < 0) {
      out.push(issue('negative', 'warning', base + '.liquidity', `Liquidity cannot be negative (got ${g.liquidity}).`));
    }
    if (isNum(g.total_assets) && isNum(g.total_liabilities) && isNum(g.net_worth)) {
      const expected = g.total_assets - g.total_liabilities;
      const gap = Math.abs(expected - g.net_worth);
      if (gap > Math.max(PFS_RECONCILE_ABS, Math.abs(expected) * PFS_RECONCILE_REL)) {
        out.push(issue('pfs-reconcile', 'warning', base + '.net_worth',
          `Net worth ${g.net_worth} does not reconcile with assets ${g.total_assets} − liabilities ${g.total_liabilities} = ${expected}.`));
      }
    }
  });
}

function checkDerived(memo, out) {
  const fin = memo.financial_analysis || {};
  const col = memo.collateral || {};
  if (isNum(fin.number_of_months) && (fin.number_of_months < 1 || fin.number_of_months > 12 || !Number.isInteger(fin.number_of_months))) {
    out.push(issue('months-range', 'warning', 'financial_analysis.number_of_months', `Months covered should be a whole number from 1 to 12 (got ${fin.number_of_months}).`));
  }
  for (const k of ['dscr', 'dscr_before_distributions']) {
    const v = fin[k];
    if (isNum(v) && (v < 0 || v > DSCR_PLAUSIBLE_MAX)) {
      out.push(issue('dscr-unusual', 'warning', 'financial_analysis.' + k, `${k} of ${v} is outside the usual range; check the income and debt-service inputs.`));
    }
  }
  if (isNum(col.ltv_pct) && col.ltv_pct > LTV_PLAUSIBLE_MAX) {
    out.push(issue('ltv-over-100', 'warning', 'collateral.ltv_pct', `LTV of ${col.ltv_pct}% exceeds 100%; check the collateral values and loan amount.`));
  }
  if (isNum(col.appraised_value) && isNum(col.purchase_price) && col.purchase_price > 0) {
    const rel = Math.abs(col.appraised_value - col.purchase_price) / col.purchase_price;
    if (rel > VALUE_DIVERGENCE_REL) {
      out.push(issue('value-divergence', 'warning', 'collateral.appraised_value',
        `Appraised value and purchase price differ by ${(rel * 100).toFixed(0)}%; confirm both were read from the right documents.`));
    }
  }
}

function checkBasis(memo, out) {
  const basis = getPath(memo, 'borrower_financial_basis.basis');
  if (basis === 'projection_no_activity') {
    out.push(issue('projection-basis', 'warning', 'borrower_financial_basis.basis',
      'Financial analysis uses an income PROJECTION (no filed business returns). Projected figures are inherently less certain than historical ones.'));
  }
}

function checkMeta(memo, out) {
  const date = getPath(memo, 'extraction_meta.extraction_date');
  if (typeof date === 'string' && date && Number.isNaN(Date.parse(date))) {
    out.push(issue('bad-date', 'warning', 'extraction_meta.extraction_date', `Extraction date is not a valid ISO-8601 timestamp: ${JSON.stringify(date)}.`));
  }
}

/** All plausibility findings for one memo, in a stable order. */
export function validateLoanData(memo) {
  const out = [];
  if (!memo || typeof memo !== 'object' || Array.isArray(memo)) {
    return [issue('not-an-object', 'blocker', 'root', 'Draft memo data is missing or not an object.')];
  }
  checkLoanAmount(memo, out);
  checkNonNegative(memo, out);
  checkPercents(memo, out);
  checkOwnership(memo, out);
  checkGuarantors(memo, out);
  checkDerived(memo, out);
  checkBasis(memo, out);
  checkMeta(memo, out);
  return out;
}
