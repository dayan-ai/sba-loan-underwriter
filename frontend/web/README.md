# Web UI

Next.js (static export) front end for the SBA Loan Underwriter: sign-in, document upload, job status,
the draft result and the **human review panel** (`src/components/ReviewPanel.tsx`).

Requires Node.js 22.12 or later. It talks only to the API (`/api/*`, same origin); in development `next dev` proxies `/api/*` to the API
server on port 8787 (see `next.config.ts`).

```bash
npm ci
npm run dev          # http://localhost:3000 — start the backend first: node ../../scripts/dev-demo.mjs
npm run typecheck
npm run lint
npm test             # unit tests (vitest): export neutralisation, formatting, polling policy, review helpers, demo adapter
npm run build        # static export in out/, served by nginx in production (Dockerfile, nginx.conf)
npm run build:demo   # static public demo in out/: browser-local PDF processing, synthetic documents only (../../docs/DEMO.md)
```

See the repository [README](../../README.md) for the full local demo and [docs/DEMO.md](../../docs/DEMO.md) for the public static workflow, PDF parsing limits and synthetic-only safeguards.
