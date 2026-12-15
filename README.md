# SBA Loan Underwriter

**An explainable SBA 7(a) credit-memo drafting prototype with evidence-backed human review.**

[![CI](https://github.com/dayan-ai/sba-loan-underwriter/actions/workflows/ci.yml/badge.svg)](https://github.com/dayan-ai/sba-loan-underwriter/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/dayan-ai/sba-loan-underwriter)](https://github.com/dayan-ai/sba-loan-underwriter/releases/tag/v0.1.0)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[Live demo](https://loan-underwriter.vercel.app/) · [Documentation](docs/DEMO.md) · [Architecture](docs/ARCHITECTURE.md) · [Responsible use](docs/RESPONSIBLE_USE.md) · [Release v0.1.0](https://github.com/dayan-ai/sba-loan-underwriter/releases/tag/v0.1.0)

> [!IMPORTANT]
> This is a prototype for preparing **drafts**, not a lending system. It does not approve, deny,
> rank or recommend loans. Every output requires qualified human review. It makes no claim of SBA
> or regulatory compliance and has not been independently validated for credit decisions.

This repository contains two deliberately different workflows:

| Workflow | What it does | Where data goes |
|---|---|---|
| **Hosted browser demo** | Parses text-based synthetic PDFs with PDF.js, extracts supported fields, recomputes financial measures and generates a downloadable Markdown report | PDF text stays in the browser; no upload, AI, backend or persistence |
| **Credentialed pipeline** | Uses a configurable LLM extraction and drafting pipeline, n8n, Supabase and Google services to produce an evidence packet and lender memo draft | Requires the lender's own credentials and infrastructure; not part of the public demo |

The public demo may process **synthetic documents only**. Never use confidential borrower records.
The synthetic-only acknowledgment is a required user confirmation, not sensitive-content detection.

<p align="center">
  <img src="docs/screenshots/02-review-overview.jpg" width="720" alt="Human review overview for a synthetic credit-memo draft">
</p>

## Try it

### Live browser demo

Open **[loan-underwriter.vercel.app](https://loan-underwriter.vercel.app/)**.

The demo is static and browser-local:

1. Confirm that every file is synthetic and contains no confidential borrower data.
2. Select one or more text-based PDF files.
3. Review and edit extracted values.
4. Inspect page citations and review flags.
5. Recompute DSCR, EBITDA and LTV.
6. Download an evidence-backed Markdown report.

Scanned/image-only PDFs are not OCR-processed. Unsupported or conflicting fields remain missing
and are flagged instead of guessed.

### Download release assets

| Download | Contents | Size |
|---|---|---|
| [Standalone browser demo ZIP](https://github.com/dayan-ai/sba-loan-underwriter/releases/download/v0.1.0/sba-loan-underwriter-v0.1.0-browser-demo.zip) | Static browser-local demo build | 1.24 MB |
| [Synthetic PDFs ZIP](https://github.com/dayan-ai/sba-loan-underwriter/releases/download/v0.1.0/sba-loan-underwriter-v0.1.0-synthetic-pdfs.zip) | Two synthetic PDF fixtures | 27.3 KB |
| [Cypress Ridge sample report](https://github.com/dayan-ai/sba-loan-underwriter/releases/download/v0.1.0/sample-report-cypress-ridge.md) | Downloadable example report | 9.0 KB |
| [Trailhead sample report](https://github.com/dayan-ai/sba-loan-underwriter/releases/download/v0.1.0/sample-report-trailhead-projection.md) | Downloadable example report | 7.5 KB |
| [Release notes](https://github.com/dayan-ai/sba-loan-underwriter/releases/download/v0.1.0/RELEASE_NOTES.md) | Release summary and known limitations | 3.8 KB |
| [SHA-256 checksums](https://github.com/dayan-ai/sba-loan-underwriter/releases/download/v0.1.0/SHA256SUMS.txt) | Integrity checks for all release assets | 508 B |

Verify a download on Windows:

```powershell
Get-FileHash .\sba-loan-underwriter-v0.1.0-browser-demo.zip -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

On Linux or macOS:

```bash
sha256sum sba-loan-underwriter-v0.1.0-browser-demo.zip
cat SHA256SUMS.txt
```

## Product walkthrough

The screenshots are from the local synthetic UI, not the hosted browser-local PDF parser.

| 1. Sign in | 2. Upload synthetic fixtures | 3. Inspect the draft |
|---|---|---|
| ![Synthetic demo sign-in](docs/screenshots/06-sign-in.jpg) | ![Synthetic PDF upload panel](docs/screenshots/07-upload.jpg) | ![Draft metrics and review result](docs/screenshots/01-draft-result.jpg) |

| 4. Review evidence | 5. Acknowledge findings | 6. Record the review |
|---|---|---|
| ![Evidence ledger](docs/screenshots/03-evidence-ledger.jpg) | ![Acknowledgement controls](docs/screenshots/04-acknowledgements.jpg) | ![Recorded review state](docs/screenshots/05-review-recorded.jpg) |

The [full Cypress Ridge review report](examples/cypress-ridge.review-report.md) and
[guardrail demo report](examples/guardrail-demo.review-report.md) are also available as text.

## How the systems differ

```mermaid
flowchart LR
    subgraph Public["Hosted public demo — no credentials"]
        A["User selects synthetic PDF"] --> B["PDF.js extracts selectable text in browser"]
        B --> C["Conservative field mapping"]
        C --> D["Shared evidence and review engine"]
        D --> E["Editable packet + downloadable report"]
    end

    subgraph Pipeline["Credentialed local or deployed pipeline"]
        F["Borrower documents"] --> G["Private object storage"]
        G --> H["n8n workflow"]
        H --> I["Claude or Groq model"]
        I --> J["Deterministic calculations"]
        J --> K["Human review packet"]
        K --> L["Google Docs / Sheets"]
    end
```

The public demo never calls the credentialed pipeline, an AI provider or a document-upload API.
The credentialed pipeline is for authorized, lender-owned deployments and requires written data
agreements and the lender's own security review.

## Features

- **Browser-local PDF parsing:** PDF.js text extraction for text-based synthetic PDFs.
- **Conservative extraction:** supported labels only; missing or conflicting values remain null.
- **Source evidence:** filename, page number and excerpt for recognized field values.
- **Editable review:** reviewers can change extracted values and recompute financial measures.
- **Existing financial engine:** EBITDA, debt service, DSCR and LTV are calculated deterministically.
- **Human-review safeguards:** evidence ledger, validation flags, acknowledgements and draft fingerprints.
- **Downloadable reports:** evidence-backed Markdown review reports.
- **Synthetic-only UI safeguards:** required acknowledgment and prominent public-demo warnings.
- **Credentialed pipeline:** separate, configurable LLM, Supabase, n8n and Google integration for
  authorized environments.

## Technology

| Area | Technology |
|---|---|
| Public browser demo | Next.js 16, React 19, TypeScript, PDF.js |
| Financial and review logic | Node.js ES modules in `review/` |
| Credentialed API | Express 5, Supabase Auth and Postgres RLS |
| Workflow orchestration | n8n |
| AI providers | Anthropic Claude, Groq, optional Gemini path |
| Output integrations | Google Docs, Sheets and Drive |
| Tests | Node.js self-test harness, Vitest, PGlite |
| Synthetic documents | Python 3 and ReportLab |
| Static deployment | Vercel static export or plain HTTPS static hosting |

## Beginner quick start

### Windows 11

Install [Node.js 22](https://nodejs.org/) and Git, open PowerShell, then:

```powershell
git clone https://github.com/dayan-ai/sba-loan-underwriter.git
Set-Location sba-loan-underwriter
corepack enable
npm ci
npm test
```

Run the local mock UI:

```powershell
npm ci --prefix frontend/server
npm ci --prefix frontend/web
```

Start the mock API and the frontend in separate PowerShell terminals:

```powershell
node scripts/dev-demo.mjs
npm run dev --prefix frontend/web
```

Open `http://localhost:3000`. Sign in as `alice@banka.test` with `demo-password`.
The local mock replay is not the browser PDF parser.

To build the browser-local public demo:

```powershell
npm run build:demo --prefix frontend/web
```

The static export is written to `frontend/web/out`.

### Linux

```bash
git clone https://github.com/dayan-ai/sba-loan-underwriter.git
cd sba-loan-underwriter
corepack enable
npm ci
npm test

npm ci --prefix frontend/server
npm ci --prefix frontend/web
```

In terminal 1:

```bash
node scripts/dev-demo.mjs
```

In terminal 2:

```bash
npm run dev --prefix frontend/web
```

Open `http://localhost:3000`. Sign in as `alice@banka.test` with `demo-password`.

Build the static browser demo:

```bash
npm run build:demo --prefix frontend/web
```

No API keys or paid services are required for these local checks or the public browser demo.

## Testing evidence

`npm test` covers extraction and draft logic, review packet construction, uploads, RLS, demo data,
guardrail expectations and n8n workflow generation. The frontend has additional lint, typecheck,
unit tests and a static build.

```bash
npm test
npm run test:server
npm run typecheck
npm run coverage
npm run build:demo --prefix frontend/web
```

CI additionally runs frontend lint/typecheck/tests/build, root tests, audits, a fixture
reproducibility check and secret scanning. Detailed suite counts and coverage are retained in
[the test section below](#verification).

## Verification

The implementation uses a repository-owned test harness:

| Suite | Scope |
|---|---|
| `scripts/selftest.mjs` | Extraction/drafting shapes, schema validation, calculations and narrative safeguards |
| `scripts/selftest-review.mjs` | Evidence ledger, recomputation, flags, fingerprints and review submission |
| `scripts/selftest-uploads.mjs` | API auth, tenancy, upload handling, stalled jobs and review endpoints |
| `scripts/selftest-rls.mjs` | Postgres RLS and grants under PGlite |
| `scripts/selftest-server.mjs` | Express HTTP behavior and structured logs |

Coverage is generated with `npm run coverage`; c8 configuration is in `.c8rc.json`.

## Repository layout

| Path | Contents |
|---|---|
| `frontend/web/` | Next.js public demo and local UI |
| `frontend/server/` | Express credentialed API host |
| `review/` | Evidence, calculations, validation, screens and report rendering |
| `n8n/` | Workflow generator and inline workflow logic |
| `supabase/` | Schema and setup guide |
| `synthetic/` | Synthetic borrower document generator and fixtures |
| `examples/` | Sample review reports |
| `eval/` | Guardrail cases and results |
| `docs/` | Demo, architecture, responsible-use and screenshot documentation |
| `deploy/` | Deployment runbooks |

## Known limitations

- No extraction accuracy benchmark or confidence calibration is claimed.
- The fair-lending and prohibited-basis screens are keyword-based aids, not fairness assessments.
- Sources in the credentialed pipeline are currently job/document-level, not consistently per field/page.
- Scanned PDFs are not OCR-processed in the browser demo.
- The browser demo cannot detect sensitive content and must not receive confidential records.
- The local mock replay does not parse uploaded PDFs.
- The credentialed system has not been validated against representative real borrower files.
- Real deployments require their own legal, security, model-risk, provider and retention reviews.

See [responsible use](docs/RESPONSIBLE_USE.md), [architecture](docs/ARCHITECTURE.md),
[demo limitations](docs/DEMO.md) and [known security considerations](SECURITY.md).

## Credits and license

Developed by **Muhammad Dayan**, Founder & CEO of **Xiomics Systems LLC**.
Copyright © 2026 Muhammad Dayan.

Released under the [MIT License](LICENSE).
