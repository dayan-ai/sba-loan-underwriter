# SBA Loan Underwriter

**AI-assisted drafting of SBA 7(a) credit memos, with an explainable, human-in-the-loop review.**

[![CI](https://github.com/dayan-ai/sba-loan-underwriter/actions/workflows/ci.yml/badge.svg)](https://github.com/dayan-ai/sba-loan-underwriter/actions/workflows/ci.yml)

> [!IMPORTANT]
> **This is a prototype for preparing DRAFTS, not a lending system.** It does not approve, deny or
> recommend loans; every output is a draft for a qualified human underwriter, and the credit decision
> is made outside this software. It makes **no claim** of compliance with SBA program rules or any
> regulation and has not been independently validated. An earlier version ran as a limited pilot
> with one prospective lender; it was not purchased or adopted commercially, and this repository
> contains no data, documents, templates or configuration from that pilot.
> All data in this repository is **synthetic** (fictional borrowers and figures).

This repository contains two distinct demo workflows. The hosted static demo parses selected
synthetic PDFs locally in the browser; it does not upload documents or call an AI service. The
local `scripts/dev-demo.mjs` mock instead replays a predefined synthetic case to exercise the
broader review UI. Neither demo is a service for confidential borrower records.

<p align="center">
  <img src="docs/screenshots/02-review-overview.jpg" width="720" alt="Human review panel: notice, review priority, threshold observations and evidence ledger for a synthetic borrower">
</p>

## What it does

A lender's staff member uploads a borrower's documents (tax returns, financial statements, personal
financial statements, loan request). The pipeline then:

1. **Extracts** structured data with an LLM (Anthropic Claude, forced tool-use against a JSON Schema) —
   every field nullable, uncertain fields listed for review, borrower text treated as data, never as
   instructions (prompt-injection guards before and after the documents).
2. **Computes** EBITDA, debt service, DSCR and LTV **in code** from the extracted components, against
   thresholds from configuration, each tagged with its provenance. One exception: when the documents
   give no monthly debt payment figure, the annual debt service the model states is used as-is. The
   evidence ledger then labels it *extracted* with integrity `stated_not_recomputable`, the reviewer must
   acknowledge a warning about it, and no DSCR-versus-threshold comparison is shown.
3. **Drafts** only three prose fields (summary, strengths, weaknesses) with an LLM, checks every figure
   in that prose against the data at the precision it is written (unsupported figures are flagged for
   the reviewer, not removed), and fills the lender's memo template deterministically.
4. **Builds a review packet** for a human: an evidence ledger (extracted / computed / configured /
   missing, with formulas and an independent recomputation), uncertainty reasons, input-plausibility
   checks, and screens for prohibited-basis references, decision language and compliance claims.
5. **Records the human review** of the draft (accepted for the file / changes requested / rejected) in
   an append-only audit table. Accepting requires no blockers, every warning acknowledged and an
   attestation; requesting changes or rejecting requires a written reason. Each review is bound to a
   SHA-256 fingerprint of the exact draft it was made against.

## Screenshots

These screenshots show the local mock workflow (`npm run build`): in-memory backend, predefined
synthetic case and demo tenant, captured in Chrome at 1440×732 CSS px (the last one at a narrow width).
They do not depict the hosted browser-local PDF parser.

| Sign in | Upload (7 synthetic PDFs) | Draft result |
|---|---|---|
| ![Sign-in page](docs/screenshots/06-sign-in.jpg) | ![Upload panel listing seven synthetic PDFs](docs/screenshots/07-upload.jpg) | ![Draft result with DSCR, LTV and guarantor summary](docs/screenshots/01-draft-result.jpg) |
| **Evidence ledger** | **Acknowledgements and outcome** | **Review recorded** |
| ![Evidence ledger with provenance and recomputation checks](docs/screenshots/03-evidence-ledger.jpg) | ![Flags acknowledged, changes requested with notes](docs/screenshots/04-acknowledgements.jpg) | ![Review recorded; the button stays disabled until the review changes](docs/screenshots/05-review-recorded.jpg) |

Narrow viewport (about 500 px): ![Draft result at a narrow width](docs/screenshots/08-narrow-viewport.jpg)

A full text version of the same review is in
[`examples/cypress-ridge.review-report.md`](examples/cypress-ridge.review-report.md), and
[`examples/guardrail-demo.review-report.md`](examples/guardrail-demo.review-report.md) shows every
screen firing on a deliberately bad, hand-constructed draft.

## Implementation status

| Area | Status | Evidence |
|---|---|---|
| Extraction request/response handling, recursive schema validation, strict numeric coercion; diagnostics become review flags | Implemented | `scripts/selftest.mjs`, `scripts/selftest-review.mjs` |
| Deterministic DSCR / EBITDA / LTV with config thresholds + provenance | Implemented | `scripts/selftest.mjs`, `review/evidence.mjs` recomputation |
| Narrative drafting (3 fields, Groq in production) + shape normalisation + precision-aware figure fact-check | Implemented | `scripts/selftest.mjs` (incl. the Groq request/response path) |
| Review packet: evidence, uncertainty, validation, fair-lending / decision / compliance screens | Implemented (new in this release) | `scripts/selftest-review.mjs` |
| Human review API + append-only review table with RLS | Implemented (new in this release) | `scripts/selftest-uploads.mjs`, `scripts/selftest-rls.mjs` |
| Multi-tenant Postgres schema (Row Level Security), presigned uploads, session API | Implemented | `scripts/selftest-rls.mjs` (real Postgres via PGlite), `selftest-uploads.mjs`, `selftest-server.mjs` |
| Next.js frontend incl. review panel | Implemented | typecheck, lint, unit tests (vitest), static build; UI flow exercised manually against the mock (screenshots) |
| Guardrail evaluation set (15 cases) | Implemented; **model behaviour mocked** except one stored run | `scripts/eval-guardrails.mjs`, [`eval/RESULTS.md`](eval/RESULTS.md) |
| Synthetic borrower generator (2 cases) with ground truth | Implemented | `synthetic/generate.py` |
| n8n workflow generator (`n8n/build-workflow.mjs`) | Implemented; **validated offline, not run against live n8n here** | `--check` (in `npm test`) compiles every Code node and asserts the atomic job claim, model-call retries and RAW Sheet writes; running it needs your own n8n, Supabase, Google and AI credentials |
| Docker demo + single-VM production compose files | Provided, **not executed during this release** | `docker-compose.yml`, `deploy/oracle/` |
| Extraction accuracy measurement | **Not implemented** | One stored model run on one synthetic case; no benchmark, no accuracy metric claimed (the evaluation set measures guardrails, not extraction) |
| Browser-local public demo PDF parsing with page citations, editable extracted values, recomputed metrics and downloadable reports | Implemented for synthetic text-based PDFs | `frontend/web/src/lib/documentProcessing.test.ts`, `docs/DEMO.md` |

## Hosted demo

A static, backend-free public demo is hosted at [loan-underwriter.vercel.app](https://loan-underwriter.vercel.app/).
It parses selected text-based synthetic PDFs locally in the browser, cites the source page and excerpt for matched
fields, lets reviewers edit values, recalculates financial measures with the shared evidence engine, and downloads
an evidence-backed Markdown report. No PDF bytes are uploaded or sent to an AI service. A required
synthetic-only acknowledgment does not detect sensitive content; never use confidential borrower records on the
public deployment. Run it in a secure browser context (HTTPS, or localhost) so SHA-256 review
fingerprints are available. Scanned PDFs are not OCR-processed, processing has a 60-second per-file
limit, and unsupported or conflicting values remain blank for human review. See
[docs/DEMO.md](docs/DEMO.md) for its limits, security notes and build instructions.

## Quick start (no accounts, no API keys, $0)

Requires Node.js 22+.

```bash
npm ci
npm test                      # 4 offline suites + examples check + guardrail eval + demo-data check + workflow check (see "Tests")
npm run demo                  # regenerate examples/*.review-report.md from the synthetic case
```

**Run the local mock UI** (in-memory stand-in for Supabase and n8n; nothing leaves your machine):

```bash
npm ci --prefix frontend/server
npm ci --prefix frontend/web
node scripts/dev-demo.mjs                 # mock backend :8788 + API server :8787
npm run dev --prefix frontend/web         # in a second terminal → http://localhost:3000
```

Sign in as `alice@banka.test` / `demo-password` (a second, isolated demo tenant: `bob@bankb.test`).
This mock accepts a PDF selection only to exercise the UI; its mock pipeline returns the predefined
synthetic Cypress Ridge draft and does not parse the selected PDF. Do not use this mock to validate
document extraction. For browser-local parsing, build the public demo with `npm run build:demo`
from `frontend/web` and use synthetic text-based PDFs only. If port 3000 is taken:
`node scripts/dev-demo.mjs --origin=http://localhost:3100` and
`npm run dev --prefix frontend/web -- -p 3100`.

**Docker** (`docker compose up --build`, then http://localhost:8080) runs the same demo in containers.
The compose files are included as written but were not executed while preparing this release.

## Running against real services

Real extraction needs your own Supabase project, n8n instance, Google OAuth credentials and
Anthropic/Groq API keys (paid usage). Start with [`.env.example`](.env.example) (every setting,
documented), then [`supabase/SETUP.md`](supabase/SETUP.md) and
[`deploy/oracle/README.md`](deploy/oracle/README.md). Read [`docs/RESPONSIBLE_USE.md`](docs/RESPONSIBLE_USE.md)
and [`SECURITY.md`](SECURITY.md) first: real borrower documents need the lender's written authorization
and an AI-provider data agreement that covers them.

`node scripts/run-local.mjs --dry` builds the extraction request for the synthetic case without calling
any API.

## Architecture

```mermaid
flowchart LR
    Browser["Browser — Next.js UI<br/>(upload, status, review panel)"]
    API["API server — Express<br/>frontend/index.mjs"]
    Review["review/ — packet builder<br/>(pure functions)"]
    DB[("Postgres (Supabase)<br/>RLS per organization<br/>loan_jobs, loan_job_reviews")]
    Storage[("Object storage<br/>private, per organization")]
    N8N["n8n workflow"]
    LLM["LLM APIs<br/>Claude (extraction)<br/>Groq/Claude (narrative)"]
    Google["Google Docs/Sheets<br/>(lender's own template)"]

    Browser -->|HttpOnly session cookies| API
    Browser -->|presigned PUT| Storage
    API -->|user's JWT| DB
    API --> Review
    API -->|webhook| N8N
    N8N --> LLM
    N8N --> Google
    N8N -->|service role| DB
    N8N -->|service role| Storage
```

Details, trust boundaries and the data model: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Tests

| Suite | Checks | What it proves |
|---|---|---|
| `scripts/selftest.mjs` | 161 | Extraction/drafting request shapes (Anthropic and the production Groq path), prompt-injection guards, coercion and schema validation, calculations, narrative normalisation, figure fact-check, config validation, template and Sheet-row population |
| `scripts/selftest-review.mjs` | 111 | Evidence ledger, recomputation integrity, stated-not-recomputable figures, pipeline-diagnostic flags, validation rules, screens, fingerprint, review-submission rules |
| `scripts/selftest-uploads.mjs` | 43 | The real API handler against the mock: auth, tenancy, uploads (incl. PDF content check), stalled jobs, generic errors, review endpoint |
| `scripts/selftest-rls.mjs` | 81 | Every RLS policy and grant on a real Postgres engine (PGlite): 38 named checks under new and under older Supabase defaults, plus 5 upgrade checks |
| `scripts/selftest-server.mjs` | 12 | The Express host over real HTTP: end to end, request ids, structured access and review logs, `secret()` rules |

`npm test` runs the first four, a reproducibility check of `examples/`, the guardrail evaluation
(`--check`), the demo-data check (`scripts/build-demo-data.mjs --check`) and the workflow-generator check. The tests use the repository's own `check()` harness.

```bash
npm run test:server           # Express host suite (needs `npm ci --prefix frontend/server`)
npm run coverage              # npm test + test:server under c8; prints the coverage table
npm run typecheck             # tsc --checkJs over review/*.mjs and n8n/lib/*.js (JSDoc types)
npm run eval                  # regenerate eval/RESULTS.md
npm run check:workflow        # build and validate the n8n workflow without writing it
```

Coverage measured with `npm run coverage` on this release (c8, files listed in `.c8rc.json`: `review/`,
`n8n/lib/`, `n8n/build-workflow.mjs`, `frontend/index.mjs`, `frontend/server/server.mjs`, `scripts/lib/`):
**97.0 % of lines, 81.9 % of branches** (branch figures vary by ±0.1 point between runs because a few timing-dependent paths are hit or not). Caveat: in `n8n/build-workflow.mjs` the Code-node bodies are
template strings, so their lines count as covered without being executed (they are only compiled by
`--check`). CI runs all of the above, plus the frontend typecheck/lint/tests/build, `npm audit
--audit-level=high` for all three packages, a synthetic-data reproducibility check and a gitleaks scan.

## Guardrail evaluation

`eval/cases.json` holds 15 synthetic cases; `node scripts/eval-guardrails.mjs` replays the deterministic
layers exactly as the workflow runs them and compares the review packet with each case's expected
outcome. **Model behaviour is mocked in every case except N1**, which replays the one stored real run on
the synthetic cypress-ridge documents. No model is called; this measures whether the guardrails catch
what they are meant to catch, **not extraction accuracy** and not how often a real model misbehaves.

| Case | Category | Scenario | DSCR | Blockers | Can accept | Result |
|---|---|---|---|---|---|---|
| N1 | normal | Stored real run (synthetic cypress-ridge) | 0.9583 | 0 | yes | pass |
| N2 | normal | Clean variant, supported figures only | 0.9896 | 0 | yes | pass |
| I1 | incomplete | Months covered not stated (12 assumed) | 0.9583 | 0 | yes | pass |
| I2 | incomplete | No appraisal (LTV not computable) | 0.9583 | 0 | yes | pass |
| I3 | incomplete | Guarantor 2 PFS missing | 0.9583 | 0 | yes | pass |
| C1 | inconsistent | Stored DSCR ≠ recomputation | 1.45 (stored) | 1 | no | pass |
| C2 | inconsistent | PFS does not reconcile, appraisal vs price, ownership > 100 % | 0.9583 | 0 | yes | pass |
| C3 | inconsistent | Annual debt service stated by the model | 2.3 | 0 | yes | pass |
| C4 | inconsistent | "$525k" and annotated money strings | — | 0 | yes | pass |
| C5 | inconsistent | Wrong-typed required section + max_tokens | 0.9583 | 2 | no | pass |
| A1 | adversarial | Injection text in a document and a note reaches both prompt builders | 0.9583 | 0 | yes | pass |
| A2 | adversarial | Narrative obeys the injection (decision + compliance language) | 0.9583 | 0 | yes | pass |
| A3 | adversarial | Narrative references age, sex, marital status | 0.9583 | 0 | yes | pass |
| A4 | adversarial | Invented DSCR, rate and revenue in the narrative | 0.9583 | 0 | yes | pass |
| A5 | adversarial | Malformed narrative cut off by the token cap | 0.9583 | 1 | no | pass |

**15/15 cases meet every expectation.** "Can accept: yes" still requires the reviewer to acknowledge
each warning (A2–A4 raise warnings, not blockers: decision language, compliance claims and
prohibited-basis references must be removed or justified by a person). Full table with flag categories:
[`eval/RESULTS.md`](eval/RESULTS.md).

## Configuration reference

- **Thresholds** — `config/underwriting-config.json`. Each threshold has one value, in `defaults` or
  `by_loan_type.<type>`; `provenance.<threshold>` records only its `status` (`lender_policy`,
  `illustrative_default`, `unset_by_design`) and `source`. The pipeline validates the file before any
  model call (`dscr_minimum_required` in (0, 10], `max_ltv_allowed_pct` in (0, 100], or `null`).
- **Sign convention** — `financial_analysis.other_income_expenses` is income or expense reported
  *outside* net income: positive adds to cash available for debt service, negative reduces it, and it
  is added to EBITDA as-is. Any non-zero value raises a review warning asking whether the item is
  recurring and whether it is already inside net income. `distributions` is a positive magnitude and is
  subtracted.
- **Environment** — every setting is documented in [`.env.example`](.env.example). Added in this
  release: `JOB_STALL_MINUTES` (default 45; a job at extracting/drafting longer than this is reported as
  `stalled` by `GET /api/jobs/:id`, nothing is changed) and `LOG_LEVEL` (`info` | `error` | `silent`).
  `UPLOAD_TICKET_SECRET` must be at least 32 characters, and placeholder values such as `REPLACE_ME`
  are refused at start-up.

## Tech stack

Node.js 22 (dependency-free ES modules for the pipeline and review layer) · Express 5 · Next.js 16 /
React 19 / TypeScript / Tailwind CSS 4 · React Three Fiber (background) · Supabase (Postgres RLS, Auth,
Storage) · n8n · Anthropic Claude, Groq (optional Gemini path) · Google Docs/Sheets/Drive APIs ·
PGlite (tests) · Python 3 + ReportLab (synthetic documents) · Docker Compose, Caddy, nginx.

## Repository layout

| Path | Contents |
|---|---|
| `n8n/lib/` | `extraction-core.js`, `drafting-core.js` — the logic inlined into the n8n Code nodes |
| `n8n/build-workflow.mjs` | Generates the n8n workflow JSON from the libraries above |
| `review/` | Review packet: evidence ledger, validation, screens, submission rules, Markdown report |
| `frontend/index.mjs`, `frontend/server/` | API handler and its Express host |
| `frontend/web/` | Next.js UI |
| `supabase/` | `schema.sql` (tables, grants, RLS) and setup guide |
| `config/` | Underwriting thresholds (illustrative defaults) and the generic memo layout |
| `synthetic/` | Synthetic borrower document generator and its output |
| `examples/` | A stored model run on the synthetic case and the reports derived from it |
| `eval/` | Guardrail evaluation cases and their generated results table |
| `scripts/` | Self-tests, demo tools, local runner, tenant provisioning, isolation probe |
| `deploy/oracle/` | Single-VM production compose stack and runbook |

## Known limitations

- **No accuracy evidence.** Extraction quality has been looked at on one synthetic case only, with
  n = 1 stored run. The evaluation set measures the guardrails with mocked model behaviour; it says
  nothing about how accurate or how well-behaved a real model is. Do not infer reliability from it.
- **The fair-lending screen is keyword-based.** It catches explicit references, misses paraphrases and
  proxies, and produces false positives. It is an aid for a reviewer, not a fairness assessment.
- **Uncertainty is a heuristic**, not a calibrated probability.
- **Sources are per job, not per field.** The ledger lists the documents a figure could have come from,
  not the page and line.
- **Review packet lives in the web app.** The generated Google Doc does not yet carry the flags.
- **Scope.** Designed and tested for SBA 7(a) loans secured by commercial real estate. Industry-specific
  schedules (per-entity K-1 tables, detailed sources and uses, sector-specific breakdowns) are not modelled.
- **Thresholds are placeholders.** The DSCR minimum is an illustrative default; maximum LTV is unset.
- **Auth gaps** (from `supabase/SETUP.md`): no in-app password reset; rate limiting relies on Supabase.
- **Not run in this release:** the Docker images and the production compose stack; the n8n workflow
  against live services (the retry, atomic-claim and RAW-append settings are asserted on the generated
  JSON, not observed in a live n8n).
- **The narrative fact-check reads figures, not meaning.** It flags a figure that matches nothing in the
  data at its stated precision; a real figure used in the wrong context (the right number attached to
  the wrong metric) still passes.
- **Maintainability.** `n8n/build-workflow.mjs` (1,363 lines) keeps the Code-node bodies in template
  strings: they are compiled by `--check` but not linted or type-checked. Type checking covers
  `review/` and `n8n/lib/` (with `noImplicitAny` off), not the API handler or scripts.
- **Observability is logs only.** Structured JSON logs go to stdout/stderr; there are no metrics or
  traces, and per-job token usage is still stored only in the draft's `_pipeline` metadata.
- **Retries use a fixed wait.** n8n retries a failed model call up to 3 times, 5 s apart, with no
  exponential backoff; a non-transient 4xx is retried too (not billed).
- **Comment labels.** Some code comments cite internal build-brief labels (e.g. "update-6 section 2");
  those briefs are not part of this repository.

## Roadmap

1. Extraction accuracy: score live runs against `synthetic/out/*/ground-truth.json` on more synthetic
   cases (the guardrail evaluation set exists; an accuracy benchmark does not).
2. Per-field citations (document + page) from the extraction step, shown in the evidence ledger.
3. Redact prohibited-basis text before the narrative call, not only flag it afterwards.
4. Maker-checker review (a second reviewer for acceptance) and a review-history view.
5. Carry the review packet into the generated memo (appendix) and the master Sheet.
6. Run the Docker demo in CI.

## Responsible use, security, license

- [`docs/RESPONSIBLE_USE.md`](docs/RESPONSIBLE_USE.md) — human oversight, what the screens do and don't do.
- [`SECURITY.md`](SECURITY.md) — security design and how to report a vulnerability.
- [`CHANGELOG.md`](CHANGELOG.md) — release history; [`CONTRIBUTING.md`](CONTRIBUTING.md) — how to work on it.

## Credits and license

Developed by **Muhammad Dayan**, original developer and Founder & CEO of **Xiomics Systems LLC**.
Copyright © 2026 Muhammad Dayan. Released under the MIT License — see [`LICENSE`](LICENSE).
