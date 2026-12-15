# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/). Finding IDs (SBA-H1 …) refer to the baseline quality
audit of the untagged initial publication (2026-12-12).

## [Unreleased]

## [0.1.0] - 2026-12-14

First tagged release. The code was first published on 2026-12-12 without a tag; this release covers
that publication, the hardening pass since then and the browser-local public demo. It is still a
prototype for preparing drafts, and what the system decides is unchanged: nothing.

### Fixed
- **Browser-local parser: false borrower-name conflicts.** Applicant headings ("Applicant Summary",
  a bare "Applicant legal name") were read as candidate names and blanked the real name as a
  conflict. Names now come only from labels, or from the table form `Applicant X` when X carries a
  legal-entity marker. Names that differ only in case or punctuation agree.
- **Browser-local parser: `$1.5k` read as 1.5.** Amounts are tokenised. `k`/`thousand`,
  `MM`/`mn`/`million` and `bn`/`billion` are scaled. Ambiguous `M`/`B`, percentages, non-USD currency,
  unrecognised formats (`12e3`, `1,23,456`) and "(in thousands)" pages are left blank with a named
  reason instead of being misread.
- **Browser-local parser: bare amounts such as `2050` discarded as years.** A lone four-digit figure
  after a financial label is kept as an amount and flagged for confirmation. Dates and contextual
  years (`FY2025`, `for 2025`, `11/2025`) are still ignored, and a page's year is no longer taken
  from an amount.
- The browser-local acceptance attestation no longer calls the draft "AI-assisted"; no model is used
  there.
- **SBA-H1** Narrative fact-check reads each figure with its context ($, %, x, k/m/million/bn) and
  accepts it only if the data holds a value within the precision it is written at; the 0–20
  small-count allowance applies only to bare integers. Invented ratios, rates and "$X million"
  figures are now flagged.
- **SBA-H2** A model-stated annual debt service (no monthly payment figure) is labelled `extracted` /
  `stated_not_recomputable`, raises a warning that must be acknowledged, and suppresses the DSCR
  threshold comparison. The README no longer claims the model never does arithmetic.
- **SBA-M1** Recursive schema validation (types incl. nullable unions, enum, required, properties,
  items, min/max); numeric coercion no longer guesses at "$1.2M", "45k" or annotated strings; schema
  issues, coercions and truncation reach the reviewer as flags (truncation and required-section type
  errors block acceptance).
- **SBA-M2** The master Sheet is appended with `valueInputOption=RAW`; numbers stay numeric.
- **SBA-M3** Review fingerprint is SHA-256 over the canonical whole draft, flags and evidence, and is
  required on submission (schema accepts legacy 8-hex values); the workflow claims a job atomically
  before any AI call, so replayed webhooks do nothing.
- **SBA-M4** Any non-zero `other_income_expenses` raises a warning explaining the sign convention; the
  extraction instruction states it.
- **SBA-L1/L2/L3** Stale comments corrected, dead helpers removed, the Gemini path gets the
  pre-document injection guard; experimental paths are marked.
- **SBA-L4** Generic client error messages with a request id; details only in server logs.
- **SBA-L6** Per-file cap equals the per-job cap (22 MiB); missing sizes fail closed; the API checks
  each upload's `%PDF-` header before creating a job.
- **SBA-L9** `secret()` refuses placeholder values and short HMAC keys; the runbook asks for an IP
  allowlist or VPN in front of the n8n editor.
- **SBA-L10** `.gitleaksignore` comment corrected (no fingerprint line changed).
- **SBA-L12** Thresholds have a single source and are validated before any model call.
- `frontend/server`: `npm audit fix` (body-parser, qs).

### Added
- **Browser-local public demo** (#2): user-selected PDFs are parsed in the browser with PDF.js; every
  matched field cites its file, page and excerpt; values are editable, metrics are recomputed, and an
  evidence-backed Markdown report can be downloaded. No AI, OCR, upload or backend. It is hosted at
  https://loan-underwriter.vercel.app/ on Vercel's free Hobby plan.
- Regression tests for the parser: labels, conflicting names, currency suffixes, ambiguous units,
  year-like amounts and missing values, plus both synthetic cases checked against `ground-truth.json`
  with metrics recomputed independently in the test.
- Release tooling: `scripts/build-release.mjs` (demo ZIP with a dependency-free `serve.mjs`,
  synthetic-PDF ZIP, sample reports, `SHA256SUMS.txt`), `.github/workflows/release.yml` (draft
  release from a tag), and `docs/RELEASING.md`. Sample reports in `examples/browser-demo/` are checked
  for reproducibility in CI (`npm run samples:check`).
- README: the three run modes (browser-local, local mock replay, credentialed LLM pipeline), screenshots
  of the hosted workflow, separate architecture diagrams, deployment, downloads, security and
  contributing sections.
- **SBA-H3** Tests for the production Groq narrative path; shared narrative normalisation (text only,
  capped) with issues and truncation surfaced as flags; `node n8n/build-workflow.mjs --check`;
  c8 coverage (`npm run coverage`).
- **SBA-M5** Model calls retried by n8n (3 attempts, 5 s apart); Groq `temperature: 0` and
  `max_completion_tokens`; `stalled` in the job response after `JOB_STALL_MINUTES`.
- **SBA-M6** Offline guardrail evaluation set (`eval/`, 15 cases, model behaviour mocked except one
  stored run) with `eval/RESULTS.md`, checked in `npm test`.
- **SBA-M8** Structured JSON access and review-audit logs with `X-Request-Id`; pseudonymous ids only.
- **SBA-M9** `tsconfig.json` + `npm run typecheck` (checkJs over `review/` and `n8n/lib/`).
- **SBA-L8** CI: actions pinned to commit SHAs, job timeouts, `.nvmrc`, pinned
  `synthetic/requirements.txt`, typecheck, coverage, `npm audit --audit-level=high` for all packages,
  frontend unit tests, full-history gitleaks scan on a weekly schedule and on demand.
- Frontend changes (accessibility, stalled state, safe exports, CSP) are listed in their own commits.

### Initial publication (2026-12-12, untagged)

Initial public code: AI-assisted SBA 7(a) credit-memo drafting prototype with an evidence ledger,
review packet and human review recording; multi-tenant Supabase schema with RLS; Next.js UI; n8n
workflow generator; synthetic borrower documents.
