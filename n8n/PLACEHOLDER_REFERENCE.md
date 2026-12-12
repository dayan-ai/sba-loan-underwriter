# Placeholder reference — SBA memo drafting

Generated from `n8n/lib/drafting-core.js` by `scripts/build-temp-memo-template.mjs`.
Regenerate after any change to `PLACEHOLDER_SPECS` / `GUARANTOR_FIELD_SPECS` —
do not hand-edit this file.

This is the complete token inventory for building a lender's own Google Doc memo
template. Every token
below is populated **deterministically from the validated extraction JSON — no AI
call** except `{{REGARDING_SUMMARY}}`, `{{STRENGTHS}}`, and `{{WEAKNESSES}}`,
which come from the one narrow narrative-drafting call.

A null underlying value renders as `[NOT FOUND — see extraction_meta.fields_needing_review]` — visible, never blank —
so a gap can't silently disappear into empty space in the rendered memo.

## Fact-based tokens

| Token | Source field |
|---|---|
| `{{BORROWER_LEGAL_NAME}}` | `loan_summary.borrower_legal_name` |
| `{{LOAN_AMOUNT_REQUESTED}}` | `loan_summary.loan_amount_requested` |
| `{{LOAN_PURPOSE}}` | `loan_summary.loan_purpose` |
| `{{PROPERTY_ADDRESS}}` | `loan_summary.property_address` |
| `{{NAICS_CODE}}` | `loan_summary.naics_code` |
| `{{NAICS_DESCRIPTION}}` | `loan_summary.naics_description` |
| `{{DATE_PREPARED}}` | `loan_summary.date_prepared` |
| `{{UNDERWRITER_OF_RECORD}}` | `loan_summary.underwriter_of_record` |
| `{{LOAN_OFFICER}}` | `loan_summary.loan_officer` |
| `{{MATURITY_YEARS}}` | `loan_structure.maturity_years` |
| `{{AMORTIZATION_YEARS}}` | `loan_structure.amortization_years` |
| `{{INTEREST_RATE_BASE}}` | `loan_structure.interest_rate_base` |
| `{{INTEREST_RATE_MARGIN_PCT}}` | `loan_structure.interest_rate_margin_pct` |
| `{{INTEREST_RATE_FLOOR_PCT}}` | `loan_structure.interest_rate_floor_pct` |
| `{{CURRENT_RATE_PCT}}` | `loan_structure.current_rate_pct` |
| `{{ORIGINATION_FEE_PCT}}` | `loan_structure.origination_fee_pct` |
| `{{REPAYMENT_SCHEDULE}}` | `loan_structure.repayment_schedule` |
| `{{TOTAL_REVENUE}}` | `financial_analysis.total_revenue` |
| `{{TOTAL_OPERATING_EXPENSES}}` | `financial_analysis.total_operating_expenses` |
| `{{NET_INCOME}}` | `financial_analysis.net_income` |
| `{{DEPRECIATION}}` | `financial_analysis.depreciation` |
| `{{INTEREST_EXPENSE}}` | `financial_analysis.interest_expense` |
| `{{AMORTIZATION}}` | `financial_analysis.amortization` |
| `{{DISTRIBUTIONS}}` | `financial_analysis.distributions` |
| `{{OTHER_INCOME_EXPENSES}}` | `financial_analysis.other_income_expenses` |
| `{{MONTHLY_DEBT_PAYMENT_TOTAL}}` | `financial_analysis.monthly_debt_payment_total` |
| `{{ANNUAL_DEBT_SERVICE}}` | `financial_analysis.annual_debt_service` |
| `{{EBITDA_BEFORE_DISTRIBUTIONS}}` | `financial_analysis.ebitda_before_distributions` |
| `{{EBITDA_AFTER_DISTRIBUTIONS}}` | `financial_analysis.ebitda_after_distributions` |
| `{{DSCR}}` | `financial_analysis.dscr` |
| `{{DSCR_BEFORE_DISTRIBUTIONS}}` | `financial_analysis.dscr_before_distributions` |
| `{{DSCR_MINIMUM_REQUIRED}}` | `financial_analysis.dscr_minimum_required` |
| `{{DSCR_MEETS_MINIMUM}}` | `financial_analysis.dscr_meets_minimum` |
| `{{STRESS_TEST_NOTES}}` | `financial_analysis.stress_test_notes` |
| `{{FINANCIAL_BASIS}}` | `borrower_financial_basis.basis` |
| `{{NO_ACTIVITY_LETTER_PRESENT}}` | `borrower_financial_basis.no_activity_letter_present` |
| `{{PROJECTION_YEARS_PROVIDED}}` | `borrower_financial_basis.projection_years_provided` |
| `{{PROJECTED_FIRST_YEAR_NET_INCOME}}` | `borrower_financial_basis.projected_first_year_net_income` |
| `{{APPRAISED_VALUE}}` | `collateral.appraised_value` |
| `{{PURCHASE_PRICE}}` | `collateral.purchase_price` |
| `{{LTV_PCT}}` | `collateral.ltv_pct` |
| `{{MAX_LTV_ALLOWED_PCT}}` | `collateral.max_ltv_allowed_pct` |
| `{{COLLATERAL_DESCRIPTION}}` | `collateral.collateral_description` |
| `{{SIZE_STANDARD_APPEARS_MET}}` | `eligibility_checks.size_standard_appears_met` |
| `{{ELIGIBLE_INDUSTRY}}` | `eligibility_checks.eligible_industry` |
| `{{HVCRE_APPLICABLE}}` | `eligibility_checks.hvcre_applicable` |
| `{{CITIZENSHIP_STATUS_CONFIRMED}}` | `eligibility_checks.citizenship_status_confirmed` |
| `{{ELIGIBILITY_NOTES}}` | `eligibility_checks.notes` |
| `{{CLOSING_REQUIREMENTS}}` | `closing_requirements` |
| `{{EXTRACTION_CONFIDENCE}}` | `extraction_meta.overall_confidence` |
| `{{FIELDS_NEEDING_REVIEW}}` | `extraction_meta.fields_needing_review` |
| `{{SOURCE_DOCUMENTS}}` | `extraction_meta.source_documents` |
| `{{REGARDING_SUMMARY}}` | `narrative_support.regarding_summary` |
| `{{STRENGTHS}}` | `narrative_support.strengths` |
| `{{WEAKNESSES}}` | `narrative_support.weaknesses` |

## Guarantor tokens (up to 4 guarantors, 1-indexed)

Unused slots (fewer guarantors than 4) render as an
empty string, not a flagged gap. `{{GUARANTOR_SUMMARY_TABLE}}` covers every
guarantor regardless of count, including beyond slot 4.

| Token pattern | Source field |
|---|---|
| `{{GUARANTOR_n_NAME}}` | `guarantors.<n-1>.name` |
| `{{GUARANTOR_n_GUARANTY_TYPE}}` | `guarantors.<n-1>.guaranty_type` |
| `{{GUARANTOR_n_LIQUIDITY}}` | `guarantors.<n-1>.liquidity` |
| `{{GUARANTOR_n_TOTAL_ASSETS}}` | `guarantors.<n-1>.total_assets` |
| `{{GUARANTOR_n_TOTAL_LIABILITIES}}` | `guarantors.<n-1>.total_liabilities` |
| `{{GUARANTOR_n_CONTINGENT_DEBT}}` | `guarantors.<n-1>.contingent_debt` |
| `{{GUARANTOR_n_NET_WORTH}}` | `guarantors.<n-1>.net_worth` |
| `{{GUARANTOR_n_CREDIT_SCORE}}` | `guarantors.<n-1>.credit_score` |
| `{{GUARANTOR_n_HAS_AFFILIATED_ENTITIES}}` | `guarantors.<n-1>.has_affiliated_entities` |
| `{{GUARANTOR_SUMMARY_TABLE}}` | all of `guarantors[]`, one line each |

## Narrative tokens (the one AI call)

| Token | Drafted by |
|---|---|
| `{{REGARDING_SUMMARY}}` | narrative-drafting call, grounded in the JSON above |
| `{{STRENGTHS}}` | same call — bulleted |
| `{{WEAKNESSES}}` | same call — bulleted |
