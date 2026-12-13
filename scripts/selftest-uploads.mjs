/*
 * Offline test of the frontend Lambda: sign-in, sessions, tenancy and the
 * presigned-upload flow.
 *
 * Runs the REAL handler (frontend/index.mjs) against an in-process mock of
 * Supabase Auth/Storage/REST and the n8n webhook (scripts/mock-backend.mjs) over
 * real HTTP. No network, no credentials.
 *
 *     node scripts/selftest-uploads.mjs
 *
 * What this proves: the Lambda's own logic (cookie handling, token refresh,
 * acting as the signed-in user, tickets, verification, status handling). What it
 * does NOT prove: that Supabase enforces tenant isolation. That is the job of
 * scripts/selftest-rls.mjs (the policies, on a real Postgres engine) and
 * scripts/probe-tenant-isolation.mjs (a real project). The mock only emulates
 * the rules; do not read a pass here as evidence about Supabase.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHmac } from 'node:crypto';
import { createMock, DEMO, MOCK_ANON_KEY, MOCK_DRAFT_MEMO, MOCK_WEBHOOK_SECRET } from './mock-backend.mjs';

const mockServer = createMock();
const { base: MOCK } = await mockServer.listen(0);

process.env.SUPABASE_URL = MOCK;
process.env.SUPABASE_ANON_KEY = MOCK_ANON_KEY;
process.env.N8N_WEBHOOK_URL = MOCK + '/webhook/loan-job';
process.env.N8N_WEBHOOK_SECRET = MOCK_WEBHOOK_SECRET;
process.env.UPLOAD_TICKET_SECRET = 'selftest-ticket-secret-not-real';
delete process.env.SUPABASE_SERVICE_ROLE_KEY; // the Lambda must work without it
delete process.env.SUPABASE_PUBLIC_URL; // set per-test where it matters
process.env.LOG_LEVEL = 'silent'; // structured logs are asserted in selftest-server.mjs

// Dynamic import, after the env is set: index.mjs reads its config at module load.
const INDEX_PATH = new URL('../frontend/index.mjs', import.meta.url);
const { handler } = await import(INDEX_PATH.href);

const HOST = 'app.example';
const mock = async (path, method = 'GET', body) => (await fetch(MOCK + path, { method, body: body ? JSON.stringify(body) : undefined })).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A browser, more or less: keeps cookies, honours Set-Cookie (including Max-Age=0), sends them back.
function browser(h = handler) {
  const jar = new Map();
  const b = {
    jar,
    async call(method, path, { body, origin, cookies } = {}) {
      const sent = cookies || [...jar].map(([k, v]) => k + '=' + v);
      const r = await h({
        rawPath: path, requestContext: { http: { method } },
        headers: { host: HOST, ...(origin ? { origin } : {}) }, cookies: sent,
        body: body === undefined ? undefined : JSON.stringify(body), isBase64Encoded: false,
      });
      for (const c of r.cookies || []) {
        const [k, v] = c.split(';')[0].split('=');
        if (/Max-Age=0/i.test(c)) jar.delete(k); else jar.set(k, v);
      }
      return { status: r.statusCode, body: r.body && !r.isBase64Encoded ? JSON.parse(r.body) : null, setCookie: r.cookies || [], headers: r.headers, raw: r };
    },
    async signIn(user) {
      const r = await b.call('POST', '/api/login', { body: { email: user.email, password: user.password } });
      assert.equal(r.status, 200, 'sign-in: ' + JSON.stringify(r.body));
      return r;
    },
  };
  return b;
}

const decodeTicket = (t) => JSON.parse(Buffer.from(t.split('.')[0], 'base64url').toString());
// A ticket signed exactly as index.mjs signs one, so tampering and expiry can be tested.
const forge = (payload) => {
  const b = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return b + '.' + createHmac('sha256', process.env.UPLOAD_TICKET_SECRET).update('upload-ticket:' + b).digest('base64url');
};
// What a browser does with a signed URL: multipart PUT of a File part, no credentials.
async function putFile(url, bytes, name = 'x.pdf') {
  const fd = new FormData();
  fd.append('cacheControl', '3600');
  fd.append('', new Blob([bytes], { type: 'application/pdf' }), name);
  return fetch(url, { method: 'PUT', body: fd });
}
const pdf = (n) => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(Math.max(0, n - 9), 0x20)]);
async function issue(client, files) {
  const r = await client.call('POST', '/api/uploads', { body: { files } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}
const signCalls = async () => (await mock('/__mock/state')).log.filter((l) => l.method === 'POST' && l.path.includes('/upload/sign/')).length;
async function fullJob(client, files) {
  const out = await issue(client, files);
  for (let i = 0; i < files.length; i++) assert.equal((await putFile(out.uploads[i].url, pdf(files[i].size), files[i].filename)).status, 200);
  const job = await client.call('POST', '/api/jobs', { body: { ticket: out.ticket } });
  assert.equal(job.status, 200, JSON.stringify(job.body));
  return { out, jobId: job.body.job_id };
}
async function waitDone(client, jobId) {
  for (let i = 0; i < 60; i++) {
    const g = await client.call('GET', '/api/jobs/' + jobId);
    if (g.body && g.body.status === 'done') return g;
    await sleep(100);
  }
  assert.fail('job never finished');
}

let failed = 0;
async function t(name, fn) {
  await mock('/__mock/reset', 'POST');
  try { await fn(); console.log('  ok  ', name); } catch (e) { failed++; console.log('  FAIL', name, '\n       ', e.message.split('\n')[0]); }
}

// =================================================================== authentication
console.log('authentication');

await t('the old shared-password login is gone: an email and password are required', async () => {
  const b = browser();
  assert.equal((await b.call('POST', '/api/login', { body: { password: 'the-old-shared-password' } })).status, 400);
  assert.equal((await b.call('POST', '/api/login', { body: { email: DEMO.alice.email } })).status, 400);
  assert.equal(b.jar.size, 0);
});

await t('wrong password and unknown user are indistinguishable, and set no cookie', async () => {
  const b = browser();
  const wrong = await b.call('POST', '/api/login', { body: { email: DEMO.alice.email, password: 'nope' } });
  const unknown = await b.call('POST', '/api/login', { body: { email: 'ghost@nowhere.test', password: 'nope' } });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(wrong.body, unknown.body);
  assert.equal(b.jar.size, 0);
});

await t('sign-in sets HttpOnly / Secure / SameSite=Strict cookies and never puts a token in the body', async () => {
  const b = browser();
  const r = await b.signIn(DEMO.alice);
  assert.equal(r.setCookie.length, 2);
  for (const c of r.setCookie) assert.match(c, /; HttpOnly; Secure; SameSite=Strict; Path=\//);
  assert.match(r.setCookie.find((c) => c.startsWith('sb-refresh-token=')), /Path=\/api;/, 'refresh cookie is only sent to /api');
  assert.ok(r.setCookie.some((c) => c.startsWith('sb-access-token=eyJ') || c.startsWith('sb-access-token=')), 'access token cookie');
  assert.deepEqual(r.body, { email: DEMO.alice.email, organization: { id: DEMO.orgA.id, name: 'Bank A' } });
  assert.ok(!/eyJ|access_token|refresh_token/.test(JSON.stringify(r.body)), 'no token reaches page scripts');
  assert.equal(r.headers['cache-control'], 'no-store');
});

await t('an account with no organization is refused, and its Supabase session is revoked', async () => {
  const b = browser();
  const r = await b.call('POST', '/api/login', { body: { email: DEMO.nobody.email, password: DEMO.nobody.password } });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /not assigned to an organization/);
  assert.equal(b.jar.size, 0);
  assert.equal((await mock('/__mock/state')).revokedSessions, 1);
});

await t('/api/me answers for a signed-in user only', async () => {
  const b = browser();
  assert.equal((await b.call('GET', '/api/me')).status, 401);
  await b.signIn(DEMO.alice);
  const me = await b.call('GET', '/api/me');
  assert.equal(me.status, 200);
  assert.deepEqual(me.body, { email: DEMO.alice.email, organization: { id: DEMO.orgA.id, name: 'Bank A' } });
  assert.equal((await browser().call('GET', '/api/me', { cookies: ['sb-access-token=garbage'] })).status, 401);
  assert.equal((await browser().call('GET', '/api/me', { cookies: ['session=an-old-shared-password-cookie'] })).status, 401);
  // a perfectly valid token is honoured only under its own cookie name
  assert.equal((await browser().call('GET', '/api/me', { cookies: ['session=' + b.jar.get('sb-access-token')] })).status, 401);
});

await t('every API route refuses a request with no session', async () => {
  const b = browser();
  for (const [m, p, body] of [['POST', '/api/uploads', { files: [] }], ['POST', '/api/jobs', { ticket: 'x' }], ['GET', '/api/jobs/' + DEMO.orgA.id], ['GET', '/api/jobs/' + DEMO.orgA.id + '/pdf'], ['GET', '/api/me']]) {
    assert.equal((await b.call(m, p, { body })).status, 401, m + ' ' + p);
  }
});

await t('an expired access token is refreshed transparently, and the refresh token rotates', async () => {
  // Short enough that every token is already inside the Lambda's 15 s refresh margin, long enough that the
  // mock never sees one expire between two requests of the same test (1 s made this test flaky).
  await mock('/__mock/config', 'POST', { tokenTtlSec: 5 });
  const b = browser();
  await b.signIn(DEMO.alice);
  const first = new Map(b.jar);
  const me = await b.call('GET', '/api/me');
  assert.equal(me.status, 200, 'request succeeded without asking the user to sign in again');
  assert.equal(me.setCookie.length, 2, 'fresh cookies handed back');
  assert.notEqual(b.jar.get('sb-refresh-token'), first.get('sb-refresh-token'), 'refresh token rotated');
  // replaying the used refresh token (e.g. a stolen copy) is refused and the cookies are cleared
  const replay = browser();
  const r = await replay.call('GET', '/api/me', { cookies: ['sb-access-token=' + first.get('sb-access-token'), 'sb-refresh-token=' + first.get('sb-refresh-token')] });
  assert.equal(r.status, 401);
  assert.ok(r.setCookie.length === 2 && r.setCookie.every((c) => /Max-Age=0/.test(c)), 'cookies cleared');
});

await t('an outage of the sign-in service does not sign anyone out', async () => {
  await mock('/__mock/config', 'POST', { tokenTtlSec: 5 });
  const b = browser();
  await b.signIn(DEMO.alice);
  await mock('/__mock/config', 'POST', { authDown: true });
  const r = await b.call('GET', '/api/me');
  assert.equal(r.status, 503);
  assert.equal(r.setCookie.length, 0, 'cookies left alone');
  await mock('/__mock/config', 'POST', { authDown: false });
  assert.equal((await b.call('GET', '/api/me')).status, 200, 'and the session still works once it is back');
});

await t('a token Supabase rejects signs the user out, even if it looks unexpired', async () => {
  const forgedPayload = Buffer.from(JSON.stringify({ sub: DEMO.alice.id, email: DEMO.alice.email, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  const b = browser();
  const r = await b.call('GET', '/api/me', { cookies: ['sb-access-token=eyJhbGciOiJIUzI1NiJ9.' + forgedPayload + '.forged-signature'] });
  assert.equal(r.status, 401);
  assert.ok(r.setCookie.length === 2 && r.setCookie.every((c) => /Max-Age=0/.test(c)));
});

await t('logout revokes the session at Supabase and clears the cookies; a refresh is then impossible', async () => {
  await mock('/__mock/config', 'POST', { tokenTtlSec: 5 });
  const b = browser();
  await b.signIn(DEMO.alice);
  const kept = [...b.jar].map(([k, v]) => k + '=' + v);
  const out = await b.call('POST', '/api/logout');
  assert.equal(out.status, 200);
  assert.ok(out.setCookie.every((c) => /Max-Age=0/.test(c)));
  assert.equal(b.jar.size, 0);
  assert.equal((await mock('/__mock/state')).revokedSessions, 1);
  assert.equal((await browser().call('GET', '/api/me', { cookies: kept })).status, 401, 'the old refresh token no longer works');
});

await t('an access token already issued outlives sign-out until it expires (JWTs are stateless): this is Supabase behaviour, not ours', async () => {
  const b = browser();
  await b.signIn(DEMO.alice);
  const kept = [...b.jar].map(([k, v]) => k + '=' + v);
  await b.call('POST', '/api/logout');
  const r = await browser().call('GET', '/api/me', { cookies: kept });
  assert.equal(r.status, 200, 'documented limit: keep the JWT expiry short in the Auth settings');
});

await t('cross-origin requests are refused before anything happens; same-origin ones pass', async () => {
  const b = browser();
  await b.signIn(DEMO.alice);
  const evil = await b.call('POST', '/api/uploads', { origin: 'https://evil.example', body: { files: [{ filename: 'a.pdf', size: 10 }] } });
  assert.equal(evil.status, 403);
  assert.equal(await signCalls(), 0);
  assert.equal((await b.call('POST', '/api/logout', { origin: 'https://evil.example' })).status, 403);
  assert.equal((await b.call('POST', '/api/uploads', { origin: 'https://' + HOST, body: { files: [{ filename: 'a.pdf', size: 10 }] } })).status, 200);
  assert.equal((await b.call('POST', '/api/uploads', { origin: 'null', body: { files: [{ filename: 'a.pdf', size: 10 }] } })).status, 403, 'a sandboxed page sends Origin: null');
});

await t('the Lambda neither holds nor uses the service_role key', async () => {
  const src = fs.readFileSync(INDEX_PATH, 'utf8');
  assert.ok(!/SERVICE_ROLE|service_role/i.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'no reference in code');
  const b = browser();
  await b.signIn(DEMO.alice);
  await fullJob(b, [{ filename: 'a.pdf', size: 5000 }]);
  assert.equal((await mock('/__mock/state')).rejectedApiKeys, 0, 'every Supabase call carried the anon key plus the user token');
});

// ==================================================================== tenancy
console.log('\ntenancy (through the Lambda; the isolation itself is enforced by the database)');

await t("uploads land in the user's own organization folder", async () => {
  const b = browser();
  await b.signIn(DEMO.alice);
  const out = await issue(b, [{ filename: 'a.pdf', size: 1000 }]);
  const tk = decodeTicket(out.ticket);
  assert.equal(tk.orgId, DEMO.orgA.id);
  assert.ok(out.uploads[0].url.includes(`/loan-documents/${DEMO.orgA.id}/inputs/${tk.jobId}/`), out.uploads[0].url);
  const bb = browser();
  await bb.signIn(DEMO.bob);
  assert.equal(decodeTicket((await issue(bb, [{ filename: 'a.pdf', size: 1000 }])).ticket).orgId, DEMO.orgB.id);
});

await t('an organization id sent by the client is ignored: the server takes it from the account', async () => {
  const b = browser(); await b.signIn(DEMO.alice);
  const r = await b.call('POST', '/api/uploads', {
    body: { files: [{ filename: 'a.pdf', size: 1000 }], orgId: DEMO.orgB.id, org_id: DEMO.orgB.id, organization: { id: DEMO.orgB.id }, sub: DEMO.bob.id },
  });
  assert.equal(r.status, 200);
  const tk = decodeTicket(r.body.ticket);
  assert.equal(tk.orgId, DEMO.orgA.id);
  assert.equal(tk.sub, DEMO.alice.id);
  assert.ok(!r.body.uploads[0].url.includes(DEMO.orgB.id));
});

await t("Bank B cannot read Bank A's job or its PDF, cannot redeem its ticket; Bank A can", async () => {
  await mock('/__mock/config', 'POST', { pipelineScale: 0.1 });
  const alice = browser(); await alice.signIn(DEMO.alice);
  const bob = browser(); await bob.signIn(DEMO.bob);
  const { out, jobId } = await fullJob(alice, [{ filename: 'a.pdf', size: 5000 }]);
  const done = await waitDone(alice, jobId);
  assert.equal(done.body.result.borrower, MOCK_DRAFT_MEMO.loan_summary.borrower_legal_name);
  assert.equal(done.body.output_doc_pdf_url, `/api/jobs/${jobId}/pdf`);

  const own = await alice.call('GET', `/api/jobs/${jobId}/pdf`);
  assert.equal(own.status, 200);
  assert.equal(own.raw.isBase64Encoded, true);
  assert.equal(Buffer.from(own.raw.body, 'base64').toString().slice(0, 8), '%PDF-1.4');
  assert.match(own.headers['content-disposition'], /^attachment/);
  assert.equal(own.headers['cache-control'], 'private, no-store');

  assert.equal((await bob.call('GET', `/api/jobs/${jobId}`)).status, 404, "another bank's job looks like it does not exist");
  assert.equal((await bob.call('GET', `/api/jobs/${jobId}/pdf`)).status, 404);
  const before = (await mock('/__mock/state')).jobs.length;
  const stolen = await bob.call('POST', '/api/jobs', { body: { ticket: out.ticket } });
  assert.equal(stolen.status, 400, "Alice's ticket is useless to Bob");
  assert.match(stolen.body.error, /Invalid upload session/, "refused by the ticket binding itself, before Storage is even asked");
  assert.equal((await mock('/__mock/state')).jobs.length, before);
  const swapped = forge({ ...decodeTicket(out.ticket), orgId: DEMO.orgB.id }).split('.')[0] + '.' + out.ticket.split('.')[1];
  assert.match((await bob.call('POST', '/api/jobs', { body: { ticket: swapped } })).body.error, /Invalid upload session/, 'editing the organization in a ticket breaks its signature');
});

await t("a ticket for another organization's folder is refused even when correctly signed for that organization but presented by the wrong user", async () => {
  const alice = browser(); await alice.signIn(DEMO.alice);
  const bob = browser(); await bob.signIn(DEMO.bob);
  const out = await issue(alice, [{ filename: 'a.pdf', size: 5000 }]);
  await putFile(out.uploads[0].url, pdf(5000));
  const t2 = forge({ ...decodeTicket(out.ticket), sub: DEMO.bob.id });            // re-addressed to Bob's user id
  const r2 = await bob.call('POST', '/api/jobs', { body: { ticket: t2 } });
  assert.equal(r2.status, 400);
  assert.match(r2.body.error, /Invalid upload session/, "organization mismatch: Bob's organization is not the ticket's");
  const t3 = forge({ ...decodeTicket(out.ticket), orgId: DEMO.orgB.id, sub: DEMO.bob.id }); // fully re-addressed to Bob
  const r = await bob.call('POST', '/api/jobs', { body: { ticket: t3 } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /did not finish uploading/, "passes the binding, but the files are not in Bank B's folder: the storage layer refuses");
  assert.equal((await mock('/__mock/state')).jobs.length, 0);
});

await t('a signed-in account with no organization cannot upload or read anything', async () => {
  const res = await (await fetch(MOCK + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: MOCK_ANON_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ email: DEMO.nobody.email, password: DEMO.nobody.password }) })).json();
  const b = browser();
  const cookies = ['sb-access-token=' + res.access_token];
  const up = await b.call('POST', '/api/uploads', { cookies, body: { files: [{ filename: 'a.pdf', size: 10 }] } });
  assert.equal(up.status, 403);
  assert.match(up.body.error, /not assigned to an organization/);
  assert.equal((await b.call('GET', '/api/me', { cookies })).status, 403);
  assert.equal(await signCalls(), 0);
});

// ================================================================= presigned uploads
console.log('\npresigned uploads');

await t('bad manifests are rejected before Storage is touched', async () => {
  const b = browser(); await b.signIn(DEMO.alice);
  const MiB = 1048576;
  const cases = [
    [[], /No files/],
    [Array.from({ length: 41 }, (_, i) => ({ filename: i + '.pdf', size: 10 })), /Too many files/],
    [[{ filename: 'a.docx', size: 10 }], /Only PDF files/],
    [[{ filename: 'a.pdf', size: 0 }], /is empty/],
    [[{ filename: 'a.pdf', size: 1.5 }], /needs \{ filename, size \}/],
    [[{ size: 10 }], /needs \{ filename, size \}/],
    [[{ filename: 'big.pdf', size: 23 * MiB }], /limit is 22\.0 MB per file/],
    [[{ filename: 'a.pdf', size: 12 * MiB }, { filename: 'b.pdf', size: 12 * MiB }], /total 24\.0 MB.*22\.0 MB/],
  ];
  for (const [files, re] of cases) {
    const r = await b.call('POST', '/api/uploads', { body: { files } });
    assert.equal(r.status, 400, JSON.stringify(files).slice(0, 80));
    assert.match(r.body.error, re);
  }
  assert.equal(await signCalls(), 0, 'no signing request should have been made');
});

await t('hostile and duplicate names become safe, unique paths under the job folder', async () => {
  const b = browser(); await b.signIn(DEMO.alice);
  const names = ['Q1 2023 (final).PDF', 'résumé.pdf', 'a/b\\c.pdf', 'dup.pdf', 'DUP.pdf', '../../etc/passwd.pdf', '.hidden.pdf', 'x%20y#z?.pdf'];
  const out = await issue(b, names.map((n) => ({ filename: n, size: 1000 })));
  const tk = decodeTicket(out.ticket);
  assert.deepEqual(out.uploads.map((u) => u.filename), names, 'response keeps request order and original names');
  const stored = tk.files.map((f) => f.name);
  assert.equal(new Set(stored.map((s) => s.toLowerCase())).size, stored.length, 'unique case-insensitively: ' + stored);
  for (const s of stored) assert.match(s, /^[A-Za-z0-9._ ()-]+\.pdf$/, s);
  assert.ok(stored.includes('Q1 2023 (final).pdf'), 'readable part kept, extension normalised: ' + stored);
  assert.ok(stored.includes('passwd.pdf'), 'path components stripped: ' + stored);
  assert.equal(stored.filter((s) => /^dup/i.test(s)).length, 2, 'dup.pdf and DUP.pdf both kept, under distinct names');
  for (const u of out.uploads) {
    assert.ok(u.url.startsWith(MOCK + `/storage/v1/object/upload/sign/loan-documents/${DEMO.orgA.id}/inputs/${tk.jobId}/`), u.url);
    assert.ok(new URL(u.url).searchParams.get('token'));
  }
  assert.ok(tk.exp > Date.now() + 119 * 60 * 1000 && tk.exp <= Date.now() + 2 * 3600 * 1000, 'ticket expires with the 2h signed URLs');
  assert.ok(!JSON.stringify(tk).includes('token='), 'the ticket must not carry upload tokens');
});

await t('happy path: >6 MB straight to Storage, then the job is created and the pipeline runs to done', async () => {
  await mock('/__mock/config', 'POST', { pipelineScale: 0.3 });
  const b = browser(); await b.signIn(DEMO.alice);
  const sizes = Array.from({ length: 15 }, (_, i) => 900_000 + i * 20_000); // ~14 MB, the shape of a real borrower set
  assert.ok(sizes.reduce((a, c) => a + c, 0) > 6 * 1048576);
  const files = sizes.map((size, i) => ({ filename: `Borrower Doc ${i + 1}.pdf`, size }));
  const out = await issue(b, files);
  for (let i = 0; i < files.length; i++) assert.equal((await putFile(out.uploads[i].url, pdf(files[i].size), files[i].filename)).status, 200);
  assert.equal((await mock('/__mock/state')).jobs.length, 0, 'no loan_jobs row before the job is submitted');
  const job = await b.call('POST', '/api/jobs', { body: { ticket: out.ticket } });
  assert.equal(job.status, 200, JSON.stringify(job.body));
  const { jobId, orgId } = decodeTicket(out.ticket);
  assert.equal(job.body.job_id, jobId);

  let st = await mock('/__mock/state');
  assert.equal(st.jobs.length, 1);
  assert.equal(st.jobs[0].status, 'uploaded');
  assert.equal(st.jobs[0].org_id, DEMO.orgA.id);
  assert.equal(st.jobs[0].created_by, DEMO.alice.id);
  assert.deepEqual(st.jobs[0].input_file_refs, files.map((f) => `${orgId}/inputs/${jobId}/${f.filename}`));
  assert.deepEqual(st.webhookCalls, [jobId]);
  const nonPut = st.log.filter((l) => l.method !== 'PUT').map((l) => l.bytes);
  assert.ok(nonPut.length >= 17 && Math.max(...nonPut) < 2000, 'every Lambda-originated call stays tiny; only the PUTs carry file bytes');

  const done = await waitDone(b, jobId);
  assert.equal(done.body.result.borrower, MOCK_DRAFT_MEMO.loan_summary.borrower_legal_name);
  assert.equal(done.body.output_doc_url, 'https://docs.example/mock');
  assert.equal(done.body.error_code, null, 'present and null-safe for a database predating the column, same as output_doc_url/output_doc_pdf_url');
  st = await mock('/__mock/state');
  assert.ok(st.maxPutBytes > 900_000);
  assert.equal(st.jobs[0].status, 'done');
});

// AI security / API abuse prevention (2026-09-22): the Lambda's own advisory
// pre-check against organizations.daily_job_limit -- rejects clearly before
// any Storage upload starts, once an organization's own count of today's jobs
// reaches its own cap. This proves only the Lambda's half: what actually stops
// a caller who skips /api/uploads and hits the n8n webhook directly is n8n's
// "Check Daily Usage" node (n8n/build-workflow.mjs), which this mock does not
// run -- see that node's own notes for why it, not this, is the real control.
await t("a per-organization daily job limit blocks new uploads once reached (Lambda's advisory pre-check)", async () => {
  const orgC = { id: 'cccccccc-0000-4000-8000-00000000000c', name: 'Bank C', dailyJobLimit: 2 };
  const carol = { id: 'cccccccc-0000-4000-8000-000000000001', email: 'carol@bankc.test', password: 'demo-password' };
  await mock('/__mock/seed', 'POST', { orgs: [orgC], users: [{ ...carol, orgId: orgC.id }] });
  const b = browser(); await b.signIn(carol);

  // Under the limit: both allowed, same as any other organization.
  await fullJob(b, [{ filename: 'a.pdf', size: 1000 }]);
  await fullJob(b, [{ filename: 'b.pdf', size: 1000 }]);
  assert.equal((await mock('/__mock/state')).jobs.filter((j) => j.org_id === orgC.id).length, 2);

  // At the limit: refused before Storage is touched -- no signed URL issued,
  // no loan_jobs row created (this is a pure read-only pre-check).
  const signsBefore = await signCalls();
  const r = await b.call('POST', '/api/uploads', { body: { files: [{ filename: 'c.pdf', size: 1000 }] } });
  assert.equal(r.status, 429);
  assert.match(r.body.error, /daily limit of 2 loans? reached/i);
  assert.match(r.body.error, /Bank C/, 'names the organization, not just a number');
  assert.equal(r.body.error_code, 'daily_limit_reached', 'a stable code, not just prose -- the same one n8n\'s own "Check Daily Usage" writes to loan_jobs.error_code, so the future UI can check one field for both the pre-upload and post-job-creation cases');
  assert.equal(await signCalls(), signsBefore, 'no signed upload URL was issued once the org is at its cap');
  assert.equal((await mock('/__mock/state')).jobs.filter((j) => j.org_id === orgC.id).length, 2, 'no new loan_jobs row either');

  // A different organization's own count is unaffected by Bank C's cap.
  const alice = browser(); await alice.signIn(DEMO.alice);
  await fullJob(alice, [{ filename: 'unrelated.pdf', size: 1000 }]);
});

await t('a file that never arrived blocks the job (no row, no webhook)', async () => {
  const b = browser(); await b.signIn(DEMO.alice);
  const out = await issue(b, [{ filename: 'a.pdf', size: 5000 }, { filename: 'b.pdf', size: 5000 }]);
  assert.equal((await putFile(out.uploads[0].url, pdf(5000))).status, 200);
  const r = await b.call('POST', '/api/jobs', { body: { ticket: out.ticket } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /b\.pdf did not finish uploading/);
  const st = await mock('/__mock/state');
  assert.equal(st.jobs.length, 0);
  assert.deepEqual(st.webhookCalls, []);
});

await t('a file uploaded at a different size than declared blocks the job', async () => {
  const b = browser(); await b.signIn(DEMO.alice);
  const out = await issue(b, [{ filename: 'a.pdf', size: 5000 }]);
  assert.equal((await putFile(out.uploads[0].url, pdf(4000))).status, 200);
  const r = await b.call('POST', '/api/jobs', { body: { ticket: out.ticket } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /a\.pdf was not uploaded completely/);
  assert.equal((await mock('/__mock/state')).jobs.length, 0);
});

await t('tampered, forged, expired and wrong-purpose tickets are all rejected', async () => {
  const b = browser(); await b.signIn(DEMO.alice);
  const out = await issue(b, [{ filename: 'a.pdf', size: 5000 }]);
  await putFile(out.uploads[0].url, pdf(5000));
  const [body, sig] = out.ticket.split('.');
  const swapped = Buffer.from(JSON.stringify({ ...decodeTicket(out.ticket), jobId: '00000000-0000-4000-8000-000000000000' })).toString('base64url');
  const bad = [
    swapped + '.' + sig,                      // payload changed, old signature
    body + '.' + sig.slice(0, -2) + (sig.endsWith('AA') ? 'BB' : 'AA'), // signature altered
    body,                                     // no signature
    'garbage',
    b.jar.get('sb-access-token'),             // a session token is not a ticket
  ];
  for (const x of bad) {
    const r = await b.call('POST', '/api/jobs', { body: { ticket: x } });
    assert.equal(r.status, 400, String(x).slice(0, 20));
    assert.match(r.body.error, /Invalid upload session/);
  }
  const expired = await b.call('POST', '/api/jobs', { body: { ticket: forge({ ...decodeTicket(out.ticket), exp: Date.now() - 1000 }) } });
  assert.equal(expired.status, 400);
  assert.match(expired.body.error, /expired/);
  assert.equal((await browser().call('GET', '/api/me', { cookies: ['sb-access-token=' + out.ticket] })).status, 401, 'a ticket must not authenticate a session');
  assert.equal((await mock('/__mock/state')).jobs.length, 0);
  // Even a validly signed ticket for a job with no uploads is stopped by the Storage check.
  const empty = forge({ jobId: '11111111-1111-4111-8111-111111111111', orgId: DEMO.orgA.id, sub: DEMO.alice.id, exp: Date.now() + 60000, files: [{ name: 'a.pdf', size: 1 }] });
  assert.equal((await b.call('POST', '/api/jobs', { body: { ticket: empty } })).status, 400);
});

await t('submitting the same ticket twice returns the same job and starts one run', async () => {
  const b = browser(); await b.signIn(DEMO.alice);
  const out = await issue(b, [{ filename: 'a.pdf', size: 5000 }]);
  await putFile(out.uploads[0].url, pdf(5000));
  const a = await b.call('POST', '/api/jobs', { body: { ticket: out.ticket } });
  const c = await b.call('POST', '/api/jobs', { body: { ticket: out.ticket } });
  assert.equal(a.status, 200);
  assert.equal(c.status, 200);
  assert.equal(a.body.job_id, c.body.job_id);
  const st = await mock('/__mock/state');
  assert.equal(st.jobs.length, 1);
  assert.equal(st.webhookCalls.length, 1, 'webhook fired exactly once');
});

await t('webhook failure marks the row error (not left at uploaded) and returns 502', async () => {
  await mock('/__mock/config', 'POST', { webhook: '500' });
  const b = browser(); await b.signIn(DEMO.alice);
  const out = await issue(b, [{ filename: 'a.pdf', size: 5000 }]);
  await putFile(out.uploads[0].url, pdf(5000));
  const r = await b.call('POST', '/api/jobs', { body: { ticket: out.ticket } });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /Could not start processing\. Please try again\. \(reference /);
  assert.ok(!/HTTP 500|webhook/i.test(r.body.error), 'upstream details stay in the server log (SBA-L4): ' + r.body.error);
  const g = await b.call('GET', '/api/jobs/' + decodeTicket(out.ticket).jobId);
  assert.equal(g.body.status, 'error');
  assert.match(g.body.error_message, /Could not start processing/);
  assert.ok(!/HTTP 500/.test(g.body.error_message), 'the stored message is generic too');
});

await t('webhook failure never clobbers a job n8n already picked up', async () => {
  await mock('/__mock/config', 'POST', { webhook: 'flip-then-500' });
  const b = browser(); await b.signIn(DEMO.alice);
  const out = await issue(b, [{ filename: 'a.pdf', size: 5000 }]);
  await putFile(out.uploads[0].url, pdf(5000));
  const r = await b.call('POST', '/api/jobs', { body: { ticket: out.ticket } });
  assert.equal(r.status, 502);
  const g = await b.call('GET', '/api/jobs/' + decodeTicket(out.ticket).jobId);
  assert.equal(g.body.status, 'extracting', 'the error update is only allowed while the job is still uploaded');
  assert.equal(g.body.error_message, null);
});

await t('a signed URL writes one path once: never elsewhere, never twice (documents cannot be overwritten)', async () => {
  const b = browser(); await b.signIn(DEMO.alice);
  const out = await issue(b, [{ filename: 'a.pdf', size: 5000 }, { filename: 'b.pdf', size: 5000 }]);
  const other = new URL(out.uploads[0].url);
  other.pathname = other.pathname.replace('a.pdf', 'evil.pdf');
  assert.equal((await putFile(other, pdf(10))).status, 403, 'the token for a.pdf must not write evil.pdf');
  assert.equal((await putFile(out.uploads[0].url, pdf(5000))).status, 200);
  const again = await putFile(out.uploads[0].url, pdf(10));
  assert.equal(again.status, 400);
  assert.match((await again.json()).message, /already exists/, 'a second PUT is refused, not applied');
  assert.equal((await mock('/__mock/state')).objects.find((o) => o.key.endsWith('/a.pdf')).size, 5000, 'the stored file is unchanged');
});

await t('Storage failures surface as 502 and issue no ticket', async () => {
  await mock('/__mock/config', 'POST', { failSign: true });
  const b = browser(); await b.signIn(DEMO.alice);
  let r = await b.call('POST', '/api/uploads', { body: { files: [{ filename: 'a.pdf', size: 10 }] } });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /^Could not prepare the upload\. Please try again\. \(reference [^)]+\)$/, 'generic message with a reference only (SBA-L4)');
  assert.ok(r.body.request_id);
  assert.ok(!r.body.ticket);
  await mock('/__mock/config', 'POST', { failSign: false });
  const out = await issue(b, [{ filename: 'a.pdf', size: 10 }]);
  await mock('/__mock/config', 'POST', { failList: true });
  r = await b.call('POST', '/api/jobs', { body: { ticket: out.ticket } });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /Could not verify/);
  assert.equal((await mock('/__mock/state')).jobs.length, 0);
});

await t('a file that is not a PDF (by content) blocks the job, whatever its name (SBA-L6)', async () => {
  const b = browser(); await b.signIn(DEMO.alice);
  const out = await issue(b, [{ filename: 'a.pdf', size: 3000 }]);
  const zip = Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(2996, 0x20)]);
  assert.equal((await putFile(out.uploads[0].url, zip)).status, 200);
  const r = await b.call('POST', '/api/jobs', { body: { ticket: out.ticket } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /a\.pdf is not a PDF file/);
  const st = await mock('/__mock/state');
  assert.equal(st.jobs.length, 0);
  assert.deepEqual(st.webhookCalls, []);
});

await t('a file whose size Storage does not report fails closed (SBA-L6)', async () => {
  const b = browser(); await b.signIn(DEMO.alice);
  const out = await issue(b, [{ filename: 'a.pdf', size: 3000 }]);
  await putFile(out.uploads[0].url, pdf(3000));
  await mock('/__mock/config', 'POST', { omitListSize: true });
  const r = await b.call('POST', '/api/jobs', { body: { ticket: out.ticket } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /could not be verified/);
  assert.equal((await mock('/__mock/state')).jobs.length, 0);
});

await t('a job left at extracting/drafting past JOB_STALL_MINUTES is reported as stalled, without changing it (SBA-M5)', async () => {
  await mock('/__mock/config', 'POST', { pipelineScale: 1 });
  const b = browser(); await b.signIn(DEMO.alice);
  const { jobId } = await fullJob(b, [{ filename: 'a.pdf', size: 3000 }]);
  const first = await b.call('GET', '/api/jobs/' + jobId);
  assert.equal(first.body.stalled, false, 'a fresh job is not stalled');
  assert.equal(first.body.stalled_after_minutes, 45, 'default threshold');
  process.env.JOB_STALL_MINUTES = '0.002'; // 120 ms
  try {
    const { handler: quick } = await import(INDEX_PATH.href + '?stall');
    const q = browser(quick); await q.signIn(DEMO.alice);
    let g;
    for (let i = 0; i < 40; i++) { g = await q.call('GET', '/api/jobs/' + jobId); if (g.body.status === 'extracting') break; await sleep(50); }
    assert.equal(g.body.status, 'extracting');
    await sleep(200);
    g = await q.call('GET', '/api/jobs/' + jobId);
    assert.equal(g.body.stalled, true, 'extracting longer than the threshold');
    assert.equal(g.body.status, 'extracting', 'reporting only: the status is unchanged');
    const done = await waitDone(q, jobId);
    assert.equal(done.body.stalled, false, 'a finished job is never stalled');
  } finally {
    delete process.env.JOB_STALL_MINUTES;
  }
});

await t('a pre-presign client (base64 body) is told to refresh, and nothing is stored', async () => {
  const b = browser(); await b.signIn(DEMO.alice);
  const r = await b.call('POST', '/api/jobs', { body: { files: [{ filename: 'a.pdf', base64: 'JVBERg==' }] } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /out of date/);
  const st = await mock('/__mock/state');
  assert.equal(st.objects.length, 0);
  assert.equal(st.jobs.length, 0);
});

await t('signed upload URLs use SUPABASE_PUBLIC_URL when set (a browser cannot reach an internal Docker hostname), SUPABASE_URL otherwise', async () => {
  const d = browser(); await d.signIn(DEMO.alice);
  const def = await issue(d, [{ filename: 'a.pdf', size: 10 }]);
  assert.ok(def.uploads[0].url.startsWith(MOCK + '/storage/v1/object/upload/sign/loan-documents/'), def.uploads[0].url);

  process.env.SUPABASE_PUBLIC_URL = 'https://supabase.public.example';
  try {
    // A second module instance: index.mjs reads its config at load.
    const { handler: pub } = await import(INDEX_PATH.href + '?public-url');
    const b = browser(pub); await b.signIn(DEMO.alice);
    const out = await issue(b, [{ filename: 'a.pdf', size: 10 }, { filename: 'b.pdf', size: 10 }]);
    for (const u of out.uploads) assert.ok(u.url.startsWith('https://supabase.public.example/storage/v1/object/upload/sign/loan-documents/'), u.url);
    // Everything server-to-server still goes to SUPABASE_URL: the ticket redeems against the mock as usual.
    for (let i = 0; i < out.uploads.length; i++) {
      const internal = out.uploads[i].url.replace('https://supabase.public.example', MOCK);
      assert.equal((await putFile(internal, pdf(10))).status, 200);
    }
    assert.equal((await b.call('POST', '/api/jobs', { body: { ticket: out.ticket } })).status, 200);
  } finally {
    delete process.env.SUPABASE_PUBLIC_URL;
  }
});

// =================================================================== human review
console.log('\nhuman review of the draft');

async function finishedJob(client) {
  await mock('/__mock/config', 'POST', { pipelineScale: 0.1 });
  const { jobId } = await fullJob(client, [{ filename: 'a.pdf', size: 5000 }]);
  const done = await waitDone(client, jobId);
  return { jobId, done, packet: done.body.review_packet };
}
const acceptAll = (packet, extra = {}) => ({
  outcome: 'draft_accepted', acknowledged_flags: packet.review_requirements.required_acknowledgements,
  attestation: true, packet_fingerprint: packet.fingerprint, notes: 'Checked flagged items against the PFS and returns.', ...extra,
});

await t('a finished job carries a review packet with evidence and flags, and no credit decision', async () => {
  const alice = browser(); await alice.signIn(DEMO.alice);
  const { done, packet } = await finishedJob(alice);
  assert.ok(packet, 'review_packet present');
  assert.equal(packet.automated_credit_decision, null);
  assert.equal(packet.status, 'draft_pending_human_review');
  assert.ok(packet.evidence.length > 10 && packet.flags.length > 0);
  assert.equal(packet.evidence.find((e) => e.id === 'financial_analysis.dscr_minimum_required').threshold_status, 'illustrative_default', 'threshold provenance loaded from config');
  assert.equal(done.body.review, null, 'nothing reviewed yet');
});

await t('accepting without acknowledging every flag is refused and nothing is stored', async () => {
  const alice = browser(); await alice.signIn(DEMO.alice);
  const { jobId, packet } = await finishedJob(alice);
  const r = await alice.call('POST', `/api/jobs/${jobId}/review`, { body: { outcome: 'draft_accepted', acknowledged_flags: [], attestation: true } });
  assert.equal(r.status, 400);
  assert.ok(r.body.errors.some((e) => /acknowledgement/.test(e)), JSON.stringify(r.body));
  assert.ok(packet.review_requirements.required_acknowledgements.length > 0);
  assert.equal((await mock('/__mock/state')).reviews.length, 0);
});

await t('a complete review is recorded; the reviewer identity comes from the session, not the request', async () => {
  const alice = browser(); await alice.signIn(DEMO.alice);
  const { jobId, packet } = await finishedJob(alice);
  const r = await alice.call('POST', `/api/jobs/${jobId}/review`, { body: acceptAll(packet, { reviewed_by: DEMO.bob.id, created_at: '2000-01-01' }) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.review.outcome, 'draft_accepted');
  assert.equal(r.body.review.reviewed_by_you, true);
  assert.equal(r.body.review.stale, false);
  const stored = (await mock('/__mock/state')).reviews;
  assert.equal(stored.length, 1);
  assert.equal(stored[0].reviewed_by, DEMO.alice.id, 'forged reviewed_by ignored');
  assert.notEqual(stored[0].created_at, '2000-01-01', 'forged timestamp ignored');
  const again = await alice.call('GET', `/api/jobs/${jobId}`);
  assert.equal(again.body.review.outcome, 'draft_accepted', 'the job now shows its review');
});

await t('a credit decision is not a review outcome', async () => {
  const alice = browser(); await alice.signIn(DEMO.alice);
  const { jobId, packet } = await finishedJob(alice);
  const r = await alice.call('POST', `/api/jobs/${jobId}/review`, { body: acceptAll(packet, { outcome: 'approve_loan' }) });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /outcome must be one of/);
});

await t('requesting changes needs a reason but no acknowledgements', async () => {
  const alice = browser(); await alice.signIn(DEMO.alice);
  const { jobId, packet } = await finishedJob(alice);
  const fp = packet.fingerprint;
  assert.equal((await alice.call('POST', `/api/jobs/${jobId}/review`, { body: { outcome: 'changes_requested', notes: 'no', packet_fingerprint: fp } })).status, 400);
  const noFp = await alice.call('POST', `/api/jobs/${jobId}/review`, { body: { outcome: 'changes_requested', notes: 'Confirm months covered in the 2025 return.' } });
  assert.equal(noFp.status, 400, 'the packet fingerprint is required');
  assert.match(noFp.body.error, /packet_fingerprint is required/);
  const ok = await alice.call('POST', `/api/jobs/${jobId}/review`, { body: { outcome: 'changes_requested', notes: 'Confirm months covered in the 2025 return.', packet_fingerprint: fp } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.match((await mock('/__mock/state')).reviews[0].packet_fingerprint, /^[0-9a-f]{64}$/, 'a SHA-256 fingerprint is stored');
});

await t("another bank cannot review a job, or see that it exists", async () => {
  const alice = browser(); await alice.signIn(DEMO.alice);
  const bob = browser(); await bob.signIn(DEMO.bob);
  const { jobId, packet } = await finishedJob(alice);
  assert.equal((await bob.call('POST', `/api/jobs/${jobId}/review`, { body: acceptAll(packet) })).status, 404);
  assert.equal((await mock('/__mock/state')).reviews.length, 0);
});

await t('an unfinished draft cannot be reviewed; bad ids and bad bodies are refused', async () => {
  const alice = browser(); await alice.signIn(DEMO.alice);
  const { jobId } = await fullJob(alice, [{ filename: 'a.pdf', size: 5000 }]);
  assert.equal((await alice.call('POST', `/api/jobs/${jobId}/review`, { body: { outcome: 'changes_requested', notes: 'Too early to review.' } })).status, 409);
  assert.equal((await alice.call('POST', '/api/jobs/not-a-uuid/review', { body: {} })).status, 404);
  assert.equal((await alice.call('POST', `/api/jobs/${jobId}/review`, { body: ['not', 'an', 'object'] })).status, 400);
});

await t('a review from another origin is refused (CSRF) and an anonymous one needs a session', async () => {
  const alice = browser(); await alice.signIn(DEMO.alice);
  const { jobId, packet } = await finishedJob(alice);
  assert.equal((await alice.call('POST', `/api/jobs/${jobId}/review`, { body: acceptAll(packet), origin: 'https://evil.example' })).status, 403);
  assert.equal((await browser().call('POST', `/api/jobs/${jobId}/review`, { body: acceptAll(packet) })).status, 401);
  assert.equal((await mock('/__mock/state')).reviews.length, 0);
});

await mockServer.close();
console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
