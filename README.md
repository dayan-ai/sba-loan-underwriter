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
   an append-only audit table — only after every flag is acknowledged and the reviewer attests.

## Screenshots

All screenshots are the local demo (in-memory backend, synthetic case, demo tenant).

| Draft result | Evidence ledger | Review recorded |
|---|---|---|
| ![Draft result](docs/screenshots/01-draft-result.jpg) | ![Evidence ledger with formulas and recomputation checks](docs/screenshots/03-evidence-ledger.jpg) | ![Review recorded after all acknowledgements](docs/screenshots/05-review-recorded.jpg) |

A full text version of the same review is in
[`examples/cypress-ridge.review-report.md`](examples/cypress-ridge.review-report.md), and
[`examples/guardrail-demo.review-report.md`](examples/guardrail-demo.review-report.md) shows every
screen firing on a deliberately bad, hand-constructed draft.

## Implementation status

| Area | Status | Evidence |
|---|---|---|
| Extraction request/response handling, schema validation, numeric coercion | Implemented | `scripts/selftest.mjs` |
| Deterministic DSCR / EBITDA / LTV with config thresholds + provenance | Implemented | `scripts/selftest.mjs`, `review/evidence.mjs` recomputation |
| Narrative drafting (3 fields) + numeric fact-check | Implemented | `scripts/selftest.mjs` |
| Review packet: evidence, uncertainty, validation, fair-lending / decision / compliance screens | Implemented (new in this release) | `scripts/selftest-review.mjs` |
| Human review API + append-only review table with RLS | Implemented (new in this release) | `scripts/selftest-uploads.mjs`, `scripts/selftest-rls.mjs` |
| Multi-tenant Postgres schema (Row Level Security), presigned uploads, session API | Implemented | `scripts/selftest-rls.mjs` (real Postgres via PGlite), `selftest-uploads.mjs`, `selftest-server.mjs` |
| Next.js frontend incl. review panel | Implemented | typecheck, lint, static build; UI flow exercised manually against the mock (screenshots) |
| Synthetic borrower generator (2 cases) with ground truth | Implemented | `synthetic/generate.py` |
| n8n workflow generator (`n8n/build-workflow.mjs`) | Implemented, **not exercised by the tests** | Generates the workflow offline; running it needs your own n8n, Supabase, Google and AI credentials |
| Docker demo + single-VM production compose files | Provided, **not executed during this release** | `docker-compose.yml`, `deploy/oracle/` |
| Extraction accuracy measurement | **Not implemented** | One stored model run on one synthetic case; no benchmark, no metrics claimed |
| Per-field page citations | **Planned** | Sources are currently the job's document list |

## Quick start (no accounts, no API keys, $0)

Requires Node.js 22+.

```bash
npm ci
npm test                      # 4 offline suites + examples reproducibility check (see "Tests")
npm run demo                  # regenerate examples/*.review-report.md from the synthetic case
```

**Run the UI locally** (in-memory stand-in for Supabase and n8n; nothing leaves your machine):

```bash
npm ci --prefix frontend/server
npm ci --prefix frontend/web
node scripts/dev-demo.mjs                 # mock backend :8788 + API server :8787
npm run dev --prefix frontend/web         # in a second terminal → http://localhost:3000
```

Sign in as `alice@banka.test` / `demo-password` (a second, isolated demo tenant: `bob@bankb.test`).
Upload any PDF; the mock pipeline returns the synthetic Cypress Ridge draft so the review panel has
real content. If port 3000 is taken: `node scripts/dev-demo.mjs --origin=http://localhost:3100` and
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
| `scripts/selftest.mjs` | 100 | Extraction/drafting request shapes, prompt-injection guards, calculations, null handling, fact-check, template population |
| `scripts/selftest-review.mjs` | 84 | Evidence ledger, recomputation integrity, validation rules, screens, review-submission rules |
| `scripts/selftest-uploads.mjs` | 40 | The real API handler against the mock: auth, tenancy, uploads, review endpoint |
| `scripts/selftest-rls.mjs` | 81 | Every RLS policy and grant on a real Postgres engine (PGlite), for new and older Supabase defaults |
| `scripts/selftest-server.mjs` | 10 | The Express host over real HTTP, end to end |

`npm test` runs the first four plus a reproducibility check of `examples/`; CI also runs the server
suite, the frontend typecheck/lint/build, a synthetic-data reproducibility check and a gitleaks scan.
The tests use the repository's own lightweight `check()` harness (no test framework dependency);
there is no coverage tooling, so no coverage figure is claimed.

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
| `scripts/` | Self-tests, demo tools, local runner, tenant provisioning, isolation probe |
| `deploy/oracle/` | Single-VM production compose stack and runbook |

## Known limitations

- **No accuracy evidence.** Extraction quality has been looked at on one synthetic case only. There is
  no evaluation set or metric; do not infer reliability from the demo.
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
  against live services.
- **Comment labels.** Some code comments cite internal build-brief labels (e.g. "update-6 section 2");
  those briefs are not part of this repository.

## Roadmap

1. Evaluation harness: score extraction against `synthetic/out/*/ground-truth.json`; more synthetic cases.
2. Per-field citations (document + page) from the extraction step, shown in the evidence ledger.
3. Redact prohibited-basis text before the narrative call, not only flag it afterwards.
4. Maker-checker review (a second reviewer for acceptance) and a review-history view.
5. Carry the review packet into the generated memo (appendix) and the master Sheet.
6. Run the Docker demo in CI.

## Responsible use, security, license

- [`docs/RESPONSIBLE_USE.md`](docs/RESPONSIBLE_USE.md) — human oversight, what the screens do and don't do.
- [`SECURITY.md`](SECURITY.md) — security design and how to report a vulnerability.

## Credits and license

Developed by **Muhammad Dayan**, original developer and Founder & CEO of **Xiomics Systems LLC**.
Copyright © 2026 Muhammad Dayan. Released under the MIT License — see [`LICENSE`](LICENSE).
