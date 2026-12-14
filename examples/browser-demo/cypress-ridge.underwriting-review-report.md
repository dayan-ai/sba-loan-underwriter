# Evidence-backed underwriting draft

> **Browser-processed draft for qualified human review only. This system does not approve, deny, or recommend credit decisions.**

**Processing:** PDF text was parsed in this browser using explicit field labels. No AI, OCR, backend, or external document service was used.

**Use restriction:** Synthetic documents only. Do not use this public deployment for confidential borrower records.

- **Borrower:** Cypress Ridge Dental, PLLC
- **Borrower source:** Source: p\. 1 · loan-request-summary\.pdf · “Applicant Cypress Ridge Dental, PLLC”
- **Loan amount requested:** $1,160,000
- **Status:** `draft_pending_human_review` · automated credit decision: `null`
- **Review priority (uncertainty):** MEDIUM (score 2) — 1 supported fields remain missing and require review; Text extraction uses explicit labels only; no OCR, AI, or inferred values are used
- **Items requiring acknowledgement:** 13 · **Blockers:** 0 · can accept draft: yes, after acknowledgements
- **Packet fingerprint:** `79828689d16bf8c496a451e959282163bf11ae813f02d102de07d3ce3b53e8df`

_Review-priority heuristic, not a probability of error. Confirm every figure against the cited source page._

## Threshold observations

- DSCR (after distributions) is 0.96. No minimum is configured, so no comparison is made.
- DSCR before distributions is 1.33. No minimum is configured, so no comparison is made.
- Loan-to-value is 72.50%. No maximum is configured, so no comparison is made.

## Evidence ledger

| Figure | Value | Provenance | How / integrity | Review |
|---|---|---|---|---|
| Loan amount requested | $1,160,000 | Parsed from document text | Source: p. 1 · loan-request-summary.pdf · “Amount requested $1,160,000” | ⚠ loan_summary.loan_amount_requested |
| Total revenue | $2,840,000 | Parsed from document text | Source: p. 1 · business-financials-2023-2025.pdf · “Total revenue 2,410,000 2,655,000 2,840,000” | ⚠ financial_analysis.total_revenue |
| Net income | $525,000 | Parsed from document text | Source: p. 1 · 2025-form-1120s-cypress-ridge.pdf · “21 Ordinary business income (loss) 525,000”; Source: p. 1 · business-financials-2023-2025.pdf · “Net income 398,000 477,000 525,000” | ⚠ financial_analysis.net_income |
| Depreciation (add-back) | $96,000 | Parsed from document text | Source: p. 1 · 2025-form-1120s-cypress-ridge.pdf · “14 Depreciation 96,000”; Source: p. 1 · business-financials-2023-2025.pdf · “Depreciation 88,000 92,000 96,000” | ⚠ financial_analysis.depreciation |
| Interest expense (add-back) | $34,000 | Parsed from document text | Source: p. 1 · 2025-form-1120s-cypress-ridge.pdf · “13 Interest expense 34,000”; Source: p. 1 · business-financials-2023-2025.pdf · “Interest expense 41,000 38,000 34,000” | ⚠ financial_analysis.interest_expense |
| Amortization (add-back) | $0 | Parsed from document text | Source: p. 1 · business-financials-2023-2025.pdf · “Amortization 0 0 0” | ⚠ financial_analysis.amortization |
| Other income / (expense) | -$15,000 | Parsed from document text | Source: p. 1 · business-financials-2023-2025.pdf · “Other income / (expense), net 0 0 (15,000)” | ⚠ financial_analysis.other_income_expenses |
| Owner distributions | $180,000 | Parsed from document text | Source: p. 1 · business-financials-2023-2025.pdf · “Shareholder distributions 0 0 180,000” | ⚠ financial_analysis.distributions |
| Monthly debt payments (all debt incl. proposed) | $40,000 | Parsed from document text | Source: p. 1 · business-financials-2023-2025.pdf · “Total monthly debt service 40,000” | ⚠ financial_analysis.monthly_debt_payment_total |
| Months covered by the financials | — | Missing |  | ⚠ financial_analysis.number_of_months |
| Purchase price | $1,600,000 | Parsed from document text | Source: p. 1 · loan-request-summary.pdf · “Contract purchase price $1,600,000” | ⚠ collateral.purchase_price |
| Appraised value | $1,675,000 | Parsed from document text | Source: p. 1 · loan-request-summary.pdf · “Appraised value $1,675,000 (Colwell Valuation Group, 11/2025)” | ⚠ collateral.appraised_value |
| EBITDA before distributions | $640,000 | Computed (code) | net income + depreciation + interest + amortization + other income/(expense)  (missing add-backs count as 0) — recomputed ✓ | ⚠ input needs review: financial_analysis.net_income; input needs review: financial_analysis.depreciation; input needs review: financial_analysis.interest_expense; input needs review: financial_analysis.amortization; input needs review: financial_analysis.other_income_expenses |
| EBITDA after distributions | $460,000 | Computed (code) | EBITDA before distributions − owner distributions — recomputed ✓ | ⚠ input needs review: financial_analysis.ebitda_before_distributions; input needs review: financial_analysis.distributions |
| Annual debt service | $480,000 | Computed (code) | monthly debt payments × months (12 when the months figure is missing) — recomputed ✓ | ⚠ input needs review: financial_analysis.monthly_debt_payment_total; input needs review: financial_analysis.number_of_months; months not stated in the documents; 12 assumed |
| DSCR before distributions | 1.3333 | Computed (code) | EBITDA before distributions ÷ annual debt service — recomputed ✓ | ⚠ input needs review: financial_analysis.ebitda_before_distributions; input needs review: financial_analysis.annual_debt_service |
| DSCR (after distributions) | 0.9583 | Computed (code) | EBITDA after distributions ÷ annual debt service — recomputed ✓ | ⚠ input needs review: financial_analysis.ebitda_after_distributions; input needs review: financial_analysis.annual_debt_service |
| Loan-to-value | 72.50% | Computed (code) | loan amount ÷ min(appraised value, purchase price) × 100 — recomputed ✓ | ⚠ input needs review: loan_summary.loan_amount_requested; input needs review: collateral.appraised_value; input needs review: collateral.purchase_price |
| Configured minimum DSCR | — | Missing |  |  |
| Configured maximum LTV | — | Missing |  |  |

Source documents (7): `2023-form-1120s-cypress-ridge\.pdf`, `2024-form-1120s-cypress-ridge\.pdf`, `2025-form-1120s-cypress-ridge\.pdf`, `business-financials-2023-2025\.pdf`, `loan-request-summary\.pdf`, `pfs-raghunathan\.pdf`, `pfs-whitfield\.pdf`

## Flags for the reviewer

### Blockers
_None._

### Warnings (acknowledge each)
- ☐ `field:loan\_summary\.borrower\_legal\_name` — Borrower legal name requires a human check against its cited source\. The browser parser does not infer missing values\.
- ☐ `field:loan\_summary\.loan\_amount\_requested` — Loan amount requested requires a human check against its cited source\. The browser parser does not infer missing values\.
- ☐ `field:financial\_analysis\.total\_revenue` — Total revenue requires a human check against its cited source\. The browser parser does not infer missing values\.
- ☐ `field:financial\_analysis\.net\_income` — Net income requires a human check against its cited source\. The browser parser does not infer missing values\.
- ☐ `field:financial\_analysis\.depreciation` — Depreciation add-back requires a human check against its cited source\. The browser parser does not infer missing values\.
- ☐ `field:financial\_analysis\.interest\_expense` — Interest expense add-back requires a human check against its cited source\. The browser parser does not infer missing values\.
- ☐ `field:financial\_analysis\.amortization` — Amortization add-back requires a human check against its cited source\. The browser parser does not infer missing values\.
- ☐ `field:financial\_analysis\.other\_income\_expenses` — Other income / \(expense\) requires a human check against its cited source\. The browser parser does not infer missing values\.
- ☐ `field:financial\_analysis\.distributions` — Owner distributions requires a human check against its cited source\. The browser parser does not infer missing values\.
- ☐ `field:financial\_analysis\.monthly\_debt\_payment\_total` — Monthly debt payments requires a human check against its cited source\. The browser parser does not infer missing values\.
- ☐ `field:financial\_analysis\.number\_of\_months` — Months covered requires a human check against its cited source\. The browser parser does not infer missing values\.
- ☐ `field:collateral\.purchase\_price` — Purchase price requires a human check against its cited source\. The browser parser does not infer missing values\.
- ☐ `field:collateral\.appraised\_value` — Appraised value requires a human check against its cited source\. The browser parser does not infer missing values\.

### Information
_None._

## Drafted narrative

> No narrative was generated. This report contains only parsed source values and code-computed figures.

**Regarding:** —

**Strengths**
_None._

**Weaknesses**
_None._
