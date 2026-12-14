# Evidence-backed underwriting draft

> **Browser-processed draft for qualified human review only. This system does not approve, deny, or recommend credit decisions.**

**Processing:** PDF text was parsed in this browser using explicit field labels. No AI, OCR, backend, or external document service was used.

**Use restriction:** Synthetic documents only. Do not use this public deployment for confidential borrower records.

- **Borrower:** Trailhead Outfitters, LLC
- **Borrower source:** Source: p\. 1 · loan-request-summary\.pdf · “Applicant Trailhead Outfitters, LLC”
- **Loan amount requested:** $650,000
- **Status:** `draft_pending_human_review` · automated credit decision: `null`
- **Review priority (uncertainty):** HIGH (score 10) — 9 supported fields remain missing and require review; Text extraction uses explicit labels only; no OCR, AI, or inferred values are used
- **Items requiring acknowledgement:** 13 · **Blockers:** 0 · can accept draft: yes, after acknowledgements
- **Packet fingerprint:** `5d8aa6dfc7702d5c93040d72b2778a1aec1304d07c1c83de130db2141149b291`

_Review-priority heuristic, not a probability of error. Confirm every figure against the cited source page._

## Threshold observations

- DSCR (after distributions) could not be computed, so no comparison is made.
- DSCR before distributions could not be computed, so no comparison is made.
- Loan-to-value is 81.25%. No maximum is configured, so no comparison is made.

## Evidence ledger

| Figure | Value | Provenance | How / integrity | Review |
|---|---|---|---|---|
| Loan amount requested | $650,000 | Parsed from document text | Source: p. 1 · loan-request-summary.pdf · “Amount requested $650,000” | ⚠ loan_summary.loan_amount_requested |
| Total revenue | — | Missing |  | ⚠ financial_analysis.total_revenue |
| Net income | — | Missing |  | ⚠ financial_analysis.net_income |
| Depreciation (add-back) | — | Missing |  | ⚠ financial_analysis.depreciation |
| Interest expense (add-back) | — | Missing |  | ⚠ financial_analysis.interest_expense |
| Amortization (add-back) | — | Missing |  | ⚠ financial_analysis.amortization |
| Other income / (expense) | — | Missing |  | ⚠ financial_analysis.other_income_expenses |
| Owner distributions | — | Missing |  | ⚠ financial_analysis.distributions |
| Monthly debt payments (all debt incl. proposed) | — | Missing |  | ⚠ financial_analysis.monthly_debt_payment_total |
| Months covered by the financials | — | Missing |  | ⚠ financial_analysis.number_of_months |
| Purchase price | $820,000 | Parsed from document text | Source: p. 1 · loan-request-summary.pdf · “Contract purchase price $820,000” | ⚠ collateral.purchase_price |
| Appraised value | $800,000 | Parsed from document text | Source: p. 1 · loan-request-summary.pdf · “Appraised value $800,000 (Colwell Valuation Group, 12/2025)” | ⚠ collateral.appraised_value |
| EBITDA before distributions | — | Missing | net income + depreciation + interest + amortization + other income/(expense)  (missing add-backs count as 0) — not computable | ⚠ input needs review: financial_analysis.net_income; input needs review: financial_analysis.depreciation; input needs review: financial_analysis.interest_expense; input needs review: financial_analysis.amortization; input needs review: financial_analysis.other_income_expenses |
| EBITDA after distributions | — | Missing | EBITDA before distributions − owner distributions — not computable | ⚠ input needs review: financial_analysis.ebitda_before_distributions; input needs review: financial_analysis.distributions |
| Annual debt service | — | Missing | monthly debt payments × months (12 when the months figure is missing) — not computable | ⚠ input needs review: financial_analysis.monthly_debt_payment_total; input needs review: financial_analysis.number_of_months |
| DSCR before distributions | — | Missing | EBITDA before distributions ÷ annual debt service — not computable | ⚠ input needs review: financial_analysis.ebitda_before_distributions; input needs review: financial_analysis.annual_debt_service |
| DSCR (after distributions) | — | Missing | EBITDA after distributions ÷ annual debt service — not computable | ⚠ input needs review: financial_analysis.ebitda_after_distributions; input needs review: financial_analysis.annual_debt_service |
| Loan-to-value | 81.25% | Computed (code) | loan amount ÷ min(appraised value, purchase price) × 100 — recomputed ✓ | ⚠ input needs review: loan_summary.loan_amount_requested; input needs review: collateral.appraised_value; input needs review: collateral.purchase_price |
| Configured minimum DSCR | — | Missing |  |  |
| Configured maximum LTV | — | Missing |  |  |

Source documents (4): `3-year-income-projection\.pdf`, `loan-request-summary\.pdf`, `no-activity-letter\.pdf`, `pfs-cole\.pdf`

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
