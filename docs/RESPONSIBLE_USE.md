# Responsible use

This project drafts credit memos with AI assistance. Lending decisions affect people and are regulated;
this document states plainly what the software does, what it does not do, and what a lender would
still need before using anything like it with real applicants.

## Intended use

- Preparing a **draft** credit memo from a borrower's documents, for a **qualified human underwriter**
  to check, correct and either accept into the loan file or send back.
- Demonstrations and research with the **synthetic** documents in `synthetic/`.

## Not intended for

- Approving, denying, pricing or ranking loan applications — there is no code path that does this.
- Producing adverse-action reasons or any customer-facing communication.
- Establishing that a file meets SBA program requirements or any law or regulation.
- Processing real borrower data without the lender's written authorization, a data-processing
  agreement with every AI provider involved, and the lender's own compliance and security review.

## Human oversight, as built

| Mechanism | Where |
|---|---|
| Every output is labelled a draft; `automated_credit_decision` is always `null` | `review/index.mjs` |
| The model writes only three prose fields; every figure, name and date is filled from data by code | `n8n/lib/drafting-core.js` |
| Each figure shows where it came from (extracted / computed / configured / missing); computed figures show their formula and are independently recomputed | `review/evidence.mjs` |
| Threshold comparisons are worded as observations ("below the configured minimum of …"), never pass/fail, and name the threshold's origin (illustrative default vs. lender policy) | `review/evidence.mjs` |
| Every uncertain field, validation finding, unsupported narrative figure and screen hit becomes a flag; warnings must each be acknowledged; blockers make acceptance impossible | `review/index.mjs` |
| Accepting a draft also requires an attestation that the flagged items were checked against the source documents and that this is not a credit decision | `review/index.mjs`, `ReviewPanel.tsx` |
| Review outcomes describe the draft only: `draft_accepted`, `changes_requested`, `draft_rejected` — enforced by a database CHECK constraint | `supabase/schema.sql` |
| Reviews are append-only; who and when are set by the database, not the browser | `supabase/schema.sql` (tested in `selftest-rls.mjs`) |
| A review is bound to the exact draft it was made against (SHA-256 over the whole stored draft, flags and evidence; required on submission), and is shown as stale if the rebuilt packet differs | `review/index.mjs` |
| A replayed pipeline trigger cannot overwrite a draft: the workflow claims a job only while it is `uploaded` | `n8n/build-workflow.mjs` ("Load Job") |
| A figure the model stated but code could not recompute (an annual debt service with no monthly payments) is labelled as extracted, must be acknowledged, and is never compared against a threshold | `review/evidence.mjs` |
| Pipeline diagnostics (schema mismatches, coerced or nulled values, reshaped narrative, truncated responses) become flags; a truncated response blocks acceptance | `review/index.mjs` |

## Fair-lending considerations

Credit decisions must not be based on characteristics such as race, color, religion, national origin,
sex, marital status or age (among others). What this project does about that:

- **Input design.** The extraction schema asks for no protected characteristic. A test fails if one is
  ever added (`schemaProhibitedFields` in `review/screens.mjs`, checked in `selftest-review.mjs`).
  Citizenship / permanent-residency status is captured because SBA program eligibility asks about it.
- **Output screen.** The AI-written narrative is scanned for references to protected characteristics;
  each hit is a flag the reviewer must resolve before accepting. Citizenship mentions are reported too,
  so a reviewer can confirm they are used only for the eligibility question.
- **Input screen.** Borrower-derived text (notes, descriptions) is scanned as well, so the reviewer knows
  when such information is present in the file and can confirm it did not shape the draft.
- **Decision-language and compliance-claim screens** catch narrative that decides or asserts compliance.

**Limits — read these.** The screens match keywords. They miss paraphrases and proxies (for example an
address or ZIP code standing in for a protected characteristic), and they produce false positives.
Nothing here measures disparate impact, tests outcomes across groups, or validates the model. These are
aids that make a human look; they are not a fairness assessment or a compliance control.

## Known failure modes

- **Extraction errors** — a figure misread, attributed to the wrong year or document, or missed. Mitigated
  by nullable fields, `fields_needing_review`, plausibility checks and human review; **not measured**.
- **Narrative errors** — the fact-check flags numbers not found in the data but cannot judge whether a
  sentence's meaning is right.
- **Configuration errors** — a wrong threshold silently changes every observation. The DSCR minimum ships
  as an illustrative default and is flagged as such; an implausibly low maximum LTV is refused at run time.
- **Prompt injection** — borrower documents are untrusted. The prompts tell the model to treat them as
  data (before and after the documents), arithmetic and templating never execute model output, and a
  human reviews everything. Residual risk remains, as with any LLM system.

## Data handling

- The repository contains synthetic data only. `.gitignore` is deny-by-default for documents and
  spreadsheets, and CI runs a secret scan.
- Documents are sent to third-party AI APIs during extraction and drafting. Check each provider's data
  retention and training terms before sending anything real; free tiers are not appropriate for borrower data.
- Uploaded files live in a private, per-organization storage folder; Row Level Security isolates
  organizations in the database (see [`SECURITY.md`](../SECURITY.md)).

## What a lender would still need

Its own credit policy and thresholds in `config/underwriting-config.json`; legal and compliance review;
model-risk review and an accuracy evaluation on representative (consented or synthetic) files; data
agreements with the AI providers; retention and deletion rules; and a security assessment of the
deployment. None of these exist in this repository.
