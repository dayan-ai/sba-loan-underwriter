# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/). Finding IDs (SBA-H1 …) refer to the baseline quality
audit of release 0.1.0.

## [Unreleased]

Hardening pass. Still a prototype for preparing drafts; no change to what the system decides (nothing).

### Fixed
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

## [0.1.0] - 2026-12-12

Initial public release: AI-assisted SBA 7(a) credit-memo drafting prototype with an evidence ledger,
review packet and human review recording; multi-tenant Supabase schema with RLS; Next.js UI; n8n
workflow generator; synthetic borrower documents.
