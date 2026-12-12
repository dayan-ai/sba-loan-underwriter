/*
 * Tenant-isolation test for supabase/schema.sql, run on a REAL Postgres engine
 * (PGlite: Postgres compiled to WASM), so Row Level Security, grants, column
 * privileges, CHECK constraints and restrictive policies are the genuine
 * article. No network, no Supabase project, no credentials.
 *
 *     npm install --no-save @electric-sql/pglite      (once; not a project dependency)
 *     node scripts/selftest-rls.mjs
 *
 * Supabase-specific pieces are STUBBED (roles anon / authenticated /
 * service_role, auth.uid(), storage.objects, storage.foldername()), copied from
 * how Supabase defines them. So this proves the policy LOGIC. It cannot prove
 * that a real project's Storage API and PostgREST behave as assumed: run
 * scripts/probe-tenant-isolation.mjs against a real project for that.
 *
 * The whole suite runs twice: once as a NEW Supabase project (no automatic
 * table grants) and once as an OLDER one (ALL granted to anon/authenticated on
 * every new table), because the schema must not depend on either.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

let PGlite;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  console.error('This test needs @electric-sql/pglite (real Postgres compiled to WASM):\n\n    npm install --no-save @electric-sql/pglite\n');
  process.exit(2);
}

// gen_random_uuid() is built into Postgres since v13; PGlite ships no pgcrypto.
const SCHEMA = fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8')
  .replace(/create extension if not exists pgcrypto;[^\n]*\n/, '');

const SUPABASE_STUBS = `
  create role anon nologin noinherit;
  create role authenticated nologin noinherit;
  create role service_role nologin noinherit bypassrls;

  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text);
  create function auth.uid() returns uuid language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
  $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on all functions in schema auth to anon, authenticated, service_role;

  create schema storage;
  create table storage.buckets (
    id text primary key, name text not null unique, owner uuid,
    created_at timestamptz default now(), updated_at timestamptz default now(),
    public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (
    id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id),
    name text, owner uuid, created_at timestamptz default now(), updated_at timestamptz default now(),
    last_accessed_at timestamptz default now(), metadata jsonb, version text, owner_id text, user_metadata jsonb);
  create unique index bucketid_objname on storage.objects (bucket_id, name);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language plpgsql as $$
  declare _parts text[];
  begin
    select string_to_array(name, '/') into _parts;
    return _parts[1:array_length(_parts, 1) - 1];
  end $$;
  grant usage on schema storage to anon, authenticated, service_role;
  grant all on storage.buckets, storage.objects to anon, authenticated, service_role;
`;

// ---- fixtures -----------------------------------------------------------------
const ORG_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const ORG_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const ALICE = '11111111-0000-4000-8000-000000000001';   // Bank A
const ALICE2 = '11111111-0000-4000-8000-000000000002';  // Bank A, a colleague
const BOB = '22222222-0000-4000-8000-000000000001';     // Bank B
const CAROL = '33333333-0000-4000-8000-000000000001';   // signed up, but never provisioned: no profile
const JOB_A1 = 'a1a1a1a1-0000-4000-8000-000000000001';  // done
const JOB_A2 = 'a2a2a2a2-0000-4000-8000-000000000002';  // uploaded (not started)
const JOB_A3 = 'a3a3a3a3-0000-4000-8000-000000000003';  // extracting
const JOB_B1 = 'b1b1b1b1-0000-4000-8000-000000000001';  // done
const refsFor = (org, job, ...names) => JSON.stringify(names.map((n) => `${org}/inputs/${job}/${n}`));

async function freshDb({ legacyDefaults }) {
  const db = new PGlite();
  await db.exec(SUPABASE_STUBS);
  if (legacyDefaults) await db.exec('alter default privileges in schema public grant all on tables to anon, authenticated, service_role;');
  await db.exec(SCHEMA);
  await db.exec(`
    insert into auth.users (id, email) values
      ('${ALICE}', 'alice@a.test'), ('${ALICE2}', 'alice2@a.test'), ('${BOB}', 'bob@b.test'), ('${CAROL}', 'carol@nowhere.test');
    insert into organizations (id, name, slug) values ('${ORG_A}', 'Bank A', 'bank-a'), ('${ORG_B}', 'Bank B', 'bank-b');
    insert into profiles (id, org_id) values ('${ALICE}', '${ORG_A}'), ('${ALICE2}', '${ORG_A}'), ('${BOB}', '${ORG_B}');
    insert into loan_jobs (id, org_id, created_by, status, input_file_refs, draft_memo_json) values
      ('${JOB_A1}', '${ORG_A}', '${ALICE}', 'done', '${refsFor(ORG_A, JOB_A1, 'a1.pdf')}', '{"secret":"bank A memo"}'),
      ('${JOB_A2}', '${ORG_A}', '${ALICE}', 'uploaded', '${refsFor(ORG_A, JOB_A2, 'a2.pdf')}', null),
      ('${JOB_A3}', '${ORG_A}', '${ALICE}', 'extracting', '${refsFor(ORG_A, JOB_A3, 'a3.pdf')}', null),
      ('${JOB_B1}', '${ORG_B}', '${BOB}', 'done', '${refsFor(ORG_B, JOB_B1, 'b1.pdf')}', '{"secret":"bank B memo"}');
    insert into storage.buckets (id, name, public) values ('other', 'other', false);
    insert into storage.objects (bucket_id, name) values
      ('loan-documents', '${ORG_A}/inputs/${JOB_A1}/a1.pdf'),
      ('loan-documents', '${ORG_A}/outputs/${JOB_A1}.pdf'),
      ('loan-documents', '${ORG_B}/inputs/${JOB_B1}/b1.pdf'),
      ('loan-documents', '${ORG_B}/outputs/${JOB_B1}.pdf'),
      ('loan-documents', 'frontend-uploads/old-job/legacy.pdf'),
      ('loan-documents', 'output-pdfs/old-job.pdf'),
      ('other', 'shared/thing.pdf');
  `);
  return db;
}

// One transaction per call, running as `role` with `sub` as the JWT subject, the way PostgREST and the Storage API do.
function actor(db, role, sub) {
  const claims = JSON.stringify(sub ? { sub, role } : { role });
  const tx = (fn) => db.transaction(async (t) => {
    await t.query("select set_config('request.jwt.claims', $1, true)", [claims]);
    await t.exec('set local role ' + role);
    return fn(t);
  });
  return {
    rows: (sql, p) => tx(async (t) => (await t.query(sql, p)).rows),
    count: (sql, p) => tx(async (t) => Number((await t.query(`select count(*)::int as n from (${sql}) q`, p)).rows[0].n)),
    affected: (sql, p) => tx(async (t) => (await t.query(sql, p)).affectedRows ?? 0),
    run: (sql, p) => tx((t) => t.query(sql, p)),
  };
}

async function error(p, what) {
  try { await p; } catch (e) { return e; }
  assert.fail('expected an error: ' + what);
}
const isPrivilegeError = (e) => e.code === '42501' && /permission denied/i.test(e.message);
const isRlsError = (e) => e.code === '42501' && /row-level security/i.test(e.message);
const isCheckError = (e) => e.code === '23514';

// ---- the suite ----------------------------------------------------------------
async function suite(title, opts) {
  console.log('\n' + title);
  const db = await freshDb(opts);
  const alice = actor(db, 'authenticated', ALICE);
  const alice2 = actor(db, 'authenticated', ALICE2);
  const bob = actor(db, 'authenticated', BOB);
  const carol = actor(db, 'authenticated', CAROL);
  const anon = actor(db, 'anon');
  const svc = actor(db, 'service_role');
  const results = { failed: 0 };
  let n = 0;
  const t = async (name, fn) => {
    n++;
    try { await fn(); console.log('  ok  ', name); } catch (e) { results.failed++; console.log('  FAIL', name, '\n       ', String(e.message).split('\n')[0]); }
  };

  // ---------------------------------------------------------------- reading
  await t('a user sees their own organization and nothing else', async () => {
    assert.deepEqual((await alice.rows('select name from organizations')).map((r) => r.name), ['Bank A']);
    assert.deepEqual((await bob.rows('select name from organizations')).map((r) => r.name), ['Bank B']);
    assert.equal(await alice.count(`select 1 from organizations where id = '${ORG_B}'`), 0);
  });

  await t("a user cannot read an organization's Google output targets (n8n's job, not the frontend's)", async () => {
    // These columns exist only for "Load Org Config" (n8n, service_role) to
    // resolve per job -- the frontend has no legitimate use for them, so they
    // are not just unused by the app, they are not GRANTed to `authenticated`
    // at all. A column-level grant, not RLS, is what should stop this: even a
    // query naming only Alice's own (org_id-matching) row must still fail.
    for (const col of ['google_drive_folder_id', 'master_sheet_id', 'template_doc_id', 'sheet_tab_name']) {
      assert.ok(isPrivilegeError(await error(alice.rows(`select ${col} from organizations where id = '${ORG_A}'`), col)), col);
    }
    // select * likewise must not silently widen to the full row.
    assert.ok(isPrivilegeError(await error(alice.rows('select * from organizations'), 'select *')));
    // service_role (n8n, provision-tenant.mjs) still needs full access.
    assert.equal((await svc.rows(`select sheet_tab_name from organizations where id = '${ORG_A}'`))[0].sheet_tab_name, 'Loan Pipeline');
  });

  await t('a user CAN read their own daily_job_limit (the frontend pre-check needs it) but not another bank\'s', async () => {
    assert.equal((await alice.rows(`select daily_job_limit from organizations where id = '${ORG_A}'`))[0].daily_job_limit, 12);
    assert.equal(await alice.count(`select 1 from organizations where id = '${ORG_B}' and daily_job_limit is not null`), 0, "RLS, not the column grant, is what hides Bank B's row at all");
  });

  await t('a user sees only their own profile, not colleagues or other banks', async () => {
    assert.deepEqual((await alice.rows('select id from profiles')).map((r) => r.id), [ALICE]);
    assert.equal(await alice.count(`select 1 from profiles where id in ('${BOB}', '${ALICE2}')`), 0);
  });

  await t("Bank A cannot see Bank B's jobs, however it asks", async () => {
    assert.equal(await alice.count(`select 1 from loan_jobs where org_id = '${ORG_B}'`), 0);
    assert.equal(await alice.count(`select 1 from loan_jobs where id = '${JOB_B1}'`), 0);
    assert.equal(await alice.count(`select 1 from loan_jobs where draft_memo_json::text like '%bank B%'`), 0);
    assert.equal(await alice.count('select 1 from loan_jobs'), 3, "sees exactly Bank A's three jobs");
    assert.equal(await bob.count('select 1 from loan_jobs'), 1);
  });

  await t("colleagues in the same bank share the bank's jobs", async () => {
    assert.equal(await alice2.count('select 1 from loan_jobs'), 3);
    assert.equal(await alice2.count(`select 1 from loan_jobs where id = '${JOB_A1}'`), 1, "and can open a colleague's job");
  });

  await t('a signed-up user with no profile reaches nothing', async () => {
    assert.equal(await carol.count('select 1 from loan_jobs'), 0);
    assert.equal(await carol.count('select 1 from organizations'), 0);
    assert.equal(await carol.count('select 1 from profiles'), 0);
    assert.equal(await carol.count('select 1 from storage.objects'), 0);
  });

  await t('the anon role (no login) has no access to any table or object', async () => {
    for (const tbl of ['loan_jobs', 'organizations', 'profiles']) assert.ok(isPrivilegeError(await error(anon.rows(`select * from ${tbl}`), tbl)), tbl);
    assert.equal(await anon.count("select 1 from storage.objects where bucket_id = 'loan-documents'"), 0);
    assert.ok(isPrivilegeError(await error(anon.rows('select private.current_org_id()'), 'private schema')));
  });

  await t('service_role (n8n, operator tooling) sees everything', async () => {
    assert.equal(await svc.count('select 1 from loan_jobs'), 4);
    assert.equal(await svc.count('select 1 from profiles'), 3);
  });

  // -------------------------------------------------------- creating jobs
  await t('a user can create a job in their own bank, pointing at their own uploads', async () => {
    const id = '0a0a0a0a-0000-4000-8000-000000000001';
    await alice.run(`insert into loan_jobs (id, org_id, created_by, status, input_file_refs) values ($1, $2, $3, 'uploaded', $4::jsonb)`,
      [id, ORG_A, ALICE, refsFor(ORG_A, id, 'x.pdf', 'Q1 2023 (final).PDF')]);
    assert.equal(await alice2.count(`select 1 from loan_jobs where id = '${id}'`), 1, 'visible to the bank');
    assert.equal(await bob.count(`select 1 from loan_jobs where id = '${id}'`), 0, 'invisible to the other bank');
  });

  const insertAs = (who, { id, org, by, status = 'uploaded', refs }) =>
    who.run(`insert into loan_jobs (id, org_id, created_by, status, input_file_refs) values ($1, $2, $3, $4, $5::jsonb)`, [id, org, by, status, refs]);

  await t("a user cannot create a job in another bank's name", async () => {
    const id = '0b0b0b0b-0000-4000-8000-000000000001';
    assert.ok(isRlsError(await error(insertAs(alice, { id, org: ORG_B, by: ALICE, refs: refsFor(ORG_B, id, 'x.pdf') }), 'org B')));
    assert.ok(isRlsError(await error(insertAs(carol, { id, org: ORG_A, by: CAROL, refs: refsFor(ORG_A, id, 'x.pdf') }), 'no profile')));
    assert.equal(await svc.count(`select 1 from loan_jobs where id = '${id}'`), 0);
  });

  await t('a user cannot create a job on someone else\'s behalf, or in a finished state', async () => {
    const id = '0c0c0c0c-0000-4000-8000-000000000001';
    const refs = refsFor(ORG_A, id, 'x.pdf');
    assert.ok(isRlsError(await error(insertAs(alice, { id, org: ORG_A, by: ALICE2, refs }), 'created_by')));
    assert.ok(isRlsError(await error(insertAs(alice, { id, org: ORG_A, by: ALICE, status: 'done', refs }), 'status done')));
  });

  await t('a user cannot write results or any column beyond the few they are granted', async () => {
    const id = '0d0d0d0d-0000-4000-8000-000000000001';
    const e = await error(alice.run(`insert into loan_jobs (id, org_id, created_by, status, input_file_refs, draft_memo_json) values ($1, $2, $3, 'uploaded', $4::jsonb, '{"forged":true}')`,
      [id, ORG_A, ALICE, refsFor(ORG_A, id, 'x.pdf')]), 'forged result');
    assert.ok(isPrivilegeError(e), e.message);
    const e2 = await error(alice.run(`insert into loan_jobs (id, org_id, created_by, input_file_refs, output_doc_pdf_url) values ($1, $2, $3, $4::jsonb, '/x')`,
      [id, ORG_A, ALICE, refsFor(ORG_A, id, 'x.pdf')]), 'forged url');
    assert.ok(isPrivilegeError(e2), e2.message);
  });

  await t("a job cannot name another bank's files (the confused-deputy hole: n8n reads with service_role)", async () => {
    const id = '0e0e0e0e-0000-4000-8000-000000000001';
    const bad = [
      refsFor(ORG_B, JOB_B1, 'b1.pdf'),                                            // Bank B's real file
      JSON.stringify([`${ORG_B}/inputs/${id}/x.pdf`]),                              // Bank B's folder
      JSON.stringify([`${ORG_A}/inputs/${id}/../../${ORG_B}/inputs/${JOB_B1}/b1.pdf`]), // path traversal
      JSON.stringify([`${ORG_A}/inputs/${JOB_A1}/a1.pdf`]),                         // another job's folder, same bank
      JSON.stringify([`${ORG_A}/outputs/${JOB_A1}.pdf`]),                           // a generated output
      JSON.stringify([`${ORG_A}/inputs/${id}/x.pdf`, `${ORG_B}/inputs/${JOB_B1}/b1.pdf`]), // one good, one bad
    ];
    for (const refs of bad) {
      const e = await error(insertAs(alice, { id, org: ORG_A, by: ALICE, refs }), refs);
      assert.ok(isCheckError(e), refs + ' -> ' + e.message);
    }
    assert.equal(await svc.count(`select 1 from loan_jobs where id = '${id}'`), 0);
  });

  await t('the same file-reference rule holds for service_role too (the database enforces it, not the caller)', async () => {
    const id = '0f0f0f0f-0000-4000-8000-000000000001';
    const e = await error(svc.run(`insert into loan_jobs (id, org_id, status, input_file_refs) values ($1, $2, 'uploaded', $3::jsonb)`, [id, ORG_A, refsFor(ORG_B, JOB_B1, 'b1.pdf')]), 'svc bad refs');
    assert.ok(isCheckError(e), e.message);
  });

  await t('input_file_refs pattern: what is and is not accepted', async () => {
    const J = JOB_A2;
    const ok = (refs, org = ORG_A, job = J) => db.query('select private.input_refs_ok($1::jsonb, $2::uuid, $3::uuid) as ok', [JSON.stringify(refs), org, job]).then((r) => r.rows[0].ok);
    const P = (name) => `${ORG_A}/inputs/${J}/${name}`;
    const many = (k) => Array.from({ length: k }, (_, i) => P(`f${i}.pdf`));
    const accepted = [[P('a.pdf')], [P('Q1 2023 (final).PDF')], [P('a.pdf'), P('b.pdf')], many(40), [P('..pdf')]];
    const rejected = [
      [], many(41), {}, 'x', [1], [null], [[P('a.pdf')]],
      [`${ORG_B}/inputs/${J}/a.pdf`], [`${ORG_A}/inputs/${JOB_A1}/a.pdf`], [`${ORG_A}/outputs/${J}.pdf`],
      [P('a/b.pdf')], [P('../a.pdf')], [`${ORG_A}/inputs/${J}/../${J}/a.pdf`], [P('a.txt')], [P('a.pdf\n')], [P('a.pdf ')],
      [`/${P('a.pdf')}`], [P('%2e%2e.pdf')], [P('a\\b.pdf')], [P('')], [`${ORG_A}/INPUTS/${J}/a.pdf`],
    ];
    for (const r of accepted) assert.equal(await ok(r), true, 'should accept ' + JSON.stringify(r).slice(0, 80));
    for (const r of rejected) assert.equal(await ok(r), false, 'should reject ' + JSON.stringify(r).slice(0, 80));
    assert.equal(await ok([P('a.pdf')], null), null, 'no org yet (pre-multi-tenant row): constraint passes');
  });

  // ------------------------------------------------------------ changing jobs
  const asRow = (who, sql, p) => who.affected(sql, p);

  await t("a user cannot move a job to another bank, or edit results, or delete anything", async () => {
    assert.ok(isPrivilegeError(await error(alice.run(`update loan_jobs set org_id = $1 where id = $2`, [ORG_B, JOB_A1]), 'org_id')));
    assert.ok(isPrivilegeError(await error(alice.run(`update loan_jobs set draft_memo_json = '{}' where id = $1`, [JOB_A1]), 'memo')));
    assert.ok(isPrivilegeError(await error(alice.run(`update loan_jobs set input_file_refs = '[]' where id = $1`, [JOB_A2]), 'refs')));
    assert.ok(isPrivilegeError(await error(alice.run(`delete from loan_jobs where id = $1`, [JOB_A1]), 'delete')));
    assert.equal(await svc.count(`select 1 from loan_jobs where id = '${JOB_A1}' and org_id = '${ORG_A}' and draft_memo_json::text like '%bank A%'`), 1);
  });

  await t('a user can fail their own not-yet-started job, and only that', async () => {
    const id = '1a1a1a1a-0000-4000-8000-000000000001';
    await insertAs(alice, { id, org: ORG_A, by: ALICE, refs: refsFor(ORG_A, id, 'x.pdf') });
    assert.equal(await asRow(alice2, `update loan_jobs set status = 'error', error_message = 'x' where id = $1`, [id]), 0, "a colleague cannot fail alice's job");
    assert.equal(await asRow(bob, `update loan_jobs set status = 'error', error_message = 'x' where id = $1`, [id]), 0, 'another bank cannot');
    assert.ok(isRlsError(await error(alice.run(`update loan_jobs set status = 'done' where id = $1`, [id]), 'done')), 'cannot claim it finished');
    assert.ok(isRlsError(await error(alice.run(`update loan_jobs set status = 'extracting' where id = $1`, [id]), 'extracting')));
    assert.equal(await asRow(alice, `update loan_jobs set status = 'error', error_message = 'Could not start processing' where id = $1 and status = 'uploaded'`, [id]), 1);
    assert.equal(await asRow(alice, `update loan_jobs set status = 'error', error_message = 'again' where id = $1`, [id]), 0, 'no longer uploaded: untouchable');
    assert.equal(await asRow(alice, `update loan_jobs set status = 'error', error_message = 'x' where id = $1`, [JOB_A3]), 0, 'a job n8n already started cannot be failed by the user');
    assert.equal(await asRow(alice, `update loan_jobs set status = 'error', error_message = 'x' where id = $1`, [JOB_A1]), 0, 'nor a finished one');
  });

  await t("another bank cannot touch a job at all", async () => {
    assert.equal(await asRow(bob, `update loan_jobs set status = 'error' where id = $1`, [JOB_A2]), 0);
    assert.ok(isPrivilegeError(await error(bob.run(`delete from loan_jobs where id = $1`, [JOB_A2]), 'delete')));
    assert.equal(await svc.count(`select 1 from loan_jobs where id = '${JOB_A2}' and status = 'uploaded'`), 1);
  });

  await t('service_role (n8n) can write results as before', async () => {
    assert.equal(await svc.affected(`update loan_jobs set status = 'done', output_doc_pdf_url = '/api/jobs/x/pdf', output_doc_url = 'u' where id = $1`, [JOB_A3]), 1);
  });

  // ---------------------------------------------------------- human review
  const review = (who, { job, org, outcome = 'changes_requested', fp = '0a1b2c3d', extraCols = '', extraVals = '' }) =>
    who.run(`insert into loan_job_reviews (job_id, org_id, outcome, notes, acknowledged_flags, packet_fingerprint${extraCols})
             values ($1, $2, $3, 'checked', '["field:x"]'::jsonb, $4${extraVals})`, [job, org, outcome, fp]);

  await t('a user can record a review of a finished draft in their own bank; the database stamps who and when', async () => {
    await review(alice, { job: JOB_A1, org: ORG_A });
    const rows = await svc.rows(`select reviewed_by, created_at, outcome from loan_job_reviews where job_id = '${JOB_A1}'`);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].reviewed_by, ALICE, 'reviewed_by comes from auth.uid(), not the client');
    assert.ok(rows[0].created_at, 'created_at comes from now()');
  });

  await t('a review cannot be forged for someone else or backdated', async () => {
    assert.ok(isPrivilegeError(await error(review(alice, { job: JOB_A1, org: ORG_A, extraCols: ', reviewed_by', extraVals: `, '${ALICE2}'` }), 'reviewed_by')));
    assert.ok(isPrivilegeError(await error(review(alice, { job: JOB_A1, org: ORG_A, extraCols: ', created_at', extraVals: ", '2000-01-01'" }), 'created_at')));
  });

  await t("no review of an unfinished draft, or of another bank's job", async () => {
    assert.ok(isRlsError(await error(review(alice, { job: JOB_A2, org: ORG_A }), 'uploaded job')));
    assert.ok(isRlsError(await error(review(alice, { job: JOB_B1, org: ORG_A }), "bank B's job filed under bank A")));
    assert.ok(isRlsError(await error(review(alice, { job: JOB_B1, org: ORG_B }), "bank B's job as bank B")));
    assert.ok(isRlsError(await error(review(carol, { job: JOB_A1, org: ORG_A }), 'user with no profile')));
  });

  await t('review outcomes describe the draft, never a credit decision', async () => {
    assert.ok(isCheckError(await error(review(alice, { job: JOB_A1, org: ORG_A, outcome: 'loan_approved' }), 'credit decision')));
    assert.ok(isCheckError(await error(review(alice, { job: JOB_A1, org: ORG_A, fp: 'not-a-fingerprint' }), 'fingerprint')));
    assert.ok(isCheckError(await error(review(alice, { job: JOB_A1, org: ORG_A, fp: '0a1b2c3d0a1b' }), '12-hex fingerprint')), 'only 8 (legacy) or 64 (SHA-256) hex digits');
  });

  await t('reviews are an append-only audit trail', async () => {
    // A current SHA-256 fingerprint (64 hex) is accepted alongside the legacy 8-hex one above.
    await review(alice2, { job: JOB_A1, org: ORG_A, outcome: 'draft_accepted', fp: 'f0'.repeat(32) });
    assert.equal(await alice.count(`select 1 from loan_job_reviews where job_id = '${JOB_A1}'`), 2, 'colleagues share the history');
    assert.ok(isPrivilegeError(await error(alice.run(`update loan_job_reviews set outcome = 'draft_rejected' where job_id = $1`, [JOB_A1]), 'update')));
    assert.ok(isPrivilegeError(await error(alice.run(`delete from loan_job_reviews where job_id = $1`, [JOB_A1]), 'delete')));
  });

  await t('the documents bucket itself accepts only PDFs up to the per-file cap', async () => {
    const [b] = await svc.rows("select allowed_mime_types, file_size_limit from storage.buckets where id = 'loan-documents'");
    assert.deepEqual(b.allowed_mime_types, ['application/pdf']);
    assert.equal(Number(b.file_size_limit), 22 * 1024 * 1024);
  });

  await t("another bank, or anon, cannot see a bank's reviews", async () => {
    assert.equal(await bob.count('select 1 from loan_job_reviews'), 0);
    assert.ok(isPrivilegeError(await error(anon.rows('select * from loan_job_reviews'), 'anon')));
  });

  // ---------------------------------------------- organizations and profiles
  await t('a user cannot create, edit or delete organizations or profiles (nobody can move themselves into another bank)', async () => {
    const attempts = [
      [alice, `update profiles set org_id = '${ORG_B}' where id = '${ALICE}'`],
      [alice, `insert into profiles (id, org_id) values ('${CAROL}', '${ORG_A}')`],
      [carol, `insert into profiles (id, org_id) values ('${CAROL}', '${ORG_B}')`],
      [alice, `delete from profiles where id = '${ALICE}'`],
      [alice, `update organizations set name = 'pwned' where id = '${ORG_A}'`],
      [alice, `insert into organizations (name, slug) values ('Mine', 'mine')`],
      [alice, `delete from organizations where id = '${ORG_A}'`],
    ];
    for (const [who, sql] of attempts) assert.ok(isPrivilegeError(await error(who.run(sql), sql)), sql);
    assert.equal(await svc.count(`select 1 from profiles where id = '${ALICE}' and org_id = '${ORG_A}'`), 1);
    assert.equal(await svc.count(`select 1 from profiles where id = '${CAROL}'`), 0);
  });

  await t('anon cannot write anything either', async () => {
    for (const sql of [`insert into loan_jobs (org_id, input_file_refs) values ('${ORG_A}', '[]')`, `update loan_jobs set status = 'error'`, `delete from loan_jobs`, `insert into profiles (id, org_id) values ('${CAROL}', '${ORG_A}')`]) {
      assert.ok(isPrivilegeError(await error(anon.run(sql), sql)), sql);
    }
  });

  // ---------------------------------------------------------------- storage
  const names = async (who) => (await who.rows("select name from storage.objects where bucket_id = 'loan-documents' order by name")).map((r) => r.name);

  await t("a user sees their own bank's documents, inputs and outputs, and no one else's", async () => {
    assert.deepEqual(await names(alice), [`${ORG_A}/inputs/${JOB_A1}/a1.pdf`, `${ORG_A}/outputs/${JOB_A1}.pdf`]);
    assert.deepEqual(await names(bob), [`${ORG_B}/inputs/${JOB_B1}/b1.pdf`, `${ORG_B}/outputs/${JOB_B1}.pdf`]);
    assert.equal(await alice.count(`select 1 from storage.objects where name like '${ORG_B}/%'`), 0);
    assert.equal(await alice.count(`select 1 from storage.objects where name like 'frontend-uploads/%' or name like 'output-pdfs/%'`), 0, 'pre-multi-tenant files belong to nobody');
    assert.equal((await svc.rows("select 1 from storage.objects where bucket_id = 'loan-documents'")).length, 6);
  });

  const putAs = (who, name, bucket = 'loan-documents') => who.run('insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, name]);

  await t("a user can upload into their own bank's inputs folder", async () => {
    await putAs(alice, `${ORG_A}/inputs/${JOB_A2}/new.pdf`);
    assert.equal(await alice2.count(`select 1 from storage.objects where name = '${ORG_A}/inputs/${JOB_A2}/new.pdf'`), 1);
    assert.equal(await bob.count(`select 1 from storage.objects where name = '${ORG_A}/inputs/${JOB_A2}/new.pdf'`), 0);
  });

  await t('a user cannot upload anywhere else', async () => {
    const forbidden = [
      `${ORG_B}/inputs/x/evil.pdf`,            // another bank's inputs
      `${ORG_B}/outputs/x.pdf`,                // another bank's outputs
      `${ORG_A}/outputs/${JOB_A1}.pdf`,        // own outputs: only n8n writes those
      `${ORG_A}/somewhere/x.pdf`,              // own bank, wrong folder
      `${ORG_A}/x.pdf`,                        // directly under the org folder
      `evil.pdf`,                              // bucket root
      `frontend-uploads/x/evil.pdf`,           // legacy area
      `${ORG_A.toUpperCase()}/inputs/x/y.pdf`, // case tricks
    ];
    for (const name of forbidden) assert.ok(isRlsError(await error(putAs(alice, name), name)), name);
    assert.ok(isRlsError(await error(putAs(alice, `${ORG_A}/inputs/x/y.pdf`, 'other'), 'other bucket')), 'no policy lets a user write other buckets');
    assert.ok(isRlsError(await error(putAs(carol, `${ORG_A}/inputs/x/y.pdf`), 'no profile')));
    assert.ok(isRlsError(await error(putAs(bob, `${ORG_A}/inputs/x/y.pdf`), "other bank's folder")));
  });

  await t('uploaded documents cannot be overwritten, renamed, moved between banks or deleted', async () => {
    const before = await svc.count("select 1 from storage.objects where bucket_id = 'loan-documents'");
    for (const who of [alice, bob]) {
      assert.equal(await who.affected(`update storage.objects set name = '${ORG_B}/inputs/x/moved.pdf' where name like '${ORG_A}/%'`), 0);
      assert.equal(await who.affected(`update storage.objects set metadata = '{"x":1}' where bucket_id = 'loan-documents'`), 0);
      assert.equal(await who.affected(`delete from storage.objects where bucket_id = 'loan-documents'`), 0);
    }
    assert.equal(await svc.count("select 1 from storage.objects where bucket_id = 'loan-documents'"), before);
  });

  await t('anon cannot list or read the bucket, and a public flip is undone by re-running the schema', async () => {
    assert.equal(await anon.count("select 1 from storage.objects where bucket_id = 'loan-documents'"), 0);
    await db.exec("update storage.buckets set public = true where id = 'loan-documents'");
    await db.exec(SCHEMA);
    assert.equal((await db.query("select public from storage.buckets where id = 'loan-documents'")).rows[0].public, false);
  });

  // ------------------------------------------------- the restrictive backstops
  await t('a permissive policy added by mistake still cannot cross the tenant boundary', async () => {
    await db.exec(`
      create policy oops_jobs_select on loan_jobs for select to authenticated using (true);
      create policy oops_jobs_insert on loan_jobs for insert to authenticated with check (true);
      create policy oops_obj_select on storage.objects for select to authenticated using (true);
      create policy oops_obj_insert on storage.objects for insert to authenticated with check (true);
    `);
    try {
      const ownJobs = await svc.count(`select 1 from loan_jobs where org_id = '${ORG_A}'`); // earlier checks added some
      assert.equal(await alice.count(`select 1 from loan_jobs where org_id = '${ORG_B}'`), 0, "Bank B's jobs must stay invisible");
      assert.equal(await alice.count('select 1 from loan_jobs'), ownJobs, "alice sees exactly Bank A's jobs, not everything");
      const id = '2a2a2a2a-0000-4000-8000-000000000001';
      assert.ok(isRlsError(await error(insertAs(alice, { id, org: ORG_B, by: ALICE, refs: refsFor(ORG_B, id, 'x.pdf') }), 'org B insert')));
      assert.equal(await alice.count(`select 1 from storage.objects where name like '${ORG_B}/%'`), 0, "Bank B's files must stay invisible");
      assert.ok(isRlsError(await error(putAs(alice, `${ORG_B}/inputs/x/evil.pdf`), 'org B object insert')));
      assert.equal(await alice.count("select 1 from storage.objects where bucket_id = 'other'"), 1, 'the guard does not interfere with other buckets');
    } finally {
      await db.exec(`
        drop policy oops_jobs_select on loan_jobs; drop policy oops_jobs_insert on loan_jobs;
        drop policy oops_obj_select on storage.objects; drop policy oops_obj_insert on storage.objects;
      `);
    }
  });

  await t('even a wrongly widened privilege cannot reach another bank', async () => {
    await db.exec('grant update, delete on loan_jobs to authenticated');
    try {
      assert.equal(await alice.affected(`update loan_jobs set status = 'error', draft_memo_json = '{"x":1}' where org_id = '${ORG_B}'`), 0);
      assert.equal(await alice.affected(`delete from loan_jobs where org_id = '${ORG_B}'`), 0);
      assert.equal(await svc.count(`select 1 from loan_jobs where org_id = '${ORG_B}'`), 1);
    } finally {
      await db.exec(SCHEMA); // re-running the schema restores the intended grants
    }
    assert.ok(isPrivilegeError(await error(alice.run(`delete from loan_jobs where id = $1`, [JOB_A1]), 'delete restored')));
  });

  // ---------------------------------------------------------------- the file
  await t('schema.sql can be re-run any number of times without changing anything', async () => {
    const snapshot = async () => JSON.stringify([
      (await db.query("select polname, polcmd, polpermissive from pg_policy order by polname")).rows,
      (await db.query("select table_name, column_name, is_nullable from information_schema.columns where table_schema = 'public' order by 1, 2")).rows,
      (await db.query("select grantee, table_name, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon','authenticated','service_role') order by 1,2,3")).rows,
    ]);
    const before = await snapshot();
    await db.exec(SCHEMA);
    await db.exec(SCHEMA);
    assert.equal(await snapshot(), before);
  });

  await t('every table in the API-exposed schema has RLS switched on', async () => {
    const rows = (await db.query("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity")).rows;
    assert.deepEqual(rows, []);
  });

  console.log(`  (${n} checks)`);
  await db.close();
  return results.failed;
}

// ---- upgrading a project created by the single-tenant schema ---------------------
async function upgradeSuite() {
  console.log('\nupgrading a single-tenant project (rows and files written before multi-tenancy)');
  const db = new PGlite();
  await db.exec(SUPABASE_STUBS);
  await db.exec('alter default privileges in schema public grant all on tables to anon, authenticated, service_role;');
  await db.exec(`
    create table loan_jobs (
      id uuid primary key default gen_random_uuid(),
      status text not null default 'uploaded' check (status in ('uploaded','extracting','drafting','done','error')),
      input_file_refs jsonb not null default '[]'::jsonb, extracted_json jsonb, draft_memo_json jsonb,
      output_sheet_url text, error_message text,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(), output_doc_url text);
    alter table loan_jobs enable row level security;
    insert into storage.buckets (id, name, public) values ('loan-documents', 'loan-documents', false);
    insert into storage.objects (bucket_id, name) values ('loan-documents', 'frontend-uploads/old-job/legacy.pdf');
    insert into loan_jobs (id, status, input_file_refs, draft_memo_json) values
      ('c0c0c0c0-0000-4000-8000-000000000001', 'done', '["frontend-uploads/old-job/legacy.pdf"]', '{"pilot":"synthetic"}');
    insert into auth.users (id, email) values ('${ALICE}', 'alice@a.test');
  `);
  let failed = 0;
  const t = async (name, fn) => { try { await fn(); console.log('  ok  ', name); } catch (e) { failed++; console.log('  FAIL', name, '\n       ', String(e.message).split('\n')[0]); } };

  await t('the new schema applies cleanly over the old one', async () => { await db.exec(SCHEMA); });

  const svc = actor(db, 'service_role');
  const alice = actor(db, 'authenticated', ALICE);
  await db.exec(`insert into organizations (id, name, slug) values ('${ORG_A}', 'Bank A', 'bank-a'); insert into profiles (id, org_id) values ('${ALICE}', '${ORG_A}');`);

  await t('old rows and files stay put, belong to nobody, and no user can see them', async () => {
    assert.equal(await svc.count('select 1 from loan_jobs'), 1);
    assert.equal(await alice.count('select 1 from loan_jobs'), 0);
    assert.equal(await alice.count("select 1 from storage.objects where bucket_id = 'loan-documents'"), 0);
    assert.equal((await db.query("select is_nullable from information_schema.columns where table_name = 'loan_jobs' and column_name = 'org_id'")).rows[0].is_nullable, 'YES');
  });

  await t('n8n can still update an old row (its constraint is not violated by having no org yet)', async () => {
    assert.equal(await svc.affected(`update loan_jobs set status = 'error', error_message = 'x' where id = 'c0c0c0c0-0000-4000-8000-000000000001'`), 1);
  });

  await t('new jobs work alongside the old row', async () => {
    const id = '0a0a0a0a-0000-4000-8000-0000000000aa';
    await alice.run(`insert into loan_jobs (id, org_id, created_by, status, input_file_refs) values ($1, $2, $3, 'uploaded', $4::jsonb)`, [id, ORG_A, ALICE, refsFor(ORG_A, id, 'x.pdf')]);
    assert.equal(await alice.count('select 1 from loan_jobs'), 1);
  });

  await t('once no row lacks an organization, org_id becomes NOT NULL on the next run', async () => {
    await db.exec("delete from loan_jobs where org_id is null");
    await db.exec(SCHEMA);
    assert.equal((await db.query("select is_nullable from information_schema.columns where table_name = 'loan_jobs' and column_name = 'org_id'")).rows[0].is_nullable, 'NO');
  });

  await db.close();
  return failed;
}

let failed = 0;
failed += await suite('as a NEW Supabase project: no automatic table grants', { legacyDefaults: false });
failed += await suite('as an OLDER Supabase project: ALL granted to anon/authenticated on new tables', { legacyDefaults: true });
failed += await upgradeSuite();

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
