# Security

## Reporting a vulnerability

Please use GitHub's **private vulnerability reporting** for this repository (Security → Report a
vulnerability). Do not open a public issue for a security problem, and do not include real borrower
data in any report. This is a prototype maintained by one person; there is no response-time guarantee.

## Security design

| Concern | Control | Tested by |
|---|---|---|
| Tenant isolation | Postgres Row Level Security on every table, plus a restrictive tenant-guard policy ANDed with every permissive one; column-level grants | `scripts/selftest-rls.mjs` (real Postgres via PGlite, new and legacy Supabase defaults); `scripts/probe-tenant-isolation.mjs` against a real project |
| API privilege | The API server holds no `service_role` key; it calls the database with the user's own JWT | design; `selftest-uploads.mjs` |
| Sessions | Tokens kept in `HttpOnly; Secure; SameSite=Strict` cookies; page scripts never see them | `selftest-uploads.mjs`, `selftest-server.mjs` |
| CSRF | State-changing requests must carry a matching `Origin` (or `ALLOWED_ORIGIN`) | `selftest-uploads.mjs` |
| Uploads | Presigned, single-use Storage URLs per file; HMAC-signed upload ticket bound to user, organization and file sizes; size re-checked after upload and the job refused if Storage reports no size; the API reads each file's first bytes and refuses anything without a `%PDF-` header; files cannot be overwritten; PDF-only bucket with a 22 MiB per-file cap (= the per-job cap) | `selftest-uploads.mjs`, `selftest-rls.mjs` |
| Confused deputy (n8n uses the service role) | A CHECK constraint forces every job's input files into that job's own folder | `selftest-rls.mjs` |
| Non-PDF content | The pipeline refuses documents without a `%PDF` header before any model call | `selftest.mjs` |
| Review integrity | Reviewer identity and timestamp come from database defaults; reviews are append-only; outcomes limited by a CHECK constraint | `selftest-rls.mjs`, `selftest-uploads.mjs` |
| Cost / abuse | Per-organization daily job limit, enforced in the workflow before any AI call; advisory pre-check in the API | `selftest-uploads.mjs` (API pre-check); workflow side not covered by tests |
| Prompt injection | Data-not-instructions guards before and after untrusted documents (both extraction paths); no model output is executed; arithmetic in code; model narrative normalised to plain text and screened | `selftest.mjs`, `eval/` (cases A1–A5, mocked model behaviour) |
| Spreadsheet formula injection | The master-Sheet append uses `valueInputOption=RAW`, so borrower-derived text is stored as text, never evaluated | `build-workflow.mjs --check`, `selftest.mjs` |
| Pipeline re-runs | The workflow claims a job atomically (`uploaded → extracting`) before any AI call; replays do nothing | `build-workflow.mjs --check` (asserted on the generated JSON, not run live) |
| Error disclosure and logging | Clients get generic errors with a request id; details only in server logs; structured logs never contain bodies, notes, file names, emails, cookies or tokens, and user/org ids appear only as HMAC pseudonyms | `selftest-uploads.mjs`, `selftest-server.mjs` |
| Secrets | Read only from the environment or a gitignored `.env` (no key files next to the code); placeholder values (`REPLACE_ME`, …) and an `UPLOAD_TICKET_SECRET` under 32 characters are refused at start-up; values are never printed; deny-by-default `.gitignore`; gitleaks in CI (new commits on push/PR, full history weekly and on demand) | `selftest-server.mjs`, CI |
| Supply chain | GitHub Actions pinned to full commit SHAs; lockfiles with `npm ci`; `npm audit --audit-level=high` for all three packages in CI; Python dependency pinned in `synthetic/requirements.txt` | CI |

## Before handling real data

1. Rotate every credential you used while experimenting, and keep production secrets in a secret manager.
2. Turn off public sign-ups in Supabase Auth; create users with `scripts/provision-tenant.mjs`.
3. Run `node scripts/probe-tenant-isolation.mjs` against your real project.
4. Set a short JWT expiry; serve only over HTTPS (the cookies are `Secure`).
5. Put AI-provider data agreements in place (see [`docs/RESPONSIBLE_USE.md`](docs/RESPONSIBLE_USE.md)).
6. Review `supabase/SETUP.md` → "What isolation does and does not cover".

## Known gaps

- No in-app password reset; brute-force protection relies on Supabase Auth's rate limiting.
- The Docker images and production compose stack were not executed during this release.
- Dependency updates are manual; CI fails on high-severity `npm audit` advisories, but there is no
  Dependabot/Renovate. The root dev tooling currently has moderate advisories (c8's glob/minimatch), dev-only.
- The n8n editor holds the service-role key; restrict it to an IP allowlist or a VPN (see
  `deploy/oracle/README.md`).
- The fair-lending and decision-language screens are heuristics, not security or compliance controls.
