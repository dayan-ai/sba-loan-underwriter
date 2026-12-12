/*
 * Generates two artifacts FROM the actual token list in n8n/lib/drafting-core.js
 * (PLACEHOLDER_SPECS / GUARANTOR_FIELD_SPECS), so neither can drift from the code
 * that actually builds the replaceAll actions:
 *
 *   drafting/temp-memo-template.txt   — a plain-text stand-in for the interim
 *     "reference Google Doc" layout to build and test against.
 *     Paste this into a real Google Doc to test the Copy Template + Update Doc
 *     nodes once a Google credential is configured. Organized using
 *     config/memo-sections.json's provisional section order.
 *
 *   n8n/PLACEHOLDER_REFERENCE.md      — the full token inventory, for whoever
 *     builds a lender's own Google Doc template from this layout.
 *
 *   node scripts/build-temp-memo-template.mjs
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadDraftingCore, loadMemoSections, workingDir } from './lib/load-core.mjs';

const drafting = loadDraftingCore();
const sections = loadMemoSections().sections;

// --- drafting/temp-memo-template.txt ---------------------------------------

const guarantorBlock = [1, 2, 3, 4]
  .map((i) => `  ${i}. {{GUARANTOR_${i}_NAME}} (guaranty: {{GUARANTOR_${i}_GUARANTY_TYPE}})
     Net worth {{GUARANTOR_${i}_NET_WORTH}} | Liquidity {{GUARANTOR_${i}_LIQUIDITY}} | Credit score {{GUARANTOR_${i}_CREDIT_SCORE}}
     Affiliated interests disclosed: {{GUARANTOR_${i}_HAS_AFFILIATED_ENTITIES}}`)
  .join('\n\n');

const sectionBody = {
  request_summary: `Amount requested: {{LOAN_AMOUNT_REQUESTED}} | Purpose: {{LOAN_PURPOSE}}
Property: {{PROPERTY_ADDRESS}}
Industry: {{NAICS_CODE}} {{NAICS_DESCRIPTION}}

AI-drafted summary: {{REGARDING_SUMMARY}}`,
  loan_terms: `Maturity {{MATURITY_YEARS}} years | Amortization {{AMORTIZATION_YEARS}} years
Rate: {{INTEREST_RATE_BASE}} + {{INTEREST_RATE_MARGIN_PCT}} (floor {{INTEREST_RATE_FLOOR_PCT}}); current {{CURRENT_RATE_PCT}}
Fee: {{ORIGINATION_FEE_PCT}} | Repayment: {{REPAYMENT_SCHEDULE}}`,
  cash_flow: `Basis: {{FINANCIAL_BASIS}} (No Activity Letter: {{NO_ACTIVITY_LETTER_PRESENT}})
Revenue {{TOTAL_REVENUE}} | Operating expenses {{TOTAL_OPERATING_EXPENSES}} | Net income {{NET_INCOME}}
Add-backs: depreciation {{DEPRECIATION}}, interest {{INTEREST_EXPENSE}}, amortization {{AMORTIZATION}}; other income/(expense) {{OTHER_INCOME_EXPENSES}}
Owner distributions {{DISTRIBUTIONS}}
EBITDA before distributions {{EBITDA_BEFORE_DISTRIBUTIONS}} | after distributions {{EBITDA_AFTER_DISTRIBUTIONS}}
Debt service: {{MONTHLY_DEBT_PAYMENT_TOTAL}} per month, {{ANNUAL_DEBT_SERVICE}} per year
DSCR before distributions {{DSCR_BEFORE_DISTRIBUTIONS}} | DSCR after distributions {{DSCR}} | configured minimum {{DSCR_MINIMUM_REQUIRED}} (at or above: {{DSCR_MEETS_MINIMUM}})
Stress tests stated in the documents: {{STRESS_TEST_NOTES}}`,
  collateral: `{{COLLATERAL_DESCRIPTION}}
Purchase price {{PURCHASE_PRICE}} | Appraised value {{APPRAISED_VALUE}}
Loan-to-value {{LTV_PCT}} | configured maximum {{MAX_LTV_ALLOWED_PCT}}`,
  guarantors: `Figures as extracted from each guarantor's personal financial statement:

${guarantorBlock}

{{GUARANTOR_SUMMARY_TABLE}}`,
  eligibility: `Size standard appears met: {{SIZE_STANDARD_APPEARS_MET}} | Eligible industry: {{ELIGIBLE_INDUSTRY}}
Citizenship / residency confirmed: {{CITIZENSHIP_STATUS_CONFIRMED}} | HVCRE applicable: {{HVCRE_APPLICABLE}}
Notes: {{ELIGIBILITY_NOTES}}`,
  ai_assessment: `Strengths:
{{STRENGTHS}}

Weaknesses:
{{WEAKNESSES}}`,
  open_items: `Extraction confidence: {{EXTRACTION_CONFIDENCE}}
Fields marked uncertain:
{{FIELDS_NEEDING_REVIEW}}

Source documents:
{{SOURCE_DOCUMENTS}}

Closing requirements stated in the documents:
{{CLOSING_REQUIREMENTS}}`,
};

const templateLines = [
  'SBA LOAN CREDIT MEMORANDUM — AI-ASSISTED DRAFT (not a credit decision; requires review by a qualified underwriter)',
  '(generic reference template — a lender supplies its own branded template; see',
  ' n8n/PLACEHOLDER_REFERENCE.md for the token list)',
  '',
  'Borrower: {{BORROWER_LEGAL_NAME}}',
  'Date prepared: {{DATE_PREPARED}} | Underwriter: {{UNDERWRITER_OF_RECORD}} | Loan officer: {{LOAN_OFFICER}}',
  '',
];
sections.forEach((s, i) => {
  templateLines.push(`${i + 1}. ${s.heading.toUpperCase()}`);
  templateLines.push(sectionBody[s.key] || '(no placeholder mapping for this section key)');
  templateLines.push('');
});

const templatePath = join(workingDir, 'config', 'memo-template.txt');
writeFileSync(templatePath, templateLines.join('\n'), 'utf8');
console.log('wrote ' + templatePath);

// --- n8n/PLACEHOLDER_REFERENCE.md -------------------------------------------

const specRows = drafting.PLACEHOLDER_SPECS.map(([path, token]) => `| \`{{${token}}}\` | \`${path}\` |`).join('\n');
const guarantorRows = drafting.GUARANTOR_FIELD_SPECS
  .map(([field, suffix]) => `| \`{{GUARANTOR_n_${suffix}}}\` | \`guarantors.<n-1>.${field}\` |`)
  .join('\n');

const md = `# Placeholder reference — SBA memo drafting

Generated from \`n8n/lib/drafting-core.js\` by \`scripts/build-temp-memo-template.mjs\`.
Regenerate after any change to \`PLACEHOLDER_SPECS\` / \`GUARANTOR_FIELD_SPECS\` —
do not hand-edit this file.

This is the complete token inventory for building a lender's own Google Doc memo
template. Every token
below is populated **deterministically from the validated extraction JSON — no AI
call** except \`{{REGARDING_SUMMARY}}\`, \`{{STRENGTHS}}\`, and \`{{WEAKNESSES}}\`,
which come from the one narrow narrative-drafting call.

A null underlying value renders as \`${drafting.NOT_FOUND}\` — visible, never blank —
so a gap can't silently disappear into empty space in the rendered memo.

## Fact-based tokens

| Token | Source field |
|---|---|
${specRows}

## Guarantor tokens (up to ${drafting.MAX_GUARANTOR_SLOTS} guarantors, 1-indexed)

Unused slots (fewer guarantors than ${drafting.MAX_GUARANTOR_SLOTS}) render as an
empty string, not a flagged gap. \`{{GUARANTOR_SUMMARY_TABLE}}\` covers every
guarantor regardless of count, including beyond slot ${drafting.MAX_GUARANTOR_SLOTS}.

| Token pattern | Source field |
|---|---|
${guarantorRows}
| \`{{GUARANTOR_SUMMARY_TABLE}}\` | all of \`guarantors[]\`, one line each |

## Narrative tokens (the one AI call)

| Token | Drafted by |
|---|---|
| \`{{REGARDING_SUMMARY}}\` | narrative-drafting call, grounded in the JSON above |
| \`{{STRENGTHS}}\` | same call — bulleted |
| \`{{WEAKNESSES}}\` | same call — bulleted |
`;

const mdPath = join(workingDir, 'n8n', 'PLACEHOLDER_REFERENCE.md');
writeFileSync(mdPath, md, 'utf8');
console.log('wrote ' + mdPath);
console.log('  ' + drafting.PLACEHOLDER_SPECS.length + ' fact tokens + ' +
  (drafting.GUARANTOR_FIELD_SPECS.length * drafting.MAX_GUARANTOR_SLOTS + 1) + ' guarantor tokens + 3 narrative tokens');
