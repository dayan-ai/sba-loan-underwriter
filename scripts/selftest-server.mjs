/*
 * Offline test of the Express host (frontend/server/server.mjs): that it
 * carries requests and responses between HTTP and the handler faithfully --
 * cookies, bodies, status codes, headers, binary downloads, size limits.
 * What the handler itself decides is scripts/selftest-uploads.mjs's job.
 *
 *     (cd frontend/server && npm ci)     # once, for Express
 *     node scripts/selftest-server.mjs
 *
 * Real HTTP end to end, against the in-process mock (scripts/mock-backend.mjs).
 * No network, no credentials.
 */
import assert from 'node:assert/strict';
import { createMock, DEMO, MOCK_ANON_KEY, MOCK_WEBHOOK_SECRET } from './mock-backend.mjs';

const mockServer = createMock();
const { base: MOCK } = await mockServer.listen(0);

const APP_ORIGIN = 'https://app.test';
// Explicit values, so nothing from the repository .env (loaded by server.mjs) can leak in.
process.env.SUPABASE_URL = MOCK;
process.env.SUPABASE_PUBLIC_URL = MOCK;
process.env.SUPABASE_ANON_KEY = MOCK_ANON_KEY;
process.env.N8N_WEBHOOK_URL = MOCK + '/webhook/loan-job';
process.env.N8N_WEBHOOK_SECRET = MOCK_WEBHOOK_SECRET;
process.env.UPLOAD_TICKET_SECRET = 'selftest-ticket-secret-not-real-0123456789';
process.env.LOG_LEVEL = 'info';

// Structured log lines (one JSON object each) are captured for assertions
// instead of printed; everything else passes through.
const logLines = [];
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => {
    const text = String(chunk);
    if (text.startsWith('{"ts":')) { logLines.push(JSON.parse(text)); return true; }
    return write(chunk, ...rest);
  };
}
process.env.ALLOWED_ORIGIN = APP_ORIGIN;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

let createApp;
try {
  ({ createApp } = await import('../frontend/server/server.mjs'));
} catch (e) {
  if (e.code === 'ERR_MODULE_NOT_FOUND' && /express/.test(e.message)) {
    console.error('Express is not installed: run `npm ci` in frontend/server first.');
    process.exit(1);
  }
  throw e;
}

const server = createApp().listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = 'http://127.0.0.1:' + server.address().port;

const mock = async (path, method = 'GET', body) => (await fetch(MOCK + path, { method, body: body ? JSON.stringify(body) : undefined })).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookieHeader = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

async function api(method, path, { json, raw, origin = APP_ORIGIN, cookie } = {}) {
  return fetch(BASE + path, {
    method,
    headers: { ...(origin ? { origin } : {}), ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}) },
    body: json ? JSON.stringify(json) : raw,
  });
}
async function signIn() {
  const r = await api('POST', '/api/login', { json: { email: DEMO.alice.email, password: DEMO.alice.password } });
  assert.equal(r.status, 200);
  return cookieHeader(r);
}

let failed = 0;
async function t(name, fn) {
  await mock('/__mock/reset', 'POST');
  try { await fn(); console.log('  ok  ', name); } catch (e) { failed++; console.log('  FAIL', name, '\n       ', e.message.split('\n')[0]); }
}

console.log('express host');

await t('/healthz answers without touching the handler or Supabase', async () => {
  const r = await fetch(BASE + '/healthz');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
});

await t('anything outside /api is a JSON 404, and Express does not advertise itself', async () => {
  const r = await fetch(BASE + '/');
  assert.equal(r.status, 404);
  assert.deepEqual(await r.json(), { error: 'Not found.' });
  assert.equal(r.headers.get('x-powered-by'), null);
});

await t('sign-in: status, JSON body and BOTH session cookies arrive as separate Set-Cookie headers', async () => {
  const r = await api('POST', '/api/login', { json: { email: DEMO.alice.email, password: DEMO.alice.password } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await r.json(), { email: DEMO.alice.email, organization: { id: DEMO.orgA.id, name: 'Bank A' } });
  const set = r.headers.getSetCookie();
  assert.equal(set.length, 2, JSON.stringify(set));
  assert.ok(set.some((c) => c.startsWith('sb-access-token=') && /HttpOnly; Secure; SameSite=Strict; Path=\//.test(c)));
  assert.ok(set.some((c) => c.startsWith('sb-refresh-token=') && /Path=\/api;/.test(c)));
});

await t('a wrong password is a 401 with no cookie', async () => {
  const r = await api('POST', '/api/login', { json: { email: DEMO.alice.email, password: 'nope' } });
  assert.equal(r.status, 401);
  assert.equal(r.headers.getSetCookie().length, 0);
});

await t('cookies sent by the browser reach the handler; the query string does not change the route', async () => {
  const cookie = await signIn();
  const r = await api('GET', '/api/me?cache-bust=1', { cookie });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).email, DEMO.alice.email);
  assert.equal((await api('GET', '/api/me')).status, 401, 'no cookie, no session');
});

await t('the Origin header reaches the handler: a cross-origin state change is refused', async () => {
  const r = await api('POST', '/api/login', { json: { email: DEMO.alice.email, password: DEMO.alice.password }, origin: 'https://evil.test' });
  assert.equal(r.status, 403);
  assert.equal(r.headers.getSetCookie().length, 0);
});

await t('bodies over 6 MB are refused with a JSON 413 before the handler runs; smaller ones reach it', async () => {
  const big = await api('POST', '/api/login', { raw: Buffer.alloc(6 * 1024 * 1024 + 1, 0x20) });
  assert.equal(big.status, 413);
  assert.deepEqual(await big.json(), { error: 'Request too large.' });
  const small = await api('POST', '/api/login', { raw: Buffer.alloc(1024 * 1024, 0x20) });
  assert.equal(small.status, 400, 'the handler answered (not JSON -> "enter your email and password")');
});

await t('logout clears both cookies', async () => {
  const cookie = await signIn();
  const r = await api('POST', '/api/logout', { cookie });
  assert.equal(r.status, 200);
  const set = r.headers.getSetCookie();
  assert.equal(set.length, 2);
  for (const c of set) assert.match(c, /Max-Age=0/);
});

await t('full job over HTTP: upload, create, poll to done, and the PDF downloads as real bytes (not base64 text)', async () => {
  await mock('/__mock/config', 'POST', { pipelineScale: 0.02 });
  const cookie = await signIn();
  const up = await api('POST', '/api/uploads', { cookie, json: { files: [{ filename: 'a.pdf', size: 20 }] } });
  assert.equal(up.status, 200);
  const { uploads, ticket } = await up.json();
  const fd = new FormData();
  fd.append('cacheControl', '3600');
  fd.append('', new Blob([Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(11, 0x20)])], { type: 'application/pdf' }), 'a.pdf');
  assert.equal((await fetch(uploads[0].url, { method: 'PUT', body: fd })).status, 200);

  const created = await api('POST', '/api/jobs', { cookie, json: { ticket } });
  assert.equal(created.status, 200);
  const { job_id: jobId } = await created.json();

  let job;
  for (let i = 0; i < 100 && job?.status !== 'done'; i++) {
    job = await (await api('GET', '/api/jobs/' + jobId, { cookie })).json();
    if (job.status !== 'done') await sleep(20);
  }
  assert.equal(job.status, 'done', JSON.stringify(job));

  const pdfRes = await api('GET', job.output_doc_pdf_url, { cookie });
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
  assert.match(pdfRes.headers.get('content-disposition'), /^attachment; filename="credit-memo-/);
  assert.equal(Buffer.from(await pdfRes.arrayBuffer()).toString('latin1'), '%PDF-1.4\nmock credit memo\n');

  // SBA-M8: a review submission writes an audit line with pseudonymous ids only.
  const review = await api('POST', '/api/jobs/' + jobId + '/review', { cookie, json: {
    outcome: 'changes_requested', notes: 'Confirm the months covered.', packet_fingerprint: job.review_packet.fingerprint } });
  assert.equal(review.status, 200);
  const audit = logLines.find((l) => l.event === 'review_submitted' && l.request_id === review.headers.get('x-request-id'));
  assert.ok(audit, 'review_submitted log line with the request id');
  assert.equal(audit.job_id, jobId);
  assert.equal(audit.outcome, 'changes_requested');
  assert.match(audit.reviewer, /^[0-9a-f]{16}$/, 'reviewer is a pseudonym');
  const auditText = JSON.stringify(audit);
  assert.ok(!auditText.includes(DEMO.alice.id) && !auditText.includes('Confirm the months'), 'no raw user id, no notes');
});

await t('every response carries an X-Request-Id and one JSON access-log line, without bodies, cookies or emails (SBA-M8)', async () => {
  const login = await api('POST', '/api/login', { json: { email: DEMO.alice.email, password: DEMO.alice.password } });
  const id = login.headers.get('x-request-id');
  assert.match(id, /^[0-9a-f-]{36}$/);
  const line = logLines.find((l) => l.event === 'http_request' && l.request_id === id);
  assert.ok(line, 'access log line for the request');
  assert.equal(line.method, 'POST');
  assert.equal(line.path, '/api/login');
  assert.equal(line.status, 200);
  assert.equal(typeof line.latency_ms, 'number');
  assert.ok(line.ts && !Number.isNaN(Date.parse(line.ts)));
  const text = JSON.stringify(line);
  for (const secret of [DEMO.alice.password, DEMO.alice.email, 'sb-access-token']) assert.ok(!text.includes(secret), 'log leaks ' + secret);

  const me = await api('GET', '/api/me', { cookie: cookieHeader(login) });
  const meLine = logLines.find((l) => l.event === 'http_request' && l.request_id === me.headers.get('x-request-id'));
  assert.match(meLine.user, /^[0-9a-f]{16}$/, 'signed-in user appears only as a pseudonym');
  assert.ok(!JSON.stringify(meLine).includes(DEMO.alice.id));

  const kept = await fetch(BASE + '/healthz', { headers: { 'x-request-id': 'trace-abc12345' } });
  assert.equal(kept.headers.get('x-request-id'), 'trace-abc12345', 'a safe incoming id is kept');
  const replaced = await fetch(BASE + '/healthz', { headers: { 'x-request-id': 'bad id {"x":1} injected' } });
  assert.match(replaced.headers.get('x-request-id'), /^[0-9a-f-]{36}$/, 'an unsafe incoming id is replaced');
});

await t('secret() refuses placeholders and short HMAC keys (SBA-L9)', async () => {
  const { secret } = await import('./lib/env.mjs');
  const attempt = (value, opts) => { process.env.SELFTEST_SECRET = value; try { return secret('SELFTEST_SECRET', opts); } catch (e) { return e.message; } finally { delete process.env.SELFTEST_SECRET; } };
  assert.match(attempt('REPLACE_ME'), /placeholder/);
  assert.match(attempt('changeme'), /placeholder/);
  assert.match(attempt('short-key', { minLength: 32 }), /too short/);
  assert.ok(!attempt('short-key', { minLength: 32 }).includes('short-key'), 'the value is never echoed');
  assert.equal(attempt('a'.repeat(32), { minLength: 32 }), 'a'.repeat(32));
});

await t("an unknown /api route is the handler's own JSON 404", async () => {
  const r = await api('GET', '/api/nope');
  assert.equal(r.status, 404);
  assert.deepEqual(await r.json(), { error: 'Not found.' });
});

await new Promise((r) => server.close(r));
await mockServer.close();
console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
