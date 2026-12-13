-- SBA pipeline — Supabase schema (multi-tenant)
-- Run this against a fresh Supabase project (SQL Editor, or via the CLI).
-- It is also safe to re-run on an existing project: every statement is
-- idempotent. See SETUP.md ("Upgrading an existing project") for the one-time
-- steps that cannot be automated (moving to multi-tenant, output-URL backfill).
--
-- Tenancy model
--   organizations   one row per bank / lender using this deployment.
--   profiles        one row per person: links a Supabase Auth user
--                   (auth.users) to exactly one organization. auth.users is
--                   managed by Supabase and is not altered here.
--   loan_jobs       every job belongs to one organization (org_id) and records
--                   who created it (created_by).
--   Storage         every object lives under <org_id>/... in the private
--                   'loan-documents' bucket:
--                     <org_id>/inputs/<job_id>/<name>.pdf   uploaded by users
--                     <org_id>/outputs/<job_id>.pdf         written by n8n
--
-- The rule: a signed-in user can reach ONLY rows and files of their own
-- organization, and can do only what the pipeline needs. Enforcement is here,
-- in Postgres (Row Level Security + explicit grants), not in the frontend
-- Lambda. Assume every user can call the Supabase APIs directly with their own
-- token: whatever is granted to `authenticated` below is available to them
-- with or without our frontend.
--
--   - The frontend Lambda holds NO service_role key. It calls Supabase as the
--     signed-in user (their JWT), so RLS applies to everything it does.
--   - n8n uses service_role, which bypasses RLS. That makes n8n a trusted
--     component that reads whatever a job points at, so the database must not
--     let a user point a job at another organization's files: see the CHECK
--     constraint on loan_jobs.input_file_refs. RLS alone would not stop that.
--   - Membership is looked up in `profiles` on every request rather than read
--     from JWT claims, so removing a user takes effect immediately (a JWT stays
--     valid until it expires).
--   - A user with no profile row reaches nothing. Turn off "Allow new users to
--     sign up" in Auth settings anyway: accounts are created by an operator
--     (scripts/provision-tenant.mjs), never by visitors.
--   - RESTRICTIVE policies on loan_jobs and on the bucket are a backstop: they
--     are ANDed with every other policy, so a permissive policy added later by
--     mistake cannot open a cross-tenant hole.
--   - Tables are not reachable through the Data API without explicit grants,
--     and `service_role` needs them too; they are spelled out below instead of
--     relying on a project's default privileges.

create extension if not exists pgcrypto; -- for gen_random_uuid()

-- Helper functions live in a schema the API does not expose, so they cannot be
-- called through PostgREST.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  created_at timestamptz not null default now()
);

-- Per-organization Google output targets, added after the initial multi-tenant
-- release (each bank's own Drive folder, master Sheet, and memo template Doc --
-- previously one shared set for every organization, baked into the n8n
-- workflow at build time). Nullable: a newly-created
-- organization has none of these set until an operator provisions them
-- (scripts/provision-tenant.mjs) once that bank's own copies of the template
-- Doc and master Sheet exist in Drive. n8n's "Load Org Config" node refuses to
-- process a job for an organization missing any of the three, rather than
-- falling back to a default or another organization's target.
alter table organizations add column if not exists google_drive_folder_id text;
alter table organizations add column if not exists master_sheet_id text;
alter table organizations add column if not exists template_doc_id text;
-- Defaulted, not required: most organizations keep the same tab name as the
-- pilot's own master sheet ("Loan Pipeline"); only a per-org override needs
-- setting explicitly.
alter table organizations add column if not exists sheet_tab_name text not null default 'Loan Pipeline';

-- AI-cost / abuse circuit breaker (2026-09-22), per organization. Unlike the
-- Drive/Sheet/Doc columns above, a missing value has an obviously safe
-- fallback (the same limit every organization already ran under), so this is
-- NOT NULL with a default rather than nullable-and-refuse: every
-- already-provisioned organization gets this cap automatically, with no
-- backfill required. n8n's "Check Daily Usage" node still carries its own
-- fallback constant for defense in depth if this is ever somehow null anyway.
alter table organizations add column if not exists daily_job_limit integer not null default 12
  check (daily_job_limit > 0);

create table if not exists profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  org_id uuid not null references organizations (id) on delete restrict,
  created_at timestamptz not null default now()
);
create index if not exists profiles_org_id_idx on profiles (org_id);

create table if not exists loan_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete restrict,
  created_by uuid references auth.users (id) on delete set null,
  status text not null default 'uploaded'
    check (status in ('uploaded', 'extracting', 'drafting', 'done', 'error')),
  input_file_refs jsonb not null default '[]'::jsonb,
  extracted_json jsonb,
  draft_memo_json jsonb,
  output_sheet_url text,
  output_doc_url text,
  output_doc_pdf_url text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Upgrades: `create table if not exists` above is a no-op on a table that
-- already exists, so columns added since the first release are added
-- explicitly. All no-ops on a fresh project.
alter table loan_jobs add column if not exists output_doc_url text;
alter table loan_jobs add column if not exists output_doc_pdf_url text;
alter table loan_jobs add column if not exists org_id uuid references organizations (id) on delete restrict;
alter table loan_jobs add column if not exists created_by uuid references auth.users (id) on delete set null;
-- Stable, machine-readable companion to error_message (2026-09-22). Null for
-- an unclassified pipeline failure (error_message alone still describes it);
-- set to a fixed token like 'daily_limit_reached' for the small set of errors
-- the frontend needs to react to differently, so it never has to pattern-match
-- error_message's own human-readable wording (which is free to change without
-- silently breaking that UI logic, unlike before this column existed).
alter table loan_jobs add column if not exists error_code text;

-- Rows written before multi-tenancy have no org_id. They belong to nobody, so
-- no signed-in user can see them (service_role still can). Once every row has
-- an org_id, the column becomes NOT NULL by itself the next time this runs.
do $$
begin
  if not exists (select 1 from loan_jobs where org_id is null) then
    alter table loan_jobs alter column org_id set not null;
  end if;
end $$;

create index if not exists loan_jobs_status_idx on loan_jobs (status);
create index if not exists loan_jobs_created_at_idx on loan_jobs (created_at desc);
create index if not exists loan_jobs_org_created_idx on loan_jobs (org_id, created_at desc);

create or replace function set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists loan_jobs_set_updated_at on loan_jobs;
create trigger loan_jobs_set_updated_at
  before update on loan_jobs
  for each row
  execute function set_updated_at();

-- Human review of an AI-assisted DRAFT -- never a credit decision.
-- Append-only: every review a person records is kept (no update/delete
-- policy for users), so the table is the audit trail of who reviewed which
-- version of a draft, when, and what they acknowledged. The latest row per
-- job is its current review state. Outcomes describe the draft only; the
-- credit decision itself happens outside this system.
-- reviewed_by and created_at are not granted to users: the database fills
-- them (auth.uid(), now()), so a client cannot forge either.
create table if not exists loan_job_reviews (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references loan_jobs (id) on delete cascade,
  org_id uuid not null references organizations (id) on delete restrict,
  reviewed_by uuid default auth.uid() references auth.users (id) on delete set null,
  outcome text not null
    check (outcome in ('draft_accepted', 'changes_requested', 'draft_rejected')),
  notes text check (notes is null or char_length(notes) <= 4000),
  acknowledged_flags jsonb not null default '[]'::jsonb
    check (jsonb_typeof(acknowledged_flags) = 'array' and jsonb_array_length(acknowledged_flags) <= 500),
  -- 64 hex = SHA-256 of the canonical draft (current); 8 hex = the earlier
  -- FNV-1a fingerprint, kept valid so reviews recorded before the change load.
  packet_fingerprint text not null check (packet_fingerprint ~ '^([0-9a-f]{8}|[0-9a-f]{64})$'),
  created_at timestamptz not null default now()
);

-- Upgrade path for projects created with the 8-hex-only check. Re-runnable:
-- drops and re-creates the same named constraint, which every existing row
-- (8 hex) satisfies.
alter table loan_job_reviews drop constraint if exists loan_job_reviews_packet_fingerprint_check;
alter table loan_job_reviews add constraint loan_job_reviews_packet_fingerprint_check
  check (packet_fingerprint ~ '^([0-9a-f]{8}|[0-9a-f]{64})$');

create index if not exists loan_job_reviews_job_created_idx on loan_job_reviews (job_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helper functions (private schema)
-- ---------------------------------------------------------------------------

-- The caller's organization. SECURITY INVOKER on purpose: it reads `profiles`
-- through that table's own RLS (a user sees only their own row), so it grants
-- nothing extra. NULL when there is no signed-in user or no profile, which
-- makes every policy below fail closed.
create or replace function private.current_org_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select p.org_id from public.profiles p where p.id = (select auth.uid())
$$;

-- A job's input files must all sit in that job's own folder of its own
-- organization: <org_id>/inputs/<job_id>/<name>.pdf, nothing else. This is what
-- keeps a job from naming another tenant's files (n8n reads them with
-- service_role, which bypasses RLS) or escaping the folder with "..": the name
-- may not contain a slash, and the fixed prefix cannot be varied. Also caps the
-- file count. NULL (= constraint passes) while org_id is NULL, i.e. for the
-- pre-multi-tenant rows.
create or replace function private.input_refs_ok(refs jsonb, org uuid, job uuid)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when org is null then null
    when jsonb_typeof(refs) <> 'array' then false
    when jsonb_array_length(refs) not between 1 and 40 then false
    else not exists (
      select 1
      from jsonb_array_elements(refs) as r(v)
      where jsonb_typeof(r.v) <> 'string'
         or (r.v #>> '{}') !~ ('^' || org::text || '/inputs/' || job::text || '/[A-Za-z0-9._ ()-]+[.][pP][dD][fF]$')
    )
  end
$$;

alter table loan_jobs drop constraint if exists loan_jobs_input_refs_in_own_folder;
alter table loan_jobs add constraint loan_jobs_input_refs_in_own_folder
  check (private.input_refs_ok(input_file_refs, org_id, id));

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
-- anon (not signed in) gets nothing. A signed-in user gets the least the
-- pipeline needs:
--   organizations             read (RLS narrows this to their own), and only
--                             id/name/slug/created_at/daily_job_limit -- the
--                             frontend has no legitimate use for the
--                             Drive/Sheet/Doc output targets, so those are not
--                             granted at all, not just hidden by convention
--                             (n8n reads them with service_role instead).
--                             daily_job_limit IS granted: the frontend uses it
--                             for an advisory pre-check (reject an upload
--                             before it starts, rather than after) -- n8n's
--                             own per-organization count against this same
--                             column, done with service_role right before any
--                             AI call, remains the actual enforcement.
--   profiles                  read (RLS narrows this to their own)
--   loan_jobs                 read; create a job (only these columns: they can
--                             never write results, URLs or extracted data);
--                             mark their own not-yet-started job as failed
--                             (only these columns, see the policy below)
-- Results are written by n8n with service_role.

revoke all on organizations, profiles, loan_jobs from anon, authenticated;

grant select (id, name, slug, created_at, daily_job_limit) on organizations to authenticated;
grant select on profiles to authenticated;
grant select on loan_jobs to authenticated;
grant insert (id, org_id, created_by, status, input_file_refs) on loan_jobs to authenticated;
grant update (status, error_message) on loan_jobs to authenticated;

-- loan_job_reviews: read the bank's reviews; record a new review (only these
-- columns -- reviewed_by and created_at come from defaults). Never update or
-- delete: the review history is an audit trail.
revoke all on loan_job_reviews from anon, authenticated;
grant select on loan_job_reviews to authenticated;
grant insert (job_id, org_id, outcome, notes, acknowledged_flags, packet_fingerprint) on loan_job_reviews to authenticated;

grant select, insert, update, delete on organizations, profiles, loan_jobs to service_role;
grant select, insert, update, delete on loan_job_reviews to service_role;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table organizations enable row level security;
alter table profiles enable row level security;
alter table loan_jobs enable row level security;

-- organizations / profiles: read-only for users, and only their own. There is
-- deliberately no insert/update/delete policy: membership is managed by the
-- operator with service_role, never by the user (a writable profiles.org_id
-- would let anyone move themselves into another organization).
drop policy if exists organizations_select_own on organizations;
create policy organizations_select_own on organizations
  for select to authenticated
  using (id = (select private.current_org_id()));

drop policy if exists profiles_select_own on profiles;
create policy profiles_select_own on profiles
  for select to authenticated
  using (id = (select auth.uid()));

-- loan_jobs
drop policy if exists loan_jobs_select_own_org on loan_jobs;
create policy loan_jobs_select_own_org on loan_jobs
  for select to authenticated
  using (org_id = (select private.current_org_id()));

drop policy if exists loan_jobs_insert_own_org on loan_jobs;
create policy loan_jobs_insert_own_org on loan_jobs
  for insert to authenticated
  with check (
    org_id = (select private.current_org_id())
    and created_by = (select auth.uid())
    and status = 'uploaded'
  );

-- The only update a user may make: fail their own job while it is still
-- 'uploaded' (the frontend does this when it cannot start the pipeline, so the
-- row does not sit there looking about to run). Column grants above limit it to
-- status/error_message; this pins the transition to uploaded -> error.
drop policy if exists loan_jobs_fail_own_unstarted on loan_jobs;
create policy loan_jobs_fail_own_unstarted on loan_jobs
  for update to authenticated
  using (
    org_id = (select private.current_org_id())
    and created_by = (select auth.uid())
    and status = 'uploaded'
  )
  with check (
    org_id = (select private.current_org_id())
    and status = 'error'
  );

-- Backstop: ANDed with every permissive policy, present or future.
drop policy if exists loan_jobs_tenant_guard on loan_jobs;
create policy loan_jobs_tenant_guard on loan_jobs
  as restrictive
  for all to authenticated
  using (org_id = (select private.current_org_id()))
  with check (org_id = (select private.current_org_id()));

-- loan_job_reviews
alter table loan_job_reviews enable row level security;

drop policy if exists loan_job_reviews_select_own_org on loan_job_reviews;
create policy loan_job_reviews_select_own_org on loan_job_reviews
  for select to authenticated
  using (org_id = (select private.current_org_id()));

-- A review can be recorded only by the signed-in user themself, in their own
-- bank, for a job of that same bank whose draft is finished.
drop policy if exists loan_job_reviews_insert_done_own_org on loan_job_reviews;
create policy loan_job_reviews_insert_done_own_org on loan_job_reviews
  for insert to authenticated
  with check (
    org_id = (select private.current_org_id())
    and reviewed_by = (select auth.uid())
    and exists (
      select 1 from loan_jobs j
      where j.id = job_id and j.org_id = loan_job_reviews.org_id and j.status = 'done'
    )
  );

drop policy if exists loan_job_reviews_tenant_guard on loan_job_reviews;
create policy loan_job_reviews_tenant_guard on loan_job_reviews
  as restrictive
  for all to authenticated
  using (org_id = (select private.current_org_id()))
  with check (org_id = (select private.current_org_id()));

-- ---------------------------------------------------------------------------
-- Storage: private bucket, one folder per organization
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('loan-documents', 'loan-documents', false)
on conflict (id) do nothing;
-- A public bucket serves its files without any policy at all. Keep it private
-- even if someone flipped it.
update storage.buckets set public = false where id = 'loan-documents' and public;
-- Defense in depth: Storage itself accepts only the PDF content type, up to the
-- API's per-file cap (frontend/index.mjs MAX_FILE_BYTES = the 22 MiB per-job
-- cap). The API checks names and sizes before issuing upload URLs and the
-- %PDF- header before creating a job; the pipeline checks it again before
-- any model call.
update storage.buckets
set allowed_mime_types = array['application/pdf'], file_size_limit = 23068672
where id = 'loan-documents'
  and (allowed_mime_types is distinct from array['application/pdf'] or file_size_limit is distinct from 23068672);

-- Read: anything in your own organization's folder (inputs and outputs).
drop policy if exists loan_documents_select_own_org on storage.objects;
create policy loan_documents_select_own_org on storage.objects
  for select to authenticated
  using (
    bucket_id = 'loan-documents'
    and (storage.foldername(name))[1] = (select private.current_org_id()::text)
  );

-- Upload: only into your own organization's inputs/ folder. Users can never
-- write outputs/ (n8n does, with service_role), and there is no update or
-- delete policy at all: uploaded documents cannot be overwritten or removed,
-- so what a job was run on stays what was uploaded. (Overwriting via `upsert`
-- would need update + select policies; the frontend does not use it.)
drop policy if exists loan_documents_insert_own_org_inputs on storage.objects;
create policy loan_documents_insert_own_org_inputs on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'loan-documents'
    and (storage.foldername(name))[1] = (select private.current_org_id()::text)
    and (storage.foldername(name))[2] = 'inputs'
  );

-- Backstop for the bucket, same idea as loan_jobs_tenant_guard.
drop policy if exists loan_documents_tenant_guard on storage.objects;
create policy loan_documents_tenant_guard on storage.objects
  as restrictive
  for all to authenticated
  using (
    bucket_id <> 'loan-documents'
    or (storage.foldername(name))[1] = (select private.current_org_id()::text)
  )
  with check (
    bucket_id <> 'loan-documents'
    or (storage.foldername(name))[1] = (select private.current_org_id()::text)
  );
