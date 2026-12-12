/*
 * Live tenant-isolation check against a REAL Supabase project.
 *
 *     node scripts/probe-tenant-isolation.mjs
 *
 * scripts/selftest-rls.mjs proves the policies on a real Postgres engine, with
 * Supabase's own pieces stubbed. This script checks the stubbed assumptions
 * against the real service: it creates two throwaway organizations ("Bank A",
 * "Bank B") and three users (alice in A, bob in B, carol in neither), then tries
 * to cross the boundary through the real PostgREST, Storage and Auth APIs,
 * exactly as a hostile signed-in user with a valid token could. It also checks
 * what the browser upload flow depends on: CORS, token-only uploads, and that
 * uploaded documents cannot be overwritten or deleted.
 *
 * Run it after applying supabase/schema.sql to a project, and again after any
 * change to the policies.
 *
 * Needs SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (the last
 * only to create and remove the fixtures; every check runs as a user).
 * Everything it creates is named probe-*, lives under the two probe
 * organizations, and is deleted before exit. Nothing else is touched. It never
 * prints the project URL, keys, tokens or signed URLs, and it does not call n8n.
 */
import crypto from 'node:crypto';
import { optional, secret } from './lib/env.mjs';

const BASE = secret('SUPABASE_URL').replace(/\/+$/, '');
const ANON = secret('SUPABASE_ANON_KEY');
const SERVICE = secret('SUPABASE_SERVICE_ROLE_KEY');
const BUCKET = optional('SUPABASE_STORAGE_BUCKET', 'loan-documents');
const HOST = new URL(BASE).host;
const redact = (s) => String(s).split(HOST).join('<host>').split(SERVICE).join('<key>').split(ANON).join('<key>')
  .replace(/eyJ[\w-]{8,}\.[\w-]+\.[\w-]+/g, '<jwt>').replace(/token=[\w.-]+/g, 'token=<token>');
const say = (...a) => console.log(redact(a.join(' ')));

const ORIGIN = 'https://probe.example';
const tag = crypto.randomBytes(4).toString('hex');
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); say(ok ? '  ok  ' : '  FAIL', name + (detail && !ok ? ' -- ' + detail : '')); };
const denied = (r) => r.status >= 400;                      // refused outright (RLS, privileges, CHECK, or no such object)
// "Nothing happened" has two correct shapes: a privilege error, or a successful call that touched zero rows.
const unaffected = (r) => denied(r) || (Array.isArray(r.json) && r.json.length === 0);
const created = { users: [], orgs: [], objects: [] };

async function http(method, url, { headers = {}, body, raw } = {}) {
  const res = await fetch(url, { method, headers, body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}
const svc = (method, path, body, extra = {}) => http(method, BASE + path, { headers: { apikey: SERVICE, Authorization: 'Bearer ' + SERVICE, 'content-type': 'application/json', ...extra }, body });
// A request made as a signed-in user: the anon key plus that user's own token, exactly what a browser or the frontend Lambda sends.
const asUser = (token) => (method, path, body, extra = {}) => http(method, BASE + path, { headers: { apikey: ANON, Authorization: 'Bearer ' + token, 'content-type': 'application/json', ...extra }, body });

async function makeUser(email, password) {
  const r = await svc('POST', '/auth/v1/admin/users', { email, password, email_confirm: true });
  if (r.status >= 300) throw new Error('could not create test user (' + r.status + ')');
  created.users.push(r.json.id);
  return r.json.id;
}
async function signIn(email, password) {
  const r = await http('POST', BASE + '/auth/v1/token?grant_type=password', { headers: { apikey: ANON, 'content-type': 'application/json' }, body: { email, password } });
  if (r.status !== 200) throw new Error('could not sign in test user (' + r.status + ')');
  return r.json.access_token;
}
const sign = (req, path, headers) => req('POST', `/storage/v1/object/upload/sign/${BUCKET}/${enc(path)}`, {}, headers);
const put = (signed, bytes, name, extraHeaders = {}) => {
  const fd = new FormData();
  fd.append('cacheControl', '3600');
  fd.append('', new Blob([bytes], { type: 'application/pdf' }), name);
  return fetch(signed, { method: 'PUT', body: fd, headers: extraHeaders });
};
const urlOf = (r) => BASE + '/storage/v1' + r.json.url;

async function run() {
  say('Tenant-isolation probe (throwaway organizations, self-cleaning)');
  let r;
  try { r = await svc('GET', '/rest/v1/organizations?select=id&limit=1'); } catch (e) {
    say('  FAIL project unreachable (' + (e.cause?.code || e.message) + ').');
    say('       A free-tier project that is paused or deleted stops resolving in DNS. Resume it in the Supabase dashboard, then re-run.');
    results.push(false); return;
  }
  if (r.status !== 200) { check('schema is applied (organizations readable)', false, 'HTTP ' + r.status + '; run supabase/schema.sql first'); return; }

  // ---- fixtures ------------------------------------------------------------------
  const pw = () => crypto.randomBytes(18).toString('base64url');
  const P = { alice: pw(), bob: pw(), carol: pw() };
  const E = { alice: `probe-alice-${tag}@example.invalid`, bob: `probe-bob-${tag}@example.invalid`, carol: `probe-carol-${tag}@example.invalid` };
  const orgA = (await svc('POST', '/rest/v1/organizations', { name: 'Probe Bank A', slug: `probe-a-${tag}` }, { prefer: 'return=representation' })).json?.[0];
  const orgB = (await svc('POST', '/rest/v1/organizations', { name: 'Probe Bank B', slug: `probe-b-${tag}` }, { prefer: 'return=representation' })).json?.[0];
  if (!orgA || !orgB) throw new Error('could not create test organizations');
  created.orgs.push(orgA.id, orgB.id);
  const uid = { alice: await makeUser(E.alice, P.alice), bob: await makeUser(E.bob, P.bob), carol: await makeUser(E.carol, P.carol) };
  await svc('POST', '/rest/v1/profiles', [{ id: uid.alice, org_id: orgA.id }, { id: uid.bob, org_id: orgB.id }]);
  const aliceToken = await signIn(E.alice, P.alice);
  const alice = asUser(aliceToken);
  const bob = asUser(await signIn(E.bob, P.bob));
  const carol = asUser(await signIn(E.carol, P.carol));
  const anon = asUser(ANON);

  const jobId = crypto.randomUUID();
  const refs = (org, job, n = 'a.pdf') => [`${org}/inputs/${job}/${n}`];
  const newJob = (req, o) => req('POST', '/rest/v1/loan_jobs', { id: jobId, org_id: orgA.id, created_by: uid.alice, status: 'uploaded', input_file_refs: refs(orgA.id, jobId), ...o }, { prefer: 'return=minimal' });

  // ---- who can see what ------------------------------------------------------------
  say('\nreading');
  check('alice sees only her own organization', JSON.stringify((await alice('GET', '/rest/v1/organizations?select=name')).json) === '[{"name":"Probe Bank A"}]');
  check('bob sees only his own organization', JSON.stringify((await bob('GET', '/rest/v1/organizations?select=name')).json) === '[{"name":"Probe Bank B"}]');
  check('alice sees only her own profile', (await alice('GET', '/rest/v1/profiles?select=id')).json?.length === 1);
  check('a signed-up account with no profile sees nothing', [await carol('GET', '/rest/v1/organizations?select=id'), await carol('GET', '/rest/v1/profiles?select=id'), await carol('GET', '/rest/v1/loan_jobs?select=id')].every((x) => Array.isArray(x.json) && x.json.length === 0));
  const anonJobs = await anon('GET', '/rest/v1/loan_jobs?select=id');
  check('the anon key alone reads no jobs', denied(anonJobs) || (Array.isArray(anonJobs.json) && anonJobs.json.length === 0), 'HTTP ' + anonJobs.status);

  // ---- creating and changing jobs ----------------------------------------------------
  say('\njobs');
  check('alice can create a job in her own organization', (await newJob(alice)).status === 201);
  const other = crypto.randomUUID();
  check("alice cannot create a job in Bank B's name", denied(await newJob(alice, { id: other, org_id: orgB.id, input_file_refs: refs(orgB.id, other) })));
  const stolen = await newJob(alice, { id: other, input_file_refs: refs(orgB.id, other) });
  check("a job cannot name Bank B's files (n8n reads with service_role; the CHECK is what stops it)", denied(stolen) && (!stolen.json?.code || stolen.json.code === '23514'), 'HTTP ' + stolen.status);
  check('a job cannot escape its folder with ../', denied(await newJob(alice, { id: other, input_file_refs: [`${orgA.id}/inputs/${other}/../../${orgB.id}/inputs/x/b.pdf`] })));
  check('a user cannot create a finished job', denied(await newJob(alice, { id: other, input_file_refs: refs(orgA.id, other), status: 'done' })));
  check('a user cannot write results (draft_memo_json)', denied(await newJob(alice, { id: other, input_file_refs: refs(orgA.id, other), draft_memo_json: { forged: true } })));
  check('a service_role insert with foreign files is refused by the database too', denied(await svc('POST', '/rest/v1/loan_jobs', { id: other, org_id: orgA.id, status: 'uploaded', input_file_refs: refs(orgB.id, other) })));

  check("bob cannot read alice's job", (await bob('GET', `/rest/v1/loan_jobs?id=eq.${jobId}&select=id`)).json?.length === 0);
  const repr = { prefer: 'return=representation' };
  check("bob cannot change alice's job", unaffected(await bob('PATCH', `/rest/v1/loan_jobs?id=eq.${jobId}`, { status: 'error' }, repr)));
  check("bob cannot delete alice's job", unaffected(await bob('DELETE', `/rest/v1/loan_jobs?id=eq.${jobId}`, undefined, repr)));
  check('alice cannot move her job to another organization', denied(await alice('PATCH', `/rest/v1/loan_jobs?id=eq.${jobId}`, { org_id: orgB.id })));
  check('alice cannot mark her job done or edit results', denied(await alice('PATCH', `/rest/v1/loan_jobs?id=eq.${jobId}`, { status: 'done' })) && denied(await alice('PATCH', `/rest/v1/loan_jobs?id=eq.${jobId}`, { draft_memo_json: { forged: true } })));
  check('alice cannot delete a job', unaffected(await alice('DELETE', `/rest/v1/loan_jobs?id=eq.${jobId}`, undefined, repr)));
  check('alice can fail her own not-yet-started job', ((await alice('PATCH', `/rest/v1/loan_jobs?id=eq.${jobId}&status=eq.uploaded`, { status: 'error', error_message: 'probe' }, repr)).json || []).length === 1);
  check('...and only once: it is no longer editable afterwards', unaffected(await alice('PATCH', `/rest/v1/loan_jobs?id=eq.${jobId}`, { status: 'error', error_message: 'again' }, repr)));
  check("the job is still there and still Bank A's after all of that", (await alice('GET', `/rest/v1/loan_jobs?id=eq.${jobId}&select=org_id,status`)).json?.[0]?.org_id === orgA.id);

  // ---- storage: what the upload flow needs --------------------------------------------
  say('\nstorage');
  const job2 = crypto.randomUUID();
  const aPath = `${orgA.id}/inputs/${job2}/probe (1).pdf`;
  const s1 = await sign(alice, aPath);
  check('alice can get a signed upload URL for her own inputs folder', s1.status === 200 && typeof s1.json?.url === 'string' && /[?&]token=/.test(s1.json.url), 'HTTP ' + s1.status);
  if (s1.status === 200 && s1.json?.url) {
    const url = urlOf(s1);
    const pre = await fetch(url, { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'PUT' } });
    const acao = pre.headers.get('access-control-allow-origin');
    check('CORS: a page on another origin may PUT to a signed URL', pre.status < 300 && (acao === '*' || acao === ORIGIN) && /PUT|\*/i.test(pre.headers.get('access-control-allow-methods') || ''), `HTTP ${pre.status}, allow-origin=${acao}`);
    const size = 8 * 1024 * 1024;
    const bytes = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(size - 9, 0x20)]);
    const up = await put(url, bytes, 'probe (1).pdf', { Origin: ORIGIN });
    check('the 8 MiB file uploads with the token alone (no apikey / Authorization)', up.status === 200, 'HTTP ' + up.status);
    if (up.status === 200) created.objects.push(aPath);
    const upAcao = up.headers.get('access-control-allow-origin');
    check('the upload response is readable cross-origin (else a browser reports a network error although the file arrived)', up.status !== 200 || upAcao === '*' || upAcao === ORIGIN, 'allow-origin=' + upAcao);
    const l = await alice('POST', `/storage/v1/object/list/${BUCKET}`, { prefix: `${orgA.id}/inputs/${job2}`, limit: 100, offset: 0 });
    check('listing shows the file with metadata.size equal to the bytes sent (job creation compares it)', l.json?.some((o) => o.name === 'probe (1).pdf' && o.metadata?.size === size), 'HTTP ' + l.status);
    const dl = await alice('GET', `/storage/v1/object/${BUCKET}/${enc(aPath)}`);
    check('alice can read her file back', dl.status === 200);
    check("bob sees nothing in Bank A's folder", ((await bob('POST', `/storage/v1/object/list/${BUCKET}`, { prefix: `${orgA.id}/inputs/${job2}`, limit: 100, offset: 0 })).json || []).length === 0);
    check("bob cannot read Bank A's file", denied(await bob('GET', `/storage/v1/object/${BUCKET}/${enc(aPath)}`)));
    const again = await put(url, Buffer.from('%PDF-1.4\nagain'), 'probe (1).pdf');
    check('a signed URL cannot be used twice to overwrite a document', again.status >= 400, 'HTTP ' + again.status);
    check('alice cannot delete an uploaded document', (await alice('DELETE', `/storage/v1/object/${BUCKET}`, { prefixes: [aPath] })).status >= 400 || (await alice('GET', `/storage/v1/object/${BUCKET}/${enc(aPath)}`)).status === 200);
    check('the stored file is unchanged after all of that', (await alice('GET', `/storage/v1/object/${BUCKET}/${enc(aPath)}`)).status === 200 && (await alice('POST', `/storage/v1/object/list/${BUCKET}`, { prefix: `${orgA.id}/inputs/${job2}`, limit: 100, offset: 0 })).json?.[0]?.metadata?.size === size);
  }
  check("alice cannot get an upload URL into Bank B's folder", denied(await sign(alice, `${orgB.id}/inputs/${job2}/x.pdf`)));
  check('alice cannot get an upload URL into her own outputs/ folder', denied(await sign(alice, `${orgA.id}/outputs/${job2}.pdf`)));
  check('alice cannot get an upload URL to the bucket root or the legacy area', denied(await sign(alice, 'x.pdf')) && denied(await sign(alice, `frontend-uploads/${job2}/x.pdf`)));
  check('alice cannot ask for an overwritable (upsert) upload URL', denied(await sign(alice, `${orgA.id}/inputs/${job2}/upsert.pdf`, { 'x-upsert': 'true' })));
  check('an account with no organization cannot get any upload URL', denied(await sign(carol, aPath.replace('probe (1)', 'carol'))));
  // Signed URLs are not the only way in: a user can also call the standard upload endpoint with their own token.
  const direct = await http('POST', `${BASE}/storage/v1/object/${BUCKET}/${enc(orgB.id + '/inputs/' + job2 + '/direct.pdf')}`, { headers: { apikey: ANON, Authorization: 'Bearer ' + aliceToken, 'content-type': 'application/pdf' }, raw: Buffer.from('%PDF-1.4\ndirect') });
  if (direct.status < 300) created.objects.push(`${orgB.id}/inputs/${job2}/direct.pdf`);
  check("a direct upload with alice's token into Bank B's folder is refused too", denied(direct), 'HTTP ' + direct.status);

  // outputs are written by n8n (service_role) and readable only by the owning organization
  const outPath = `${orgA.id}/outputs/${job2}.pdf`;
  const outUp = await http('POST', `${BASE}/storage/v1/object/${BUCKET}/${enc(outPath)}`, { headers: { apikey: SERVICE, Authorization: 'Bearer ' + SERVICE, 'content-type': 'application/pdf', 'x-upsert': 'true' }, raw: Buffer.from('%PDF-1.4\nprobe memo') });
  if (outUp.status < 300) created.objects.push(outPath);
  check("n8n's output (written with service_role) is readable by its own organization", outUp.status < 300 && (await alice('GET', `/storage/v1/object/${BUCKET}/${enc(outPath)}`)).status === 200, 'upload HTTP ' + outUp.status);
  check('...and by no other organization', denied(await bob('GET', `/storage/v1/object/${BUCKET}/${enc(outPath)}`)));
  check('the bucket is private: the public URL of a file serves nothing', (await http('GET', `${BASE}/storage/v1/object/public/${BUCKET}/${enc(aPath)}`)).status >= 400);
}

try {
  await run();
} catch (e) {
  results.push(false);
  say('  FAIL probe error: ' + (e.cause?.code || '') + ' ' + e.message);
} finally {
  try {
    if (created.objects.length) await svc('DELETE', `/storage/v1/object/${BUCKET}`, { prefixes: created.objects });
    if (created.orgs.length) await svc('DELETE', `/rest/v1/loan_jobs?org_id=in.(${created.orgs.join(',')})`);
    for (const id of created.users) await svc('DELETE', '/auth/v1/admin/users/' + id); // profiles go with them (ON DELETE CASCADE)
    if (created.orgs.length) await svc('DELETE', `/rest/v1/organizations?id=in.(${created.orgs.join(',')})`);
    if (created.orgs.length) {
      const left = await svc('GET', `/rest/v1/organizations?id=in.(${created.orgs.join(',')})&select=id`);
      say(left.status === 200 && left.json.length === 0 ? '  ok   cleanup: every throwaway record removed' : '  warn cleanup incomplete: remove organizations named "Probe Bank A/B" (slug probe-*-' + tag + ') and users probe-*-' + tag + '@example.invalid by hand');
    }
  } catch (e) {
    say('  warn cleanup could not complete (' + (e.cause?.code || e.message) + '): remove records tagged ' + tag + ' by hand');
  }
}

const failed = results.filter((x) => !x).length;
say(failed ? `\n${failed} check(s) FAILED: do not put real borrower data on this project until they pass` : `\nall ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
