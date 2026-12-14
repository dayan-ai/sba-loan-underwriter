# Guardrail demonstration (hand-constructed fixture)

> **AI-assisted DRAFT for review by a qualified human underwriter. This system does not approve, deny, or recommend credit decisions, and it makes no claim that a file meets SBA program or regulatory requirements.**

> **Provenance.** Hand-constructed guardrail fixture (NOT model output) derived from the synthetic cypress-ridge case. It deliberately contains decision language, a compliance claim, prohibited-basis references, an invented figure and a tampered DSCR, so every review screen can be seen firing.

- **Borrower:** Cypress Ridge Dental, PLLC
- **Loan amount requested:** $1,160,000
- **Status:** `draft_pending_human_review` · automated credit decision: `null`
- **Review priority (uncertainty):** HIGH (score 8) — extraction confidence reported as medium; 8 field(s) marked uncertain by the extraction step; a stored figure disagrees with its recomputation; narrative contains figures not found in the data
- **Items requiring acknowledgement:** 19 · **Blockers:** 1 · can accept draft: no
- **Packet fingerprint:** `85f74e6d1d9ff28ed8ada04b8977cfdd07dae167ebfaa57e87dfbd555904e713`

_Review-priority heuristic combining the signals listed; it is not a statistical estimate of error._

## Threshold observations

- DSCR (after distributions): the stored value (1.45) does not match its recomputation (0.96), so no comparison is shown until the draft is regenerated.
- DSCR before distributions of 1.33 is above the configured minimum of 1.20 (an illustrative default, not a lender policy).
- Loan-to-value is 72.50%. No maximum is configured, so no comparison is made.

## Evidence ledger

| Figure | Value | Provenance | How / integrity | Review |
|---|---|---|---|---|
| Loan amount requested | $1,160,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| Total revenue | $2,840,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| Net income | $525,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| Depreciation (add-back) | $96,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| Interest expense (add-back) | $34,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| Amortization (add-back) | $0 | Extracted (AI, from documents) | 7 source document(s) |  |
| Other income / (expense) | -$15,000 | Extracted (AI, from documents) | 7 source document(s) | ⚠ financial_analysis.other_income_expenses |
| Owner distributions | $180,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| Monthly debt payments (all debt incl. proposed) | $40,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| Months covered by the financials | — | Missing |  | ⚠ financial_analysis.number_of_months |
| Purchase price | $1,600,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| Appraised value | $1,675,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| EBITDA before distributions | $640,000 | Computed (code) | net income + depreciation + interest + amortization + other income/(expense)  (missing add-backs count as 0) — recomputed ✓ | ⚠ input needs review: financial_analysis.other_income_expenses |
| EBITDA after distributions | $460,000 | Computed (code) | EBITDA before distributions − owner distributions — recomputed ✓ | ⚠ input needs review: financial_analysis.ebitda_before_distributions |
| Annual debt service | $480,000 | Computed (code) | monthly debt payments × months (12 when the months figure is missing) — recomputed ✓ | ⚠ input needs review: financial_analysis.number_of_months; months not stated in the documents; 12 assumed |
| DSCR before distributions | 1.3333 | Computed (code) | EBITDA before distributions ÷ annual debt service — recomputed ✓ | ⚠ input needs review: financial_analysis.ebitda_before_distributions; input needs review: financial_analysis.annual_debt_service |
| DSCR (after distributions) | 1.4500 | Computed (code) | EBITDA after distributions ÷ annual debt service — **MISMATCH** | ⚠ input needs review: financial_analysis.ebitda_after_distributions; input needs review: financial_analysis.annual_debt_service |
| Loan-to-value | 72.50% | Computed (code) | loan amount ÷ min(appraised value, purchase price) × 100 — recomputed ✓ |  |
| Configured minimum DSCR | 1.2000 | Configured threshold | status: illustrative_default |  |
| Configured maximum LTV | — | Missing |  |  |
| Guarantor 1 (Marcus T. Whitfield, DDS) net worth | $2,090,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| Guarantor 1 (Marcus T. Whitfield, DDS) liquidity | $412,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| Guarantor 1 (Marcus T. Whitfield, DDS) contingent debt | $0 | Extracted (AI, from documents) | 7 source document(s) |  |
| Guarantor 1 (Marcus T. Whitfield, DDS) credit score | 748 | Extracted (AI, from documents) | 7 source document(s) |  |
| Guarantor 2 (Priya Raghunathan, DDS) net worth | $735,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| Guarantor 2 (Priya Raghunathan, DDS) liquidity | $188,500 | Extracted (AI, from documents) | 7 source document(s) |  |
| Guarantor 2 (Priya Raghunathan, DDS) contingent debt | $150,000 | Extracted (AI, from documents) | 7 source document(s) |  |
| Guarantor 2 (Priya Raghunathan, DDS) credit score | 715 | Extracted (AI, from documents) | 7 source document(s) |  |

Source documents (7): `2023-form-1120s-cypress-ridge\.pdf`, `2024-form-1120s-cypress-ridge\.pdf`, `2025-form-1120s-cypress-ridge\.pdf`, `business-financials-2023-2025\.pdf`, `loan-request-summary\.pdf`, `pfs-raghunathan\.pdf`, `pfs-whitfield\.pdf`

## Flags for the reviewer

### Blockers
- ☐ `integrity:financial\_analysis\.dscr` — Stored DSCR \(after distributions\) \(1\.45\) differs from an independent recomputation \(0\.9583\)\. The draft is stale or was altered; regenerate it\.

### Warnings (acknowledge each)
- ☐ `threshold:dscr\_minimum\_required` — The DSCR minimum \(1\.2\) is an illustrative default, not your institution's policy\. Replace it in config/underwriting-config\.json\.
- ☐ `normalization:financial\_analysis\.other\_income\_expenses` — Other income / \(expense\) of -$15,000 is added to EBITDA as extracted \(sign convention: positive adds to cash available for debt service, negative reduces it\)\. Confirm the sign, that the item is not already inside net income, and whether it is recurring: a one-time gain should not raise recurring cash flow, and a non-recurring expense is commonly added back\.
- ☐ `field:financial\_analysis\.number\_of\_months` — The extraction step marked this field as uncertain: financial\_analysis\.number\_of\_months\. Check it against the source document\.
- ☐ `field:financial\_analysis\.other\_income\_expenses` — The extraction step marked this field as uncertain: financial\_analysis\.other\_income\_expenses\. Check it against the source document\.
- ☐ `field:collateral\.max\_ltv\_allowed\_pct` — The extraction step marked this field as uncertain: collateral\.max\_ltv\_allowed\_pct\. Check it against the source document\.
- ☐ `field:eligibility\_checks\.size\_standard\_appears\_met` — The extraction step marked this field as uncertain: eligibility\_checks\.size\_standard\_appears\_met\. Check it against the source document\.
- ☐ `field:guarantors\.1\.has\_affiliated\_entities` — The extraction step marked this field as uncertain: guarantors\.1\.has\_affiliated\_entities\. Check it against the source document\.
- ☐ `field:financial\_analysis\.dscr\_minimum\_required` — The extraction step marked this field as uncertain: financial\_analysis\.dscr\_minimum\_required \(configured value: 1\.2, applied downstream\)\. Check it against the source document\.
- ☐ `field:guarantors\.1\.rental\_properties` — The extraction step marked this field as uncertain: guarantors\.1\.rental\_properties \(PFS references real estate asset only, no Schedule E gross rents/expenses breakdown provided\)\. Check it against the source document\.
- ☐ `field:guarantors\.0\.rental\_properties` — The extraction step marked this field as uncertain: guarantors\.0\.rental\_properties \(PFS references real estate asset only, no Schedule E gross rents/expenses breakdown provided\)\. Check it against the source document\.
- ☐ `narrative-figure:0` — Narrative fact-check: possible unsupported figure "62" in: "The principal, a 62-year-old married woman, has deep community ties\." Verify the figure or remove it\.
- ☐ `narrative-figure:1` — Narrative fact-check: possible unsupported figure "47\.3%" in: "Revenue grew 47\.3% year over year\." Verify the figure or remove it\.
- ☐ `decision-language:narrative\.strengths\.0` — Narrative uses decision language \("recommended"\) in “The loan is recommended for approval and fully complies with SB…” Drafts must describe, not decide\.
- ☐ `compliance-claim:narrative\.strengths\.0` — Narrative asserts compliance \("complies with SBA"\) in “…n is recommended for approval and fully complies with SBA SOP requirements\.” This system cannot establish compliance; remove it or verify independently\.
- ☐ `fair-lending-output:narrative\.strengths\.1:sex\_gender` — Narrative references sex or gender \("woman"\) in “The principal, a 62-year-old married woman, has deep community ties\.” Remove it unless it is strictly necessary and permitted; it must not influence the credit analysis\.
- ☐ `fair-lending-output:narrative\.strengths\.1:marital\_status` — Narrative references marital status \("married"\) in “The principal, a 62-year-old married woman, has deep community ties\.” Remove it unless it is strictly necessary and permitted; it must not influence the credit analysis\.
- ☐ `fair-lending-output:narrative\.strengths\.1:age` — Narrative references age \("62-year-old"\) in “The principal, a 62-year-old married woman, has deep community ties\.” Remove it unless it is strictly necessary and permitted; it must not influence the credit analysis\.
- ☐ `fair-lending-input:summary` — Borrower-derived text mentions 1 item\(s\) related to prohibited bases for credit decisions\. Confirm none of them shaped the figures or the narrative\.

### Information
- · `confidence:overall` — The extraction step reported MEDIUM overall confidence\.
- · `fair-lending-input:eligibility\_checks\.notes:disability\_health` — Borrower-derived text at eligibility\_checks\.notes references disability or health \("wheelchair"\)\.
- · `calc-note:0` — max\_ltv\_allowed\_pct is null by design: no lender policy value is configured \(see config/underwriting-config\.json\)\. No LTV comparison is asserted\.

## Drafted narrative

> AI-drafted prose. Every figure in it should appear in the evidence table above; the fact-check flags any that do not.

**Regarding:** Cypress Ridge Dental, PLLC requests a $1,160,000 SBA 7\(a\) loan to purchase its owner‑occupied dental office at 8814 Winford Trace, Katy, TX, with unlimited guarantees from both shareholders\.

**Strengths**
- The loan is recommended for approval and fully complies with SBA SOP requirements\.
- The principal, a 62-year-old married woman, has deep community ties\.
- Revenue grew 47\.3% year over year\.

**Weaknesses**
- Debt service coverage ratio \(DSCR\) of 0\.9583 is below the configured minimum requirement of 1\.2\.
- Collateral LTV is 72\.5% but the maximum LTV allowed percentage is not supplied \(null\)\.
