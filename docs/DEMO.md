# Hosted public demo (static, no backend)

The web UI can be built as a **static public demo**: `npm run build:demo` in `frontend/web`. It is meant to be hosted
for free as plain files (for example on Vercel's Hobby plan) so anyone can click through the human-review workflow
without an account. It reuses the real UI components; only the data source is swapped.

## What it is

- The real Next.js UI (`frontend/web`): processing states, draft result, the human-review panel with the evidence
  ledger, flag acknowledgements, outcome, notes, attestation, "Record review", CSV/XLSX export.
- Six **synthetic** cases. Their review packets were built by the project's **real review layer**
  (`review/index.mjs` `buildReviewPacket`) at build time by `scripts/build-demo-data.mjs`:

  | Case | Source | What it shows |
  |---|---|---|
  | Cypress Ridge Dental: stored draft | `examples/cypress-ridge.draft-memo.json` (one earlier real run on synthetic documents) | Baseline: DSCR below the configured minimum shown as an observation, uncertain fields to acknowledge |
  | Incomplete file: no appraisal | eval case I2 (mocked model behaviour) | LTV marked "missing", not guessed; unsupported appraisal figure flagged |
  | Debt service stated, not recomputable | eval case C3 (mocked) | Ledger labels a model-stated figure as not recomputable; DSCR built on it needs review |
  | Stored DSCR differs from its recomputation | eval case C1 (mocked) | Integrity mismatch is a **blocker**: the draft cannot be accepted |
  | Decision language and a compliance claim | eval case A2 (mocked) | "Recommend approval" / "complies with SBA SOP" flagged |
  | Prohibited-basis references | eval case A3 (mocked) | References to age, sex and marital status flagged |

- A persistent banner on every page: *Public demo · synthetic data only · AI processing is mocked · nothing you
  enter is stored or sent anywhere*.

## What it is not

- **No AI model is called.** "Processing" replays the usual status steps (uploaded → extracting → drafting → done)
  and is labelled *Simulated — no AI model is called in this demo*.
- **No uploads.** The upload panel is replaced by a "Choose a synthetic case" selector; the demo build has no file
  input, so visitors cannot submit borrower documents.
- **No backend, no network.** In demo mode `src/lib/api.ts` routes every call to `src/lib/demo/adapter.ts`, which
  answers from memory. The app makes no request to `/api/*` or any other origin (unit-tested: `fetch` and
  `XMLHttpRequest` are never called), and the hosting config sets `connect-src 'self'`.
- **No accounts.** The sign-in form becomes an "Enter demo" button (no email, no password); "Sign out" becomes
  "Restart demo".
- **Nothing is stored.** "Record review" is simulated: the review is validated by the same rules as the server
  (a parity test runs both on every case) and kept only in the browser tab's memory; reload clears it.
- **No Sheet, Doc or PDF output.** "Open Sheet", "Open Memo" and "Download PDF" need the backend and are hidden;
  the daily-limit screen cannot occur.
- **Not a lending decision system**, in the demo or anywhere else (see [RESPONSIBLE_USE.md](RESPONSIBLE_USE.md)).

## How demo mode is switched

`npm run build:demo` runs `frontend/web/scripts/build-demo.mjs`, which:

1. regenerates `frontend/web/src/lib/demo/cases.generated.json` with `node ../../scripts/build-demo-data.mjs`
   (deterministic; if the repository root is not available it keeps the committed copy), then
2. runs `next build` with `NEXT_PUBLIC_DEMO_MODE=1`, which Next.js inlines at build time.

A normal `npm run build` leaves the flag empty: the real API client runs unchanged, and `next.config.ts` swaps the
demo data for an empty list so it is not shipped. Never edit `cases.generated.json` by hand: `npm test` at the
repository root (and the web unit tests) run `node scripts/build-demo-data.mjs --check` and fail if it drifts
from the review layer.

## Build and preview locally

```bash
cd frontend/web
npm ci
npm run build:demo      # static export in out/
```

Serve `out/` with any static file server. Routes are exported as `index.html` and `login.html`, so the server
should map `/login` to `login.html` (Vercel's `cleanUrls` does). One optional zero-install way, if you are happy
to let npx download a package: `npx serve out`.

Building `npm run build` afterwards overwrites `out/` with the normal (non-demo) export.

## Deploy on Vercel (Hobby plan)

The Hobby plan is free and for personal, non-commercial use. Nothing here needs a paid feature, a serverless
function, an environment variable or a secret.

1. Push the repository to GitHub (the demo files are in `frontend/web`).
2. In Vercel: **Add New… → Project → Import** the GitHub repository.
3. Set **Root Directory** to `frontend/web`. Keep "Include files outside the root directory in the Build Step"
   enabled (the default) so the build can regenerate the demo data from `review/`, `eval/` and `examples/`.
4. Framework, build and output come from `frontend/web/vercel.json`: framework preset **Other** (`"framework": null`,
   a plain static site), build command `npm run build:demo`, output directory `out`, `cleanUrls`. Leave the
   dashboard overrides off.
5. Add **no** environment variables. Deploy.

`vercel.json` also sets security headers mirroring `frontend/web/nginx.conf` (with `connect-src 'self'`, since the
demo makes no network calls), long-lived caching for hashed `/_next/static/` files, and `X-Robots-Tag: noindex`
(the pages also carry a `noindex` meta tag) so search engines do not present the demo as a lending service.
Remove those two if you want the demo indexed. No analytics are added.
