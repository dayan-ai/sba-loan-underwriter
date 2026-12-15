# Hosted public demo (static, browser-local)

The public demo is a static Next.js export with no backend. It accepts actual text-based PDF files, extracts explicitly labelled fields with PDF.js in the browser, recomputes financial measures using the project's existing evidence engine, and creates a review packet and downloadable Markdown report. Use synthetic documents only.

## What it does

- Requires a user acknowledgment that the selected documents are synthetic and contain no confidential borrower records. The acknowledgment resets whenever files are added or removed; it cannot detect sensitive content.
- Accepts user-selected PDFs and processes their bytes in the browser. The files are not uploaded or persisted.
- Extracts only supported labels from selectable PDF text. Each matched value includes its source filename, page number and text excerpt; duplicate filenames are disambiguated. Conflicting values, unrecognized reporting periods, and unsupported fields remain blank and are marked for review.
- Recomputes EBITDA, annual debt service, DSCR and LTV using `review/evidence.mjs`. No lender threshold is assumed or configured in the hosted demo.
- Lets a reviewer edit extracted values, inspect their source excerpts, refresh calculations and the evidence ledger, acknowledge review flags, and record a draft-only review in browser memory.
- Downloads an evidence-backed Markdown report containing calculations, review flags, field citations and the human-review notice.
- Keeps the synthetic-only and no-credit-decision warnings visible throughout the workflow.
- Requires a secure browser context (HTTPS or localhost) for SHA-256 review fingerprints; parsing stops visibly if fingerprinting is unavailable.

The synthetic fixtures in `synthetic/out/cypress-ridge/` (7 PDFs) and `synthetic/out/trailhead-projection/` (4 PDFs) exercise the parser; the same files are in each release's `synthetic-pdfs` ZIP, and the reports the demo produces for them are in [`examples/browser-demo/`](../examples/browser-demo/). On the projection case, projected income is deliberately left blank: projections are not historical results. Other text-based layouts may have no matching fields; the demo will leave them blank instead of guessing. Scanned/image-only PDFs are not OCR-processed. Each PDF is limited to 15 MB, 80 pages and 60 seconds of processing; the combined selection is limited to 30 MB. If no selected PDF contains selectable text, processing stops with an explicit error.

## How values are read

- **Borrower name:** `Applicant: X`, `Applicant legal name: X`, `Borrower legal name: X`, or the table form `Applicant X` when X carries a legal-entity marker (LLC, PLLC, Inc., Corp., LP, Ltd., DBA, ...). Headings such as "Applicant Summary" or a bare "Applicant legal name" are ignored. Names that differ only in case or punctuation agree; genuinely different names leave the field blank with every source cited.
- **Amounts:** `$`, thousands separators, `(15,000)` and `-15,000` negatives. Suffixes `k`/`thousand`, `MM`/`mn`/`million` and `bn`/`billion` are scaled (`$1.5k` = 1,500). These are refused with a named reason and left blank: an ambiguous `M` or `B`, a percentage, a non-USD currency, an unrecognised format such as `12e3` or `1,23,456`, and any page that states "(in thousands)" or "(in millions)".
- **Years:** dates and years with context (`FY2025`, `for 2025`, `11/2025`) are periods. A lone four-digit figure after a financial label (for example `2050`) is kept as a dollar amount and flagged for confirmation.

## Run it locally

Download `sba-loan-underwriter-<tag>-browser-demo.zip` and, for fixtures,
`sba-loan-underwriter-<tag>-synthetic-pdfs.zip` from a [release](https://github.com/dayan-ai/sba-loan-underwriter/releases).

**Windows 11 (PowerShell):**

```powershell
Expand-Archive .\sba-loan-underwriter-v0.1.0-browser-demo.zip
Set-Location .\sba-loan-underwriter-v0.1.0-browser-demo
node serve.mjs
```

**Linux:**

```bash
unzip sba-loan-underwriter-v0.1.0-browser-demo.zip
cd sba-loan-underwriter-v0.1.0-browser-demo
node serve.mjs
```

Both commands serve `http://localhost:8080/` with Node.js 22 and no install step.
Verify a release download with `Get-FileHash` on Windows or `sha256sum -c SHA256SUMS.txt` on Linux.
From a checkout: `npm run build:demo` in `frontend/web`, then `node scripts/serve-static.mjs out`.

## What it is not

- **Not an AI extraction service.** No model or OCR is called. The parser recognizes explicit labels only and is intentionally conservative.
- **Not a secure public borrower-document service.** The deployment is public and synthetic-only. Never use confidential borrower information.
- **No backend or document upload.** Parsed drafts and reviews stay in memory and disappear when the page reloads or the demo restarts. No API endpoint receives PDF bytes.
- **No credit decision.** The application does not approve, deny, or recommend a loan, and makes no claim that a file meets SBA, regulatory, or lender-policy requirements.
- **No paid APIs, cloud billing activation, credentials or AWS infrastructure.**

## Static hosting

The demo can be hosted as plain static files on a free static-hosting tier. The repository's existing Vercel configuration uses the Hobby plan; Vercel currently limits that plan to personal, non-commercial use. No serverless function or environment variable is required. The site uses only same-origin static assets (including the PDF.js worker) and has a restrictive Content Security Policy with `connect-src 'self'`.

Build from `frontend/web`:

```bash
npm ci
npm run build:demo
```

The command regenerates the pre-existing review-test fixtures, copies the installed PDF.js worker into the static asset directory, and runs `next build` with `NEXT_PUBLIC_DEMO_MODE=1`. The export is written to `frontend/web/out`. Vercel's repository configuration sets the root directory to `frontend/web`, build command to `npm run build:demo`, and output directory to `out`; enable inclusion of files outside that root so the shared review engine and synthetic test fixtures are available during build.

When deploying manually, serve `out/` as static files with the `.mjs` content type supported so PDF.js can load its same-origin worker.

## Security and handling notes

- PDF selection is local to the browser. The parser validates the PDF signature and enforces 15 MB per file, 30 MB total and 80 pages per file.
- It does not interpret document contents as instructions, send data to a service, or use precomputed case results as a fallback.
- Every supported field is marked for human verification. Missing or conflicting values remain null; an absent month count is not inferred and the calculation engine's 12-month default is explicitly flagged.
- A recorded review is a review of a draft only, requires acknowledgements and human attestation to accept, and is not retained beyond the browser session.
