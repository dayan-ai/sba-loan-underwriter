# Supabase setup

One Supabase project holds the pipeline's database, file storage and user
accounts. It is multi-tenant: each bank or lender is an **organization** with its
own users, and Postgres itself (Row Level Security) keeps one organization from
ever reading another's jobs or documents. The model and the reasoning are in the
header of [`schema.sql`](schema.sql).

## 1. Create the project and apply the schema

1. Create a Supabase project — on Supabase Cloud, or self-hosted with Docker
   (see [`deploy/oracle/README.md`](../deploy/oracle/README.md), step 6, which
   also gives the self-hosted equivalents of step 2 below).
2. In the SQL Editor, run `supabase/schema.sql`. It is idempotent: safe to re-run
   at any time, including after pulling an update.

## 2. Configure Auth

In the Supabase dashboard:

- **Turn off "Allow new users to sign up"** (Authentication → Sign In / Providers).
  Accounts are created by an operator (step 4). An account with no organization
  reaches nothing anyway, but there is no reason to accept strangers.
- **Keep the JWT expiry short** (Project Settings → JWT; the default is 1 hour).
  Signing out revokes the session's refresh token immediately, but an access token
  that was already issued stays valid until it expires: JWTs are stateless.
- Set the password requirements and, if you want it, MFA to your policy.

## 3. Keys and environment

From Project Settings → API you need the project URL, the publishable (`anon`) key
and the `service_role` key. **Which component gets which is the point:**

| Component | Gets | Never gets |
|---|---|---|
| Frontend API (`frontend/server/server.mjs` + `frontend/index.mjs`) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `N8N_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET`, `UPLOAD_TICKET_SECRET` (optionally `SUPABASE_PUBLIC_URL`, `ALLOWED_ORIGIN`) | the `service_role` key |
| n8n container | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` | |
| Operator scripts (`provision-tenant`, `probe-tenant-isolation`, ...) | everything, from the repository-root `.env` | |

The frontend acts as the signed-in user with the anon key, so the database decides
what it may do. The `service_role` key bypasses RLS entirely; it belongs to n8n
and to you, not to the internet-facing API server. See `.env.example` for every
setting (the legacy one-value dot-files `.supabase-url`, `.supabase-anon-key`,
`.supabase-service-role-key` are also honoured).

## 4. Create organizations and users

```
node scripts/provision-tenant.mjs --org "Bank A" --email alice@banka.example
```

creates the organization (slug `bank-a`), creates the account and links it. A
password is generated and printed once. Run it again with the same organization
name to add more users to it. Nobody can add themselves to an organization: only
this tool, with the `service_role` key, writes the link.

### 4a. Configure the organization's Google output targets

Each organization writes its loans to its own Drive folder, its own copy of the
master "Loan Pipeline" spreadsheet, and its own copy of the credit-memo template
Doc — never a workflow-wide default, and never another organization's. Before a
new organization can process a job:

1. In Drive, make a folder for this bank, and inside it a copy of the master
   sheet and a copy of the tokenised template Doc (`GOOGLE_DOC_TEMPLATE_ID` /
   the master sheet from the pilot's own setup are the originals to copy from).
2. Share the folder (which covers the copies inside it, or share each file
   individually) as **Editor** with the Google account the n8n "Google Drive" /
   "Google Sheets" / "Google Docs" credentials are connected as. n8n uses one
   shared connection for every organization; per-organization isolation comes
   from each organization only ever naming its own folder/sheet/doc, enforced
   by the "Load Org Config" node in the n8n workflow — not from a separate
   Google connection per bank.
3. Set the three ids (plus an optional tab name override, and an optional daily
   job cap — see 4b) on the organization:

   ```
   node scripts/provision-tenant.mjs --org "Bank A" \
     --drive-folder <Bank A's Drive folder id> \
     --sheet-id <Bank A's copy of the spreadsheet id> \
     --template-doc <Bank A's copy of the template doc id>
   ```

   `--email` may be omitted here — this reconfigures the organization without
   adding a user. Re-run it (any subset of the flags) any time to change these
   later; there is no admin UI for it.

A job for an organization missing any of the three ids is refused before any
AI call runs ("Load Org Config" in the n8n workflow), not silently written into
someone else's Drive resources or a workflow-wide fallback.

### 4b. Set an organization's daily job cap (AI cost / abuse circuit breaker)

Every organization has its own `daily_job_limit` (default 12, applied
automatically — no setup required to get the same protection every
organization already had). n8n's "Check Daily Usage" node counts that
organization's own `loan_jobs` rows created since UTC midnight before any
Anthropic/Groq call runs, and refuses the job (with a real
`error_message`) once the count reaches the limit — this is the actual
enforcement, not just a UI hint, and it holds regardless of which route a job
came in through. Change it with:

```
node scripts/provision-tenant.mjs --org "Bank A" --daily-limit 25
```

The frontend also runs an *advisory* pre-check (`/api/uploads`, before any
file is uploaded) against this same number, purely so a caller sees a clear
message before spending the time uploading a document set that would be
refused anyway — it is not itself a security boundary (nothing stops a
caller from hitting the n8n webhook directly), so raising or lowering the
frontend's view of the limit changes nothing about what n8n will actually do.

## 5. Verify tenant isolation

- **Offline, no project needed.** `npm install --no-save @electric-sql/pglite`,
  then `node scripts/selftest-rls.mjs` runs the policies on a real Postgres engine
  (Supabase's own roles and storage schema are stubbed). `node
  scripts/selftest-uploads.mjs` tests the frontend against a mock.
- **Against your project.** `node scripts/probe-tenant-isolation.mjs` creates two
  throwaway organizations and tries, through the real APIs, everything a hostile
  signed-in user could try to cross between them. It deletes what it created. Run
  it after applying the schema and after any change to the policies, and do not
  put real borrower data on a project until it passes.

## What isolation does and does not cover

Covered, and enforced in the database: job rows, uploaded and generated files, who
may create a job (a job may only name files in its own folder, which stops n8n,
which reads with `service_role`, from being pointed at another organization's
documents), and n8n's daily job cap, which is counted per organization.

**Also covered, in the n8n workflow rather than the database (2026-09-22):**
Google outputs. Each organization has its own Drive folder, master Sheet and
template Doc (`organizations.google_drive_folder_id` / `.master_sheet_id` /
`.template_doc_id`, set via `scripts/provision-tenant.mjs` — see step 4a
above); the "Load Org Config" node resolves them from the job's own `org_id`
before anything is copied or appended, and refuses the job outright if any are
missing, rather than falling back to a shared default. What is still shared is
only the *credential* — n8n uses one Google connection for every organization
— not the destination data; see step 4a for why that is safe as long as each
organization's own folder/sheet/doc is the only thing that connection is
pointed at for that organization. Extraction (Anthropic) and drafting (Groq)
requests are similarly scoped: each n8n execution processes exactly one job,
only ever sees that job's own organization-scoped documents (enforced by
"Load Job"'s folder check), and the "Build Anthropic Request" / "Build
Narrative Request" nodes now assert this explicitly at the point each request
is built, throwing rather than sending if the upstream data is ever tagged
with a different job or organization than the one currently executing.

**Not covered yet — read before hosting several banks on one deployment:**

- **The AI providers** (Anthropic for extraction, Groq for drafting) receive
  each organization's own documents, one job at a time — never another
  organization's (see above) — but check that sending a given bank's documents
  to Anthropic/Groq at all fits that bank's own data-processing terms; this
  pipeline does not vary that decision per organization.
- **No password change or reset in the app yet.** The operator sets the password.
- **Supabase Auth rate limits are per IP address**, and sign-ins reach it from the
  API server's address, so heavy sign-in traffic from one place can throttle others.
- **Sign-out** revokes the refresh token, not an access token already issued (see
  step 2).

## Deploying an update, in this order

1. Run `supabase/schema.sql`.
2. Set the API server's environment (step 3). It must not contain
   `SUPABASE_SERVICE_ROLE_KEY`, or the retired `SHARED_PASSWORD*` / `SESSION_SECRET`.
3. Push the n8n workflow: `node n8n/build-workflow.mjs && node n8n/push-workflow.mjs`.
   It now needs each job to have an `org_id`, writes output PDFs to
   `<org_id>/outputs/`, and (2026-09-22) resolves each job's Drive folder/Sheet/
   Doc from that job's own organization at runtime instead of a build-time
   `GOOGLE_SHEET_MASTER_ID` / `GOOGLE_DOC_TEMPLATE_ID` — those two settings are
   no longer read by `build-workflow.mjs`; every organization needs its own
   values configured per step 4a below before its first job.
4. Redeploy the API server and frontend (`docker compose up -d --build` in
   `deploy/oracle/`).
5. Provision your organizations and users (step 4), configure each one's output
   targets (step 4a), then run the probe (step 5).

Steps 3 and 4 belong together: the new frontend looks for PDFs in the new folder,
and the old workflow writes them to the old one.

## Upgrading a project created before multi-tenancy

Applying the new `schema.sql` over it is safe and changes nothing that exists:

- Old `loan_jobs` rows have no `org_id`. They belong to no organization, so **no
  signed-in user can see them** (`service_role` still can). Old files under
  `frontend-uploads/` and `output-pdfs/` are likewise visible to no user.
- Once no row lacks an `org_id`, the column becomes `NOT NULL` the next time the
  schema is applied.
- To keep old history visible to an organization you must give each row an
  `org_id`, move its files under `<org_id>/inputs/<job_id>/` and `<org_id>/outputs/`,
  and rewrite `input_file_refs` to match; the schema's `CHECK` rejects an
  `org_id` on a row whose files are elsewhere. This is not automated. For a
  pilot's synthetic test data it is usually simpler to leave the old rows hidden.

## Upgrading a project already running multi-tenant (adding per-organization output targets, 2026-09-22)

Before this change every organization implicitly shared the pilot's own
`GOOGLE_SHEET_MASTER_ID` / `GOOGLE_DOC_TEMPLATE_ID` (baked into the workflow at
build time). Applying the new `schema.sql` adds
`google_drive_folder_id` / `master_sheet_id` / `template_doc_id` /
`sheet_tab_name` to `organizations`, all null (or defaulted) on every existing
row. **The pilot organization will fail its next job at "Load Org Config"**
(refused before any AI call, not silently misrouted) until it is backfilled:

```
node scripts/provision-tenant.mjs --org "<the pilot organization's exact name>" \
  --drive-folder <the pilot's existing Drive folder id> \
  --sheet-id <the value GOOGLE_SHEET_MASTER_ID held> \
  --template-doc <the value GOOGLE_DOC_TEMPLATE_ID held>
```

This points the pilot organization at the exact same Drive resources it was
already using — a relabeling, not a data move — so its existing master sheet
and Drive folder keep working unchanged. Any organization provisioned *after*
this point needs its own, separate copies (step 4a): do not point a second
organization at the pilot's resources, or its loans become visible in the
pilot's own sheet/folder.
