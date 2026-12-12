/*
 * SBA loan pipeline — frontend API (update-6 section 4 / update-5 section 5).
 *
 * The `/api/*` request handler: `handler(event)` takes a Lambda-Function-URL-
 * shaped event and returns a Lambda-shaped response. It was an AWS Lambda
 * until 2026-09-25; it is now hosted by an Express server
 * (frontend/server/server.mjs), which adapts each request to this same shape,
 * so the handler itself is unchanged and platform-neutral. No framework and
 * no dependencies beyond Node's own built-ins here — Express lives only in
 * the host. scripts/selftest-uploads.mjs drives this function directly.
 * The browsable UI is `frontend/web` (Next.js, static-exported), served by
 * nginx behind the same origin, with `/api/*` proxied here.
 *
 * Authentication and tenancy
 *   Users sign in with a Supabase Auth account (email + password). POST
 *   /api/login exchanges the credentials for a Supabase session and keeps the
 *   tokens in HttpOnly, Secure, SameSite=Strict cookies, so page scripts never
 *   see them. Every later request presents the user's own access token to
 *   Supabase (PostgREST and Storage), so Postgres Row Level Security decides
 *   what they can reach: one organization's jobs and files, never another's
 *   (see supabase/schema.sql). This Lambda deliberately holds NO service_role
 *   key and does not check tenancy itself: a bug here cannot read across
 *   organizations, because the database refuses. The access token is refreshed
 *   transparently from the refresh cookie when it expires.
 *   An account with no `profiles` row (i.e. not assigned to an organization by
 *   an operator) can sign in to Supabase Auth but is refused here and, by RLS,
 *   sees nothing even if it calls the APIs directly.
 *
 * Uploads go browser -> Supabase Storage directly (presigned), never through
 * this server: request bodies here are capped at 6 MB (the old Lambda
 * Function URL limit, kept by server.mjs) and a real borrower document set is
 * ~14 MB. Three steps:
 *   1. POST /api/uploads  { files: [{ filename, size }] }
 *        Validates the manifest, then (2026-09-22) an ADVISORY check against
 *        the caller's organization's own daily_job_limit -- purely to reject
 *        clearly before the browser spends time uploading a set of documents
 *        n8n would refuse anyway; it is not itself a security boundary, see
 *        handleCreateUploads. Then returns one Storage signed upload URL per
 *        file plus a signed, expiring `ticket` recording exactly what was
 *        issued. Creates NO loan_jobs row. Files go under
 *        <org_id>/inputs/<job_id>/ (Storage RLS lets a user write only there).
 *   2. The browser PUTs each file to its signed URL.
 *   3. POST /api/jobs  { ticket }
 *        Verifies the ticket, confirms with Storage that every file really
 *        arrived at its declared size, and only THEN inserts the loan_jobs row
 *        (status 'uploaded') and fires the n8n webhook.
 * Creating the row last keeps status='uploaded' truthful (files verified in
 * Storage, pipeline not started) and keeps abandoned or failed uploads from
 * consuming the daily job cap, which n8n enforces by counting loan_jobs rows.
 *
 * Configuration (environment): SUPABASE_URL, SUPABASE_ANON_KEY (the publishable
 * / anon key, public by design), N8N_WEBHOOK_URL, N8N_WEBHOOK_SECRET,
 * UPLOAD_TICKET_SECRET (HMAC key for upload tickets; 32+ random bytes);
 * optional SUPABASE_PUBLIC_URL and ALLOWED_ORIGIN (see below), JOB_STALL_MINUTES
 * (default 45) and LOG_LEVEL (info | error | silent; default info).
 *
 * Errors: clients get a generic message plus a `request_id`; the details
 * (upstream status and body) go only to the server log under that id.
 */

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { buildReviewPacket, reviewStateFor, validateReviewSubmission } from '../review/index.mjs';

// Threshold provenance (illustrative default vs. lender policy) for the review
// packet. Optional: without it the packet reports the threshold's origin as
// unknown and still asks the reviewer to confirm it.
const UNDERWRITING_CONFIG = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../config/underwriting-config.json', import.meta.url), 'utf8'));
  } catch {
    return null;
  }
})();

const SUPABASE_URL = process.env.SUPABASE_URL;
// Where a BROWSER reaches Supabase, when that differs from where this server
// does: a self-hosted Supabase reached over the internal Docker network
// (http://kong:8000) but published at https://supabase.example.com, or the
// mock in docker-compose.yml. Only signed upload URLs are handed to the
// browser. Unset = SUPABASE_URL, which is right for Supabase Cloud.
const SUPABASE_PUBLIC_URL = process.env.SUPABASE_PUBLIC_URL || SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY; // never the service_role key
const N8N_WEBHOOK_URL = process.env.N8N_WEBHOOK_URL;
const N8N_WEBHOOK_SECRET = process.env.N8N_WEBHOOK_SECRET;
const UPLOAD_TICKET_SECRET = process.env.UPLOAD_TICKET_SECRET;
const STORAGE_BUCKET = 'loan-documents';
// Same stable token n8n's "Check Daily Usage" writes to loan_jobs.error_code
// (see n8n/build-workflow.mjs's DAILY_LIMIT_ERROR_CODE) -- a short, opaque
// identifier is fine to duplicate across the two codebases (same as the
// 'uploaded'/'extracting'/... status values already are); it is
// error_message's free-form human wording that must never be pattern-matched.
const DAILY_LIMIT_ERROR_CODE = 'daily_limit_reached';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A job still at extracting/drafting this long after its last update is
// reported as `stalled` (SBA-M5). The default sits above the workflow's worst
// case for one model call (3 attempts x 10 min, n8n/build-workflow.mjs), so a
// live retry is never reported as stalled. Reporting only: no data changes.
const DEFAULT_JOB_STALL_MINUTES = 45;
const JOB_STALL_MINUTES = (() => {
  const n = Number(process.env.JOB_STALL_MINUTES);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_JOB_STALL_MINUTES;
})();

// --- structured logs (SBA-M8) -----------------------------------------------------
// One JSON object per line. Never request or response bodies, notes, file names,
// tokens or cookies; user and organization ids only as keyed pseudonyms.
const LOG_LEVELS = { silent: 0, error: 1, info: 2 };
const LOG_LEVEL = LOG_LEVELS[process.env.LOG_LEVEL || 'info'] ?? LOG_LEVELS.info;

/** @param {'info' | 'error'} level @param {Record<string, unknown>} fields */
export function logEvent(level, fields) {
  if (LOG_LEVELS[level] > LOG_LEVEL) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, ...fields }) + '\n';
  (level === 'error' ? process.stderr : process.stdout).write(line);
}

/** Stable, non-reversible id for logs: HMAC-SHA256 under its own label, first 16 hex. */
export function pseudonym(id) {
  if (!id || !UPLOAD_TICKET_SECRET) return null;
  return createHmac('sha256', UPLOAD_TICKET_SECRET).update('log-id:' + id).digest('hex').slice(0, 16);
}

const requestIdOf = (event) => event?.requestContext?.requestId || 'none';

// A failure whose details must not reach the client: log them, return a generic message.
function failure(event, statusCode, publicMessage, where, detail, extra) {
  const requestId = requestIdOf(event);
  logEvent('error', { event: 'upstream_error', request_id: requestId, where, status: statusCode, detail: String(detail).slice(0, 500) });
  return json(statusCode, { error: publicMessage + ' (reference ' + requestId + ')', request_id: requestId }, extra);
}

// Authenticated API responses must never be stored by a browser or a proxy.
const NO_STORE = { 'cache-control': 'no-store' };
function json(statusCode, body, extra) {
  return { statusCode, headers: { 'content-type': 'application/json', ...NO_STORE }, body: JSON.stringify(body), ...extra };
}
async function readBodyJson(event) {
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '{}');
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// --- session cookies -----------------------------------------------------------

const ACCESS_COOKIE = 'sb-access-token';
const REFRESH_COOKIE = 'sb-refresh-token';
// How long a browser stays signed in without the user typing the password
// again. Supabase's own session settings (time-box, inactivity timeout, refresh
// token rotation) still apply on top.
const REFRESH_COOKIE_MAX_AGE_S = 7 * 24 * 60 * 60;
// Treat an access token this close to expiry as already expired.
const EXPIRY_MARGIN_MS = 15 * 1000;

function getCookie(event, name) {
  const raw = (event.cookies || []).join('; ') || event.headers?.cookie || event.headers?.Cookie || '';
  const match = raw.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return match ? match[1] : null;
}
function cookie(name, value, maxAge, path) {
  return name + '=' + value + '; HttpOnly; Secure; SameSite=Strict; Path=' + path + '; Max-Age=' + maxAge;
}
function sessionCookies(session) {
  return [
    cookie(ACCESS_COOKIE, session.access_token, Math.max(1, Number(session.expires_in) || 3600), '/'),
    // Sent only to /api/*, which is the only place it is used (to refresh).
    cookie(REFRESH_COOKIE, session.refresh_token, REFRESH_COOKIE_MAX_AGE_S, '/api'),
  ];
}
const clearCookies = () => [cookie(ACCESS_COOKIE, '', 0, '/'), cookie(REFRESH_COOKIE, '', 0, '/api')];

// Decodes a JWT payload WITHOUT verifying it. Used only to decide when to
// refresh and to show the user's email. Nothing here is trusted for access
// decisions: every Supabase call re-validates the token, and RLS does the rest.
function jwtClaims(token) {
  try {
    return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

// --- Supabase Auth (GoTrue) ----------------------------------------------------

function gotrue(path, { token, body } = {}) {
  return fetch(SUPABASE_URL + '/auth/v1' + path, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'content-type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
}

// -> { session } | { error: 'invalid' | 'rate' | 'upstream' }
async function passwordLogin(email, password) {
  let res;
  try {
    res = await gotrue('/token?grant_type=password', { body: { email, password } });
  } catch {
    return { error: 'upstream' };
  }
  if (res.ok) return { session: await res.json() };
  if (res.status === 429) return { error: 'rate' };
  if (res.status >= 500) return { error: 'upstream' };
  return { error: 'invalid' }; // wrong credentials, unconfirmed email, banned, ...: all look the same to the caller
}

// -> session | null (the refresh token is unknown, used up, or revoked).
// Throws when the auth service itself is unreachable, so an outage does not sign everyone out.
async function refreshSession(refreshToken) {
  const res = await gotrue('/token?grant_type=refresh_token', { body: { refresh_token: refreshToken } });
  if (res.ok) return res.json();
  if (res.status >= 500 || res.status === 429) throw new Error('The sign-in service is unavailable.');
  return null;
}

// --- calling Supabase as the signed-in user ------------------------------------

class AuthError extends Error {}
class Forbidden extends Error {}

// `path` starts with /rest/v1 or /storage/v1. The user's token, not a service
// key: whatever this request may do is decided by RLS.
async function sb(ctx, path, opts = {}) {
  const res = await fetch(SUPABASE_URL + path, {
    ...opts,
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + ctx.token, ...opts.headers },
    signal: opts.signal || AbortSignal.timeout(20000),
  });
  if (res.status === 401) throw new AuthError('token rejected');
  if (!res.ok && (res.status === 400 || res.status === 403)) {
    // Storage reports a bad/expired JWT as 400 InvalidJWT; an RLS refusal is a 403 "Unauthorized" and is NOT a sign-out.
    if (/InvalidJWT|JWT expired/i.test(await res.clone().text())) throw new AuthError('token rejected');
  }
  return res;
}

// The signed-in user's organization, read through RLS (a user can read only their own profile).
// -> { orgId, orgName, dailyJobLimit } | null when the account has not been assigned to an organization.
// dailyJobLimit is granted to `authenticated` (supabase/schema.sql) for the advisory
// pre-check in handleCreateUploads below -- n8n's own per-organization count, done
// with service_role right before any AI call, is the actual enforcement.
async function getProfile(ctx) {
  const res = await sb(ctx, '/rest/v1/profiles?select=org_id,organizations(id,name,daily_job_limit)&limit=1');
  if (!res.ok) throw new Error('Could not load your account.');
  const p = (await res.json())[0];
  if (!p || !p.org_id) return null;
  return {
    orgId: p.org_id,
    orgName: (p.organizations && p.organizations.name) || null,
    dailyJobLimit: (p.organizations && p.organizations.daily_job_limit) || null,
  };
}
async function requireProfile(ctx) {
  const profile = await getProfile(ctx);
  if (!profile) throw new Forbidden('Your account is not assigned to an organization. Contact your administrator.');
  return profile;
}

// Resolves the caller from the cookies, refreshing the access token when needed.
// -> { token, claims, cookies } | { expired: true } (refresh token dead: clear the cookies) | null (no session)
async function authenticate(event) {
  const access = getCookie(event, ACCESS_COOKIE);
  const claims = access ? jwtClaims(access) : null;
  if (claims && typeof claims.sub === 'string' && typeof claims.exp === 'number' && claims.exp * 1000 > Date.now() + EXPIRY_MARGIN_MS) {
    return { token: access, claims, cookies: [] };
  }
  const refresh = getCookie(event, REFRESH_COOKIE);
  if (!refresh) return access ? { expired: true } : null;
  const session = await refreshSession(refresh);
  if (!session) return { expired: true };
  return { token: session.access_token, claims: jwtClaims(session.access_token) || {}, cookies: sessionCookies(session) };
}

// Runs `fn(ctx)` for a signed-in user; turns "no/invalid session" into 401 and
// hands any refreshed cookies back to the browser.
async function withAuth(event, fn) {
  let ctx;
  try {
    ctx = await authenticate(event);
  } catch (err) {
    return json(503, { error: err.message });
  }
  if (!ctx || ctx.expired || !ctx.token) return json(401, { error: 'Not logged in.' }, ctx && ctx.expired ? { cookies: clearCookies() } : undefined);
  try {
    const res = { ...(await fn(ctx)), logContext: { user: pseudonym(ctx.claims && ctx.claims.sub) } };
    return ctx.cookies.length ? { ...res, cookies: [...(res.cookies || []), ...ctx.cookies] } : res;
  } catch (err) {
    if (err instanceof AuthError) return json(401, { error: 'Not logged in.' }, { cookies: clearCookies() });
    if (err instanceof Forbidden) return json(403, { error: err.message }, ctx.cookies.length ? { cookies: ctx.cookies } : undefined);
    throw err;
  }
}

// A cross-site page can make a browser send our cookies; refuse state-changing
// requests whose Origin is not this site (SameSite=Strict already blocks the
// cookies on such requests; this is the second lock).
//
// Compared against event.headers.host by default -- correct only when the
// Host this server receives is the public host the browser actually used.
// Any proxy that rewrites Host breaks that: `next dev`'s rewrite proxy does
// (found live, 2026-09-22), and any reverse proxy can. ALLOWED_ORIGIN, when
// set, is compared instead: the operator states the real public origin
// explicitly, rather than this trusting whatever Host a proxy forwards. Set
// it in every deployment (https://<your app domain>) and for local dev
// against frontend/web (http://localhost:3000, or wherever `next dev` binds).
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || null;
function sameOrigin(event) {
  const origin = event.headers?.origin;
  if (!origin) return true; // non-browser client
  if (ALLOWED_ORIGIN) return origin === ALLOWED_ORIGIN;
  try {
    return new URL(origin).host === event.headers.host;
  } catch {
    return false;
  }
}

// --- login / logout / me -------------------------------------------------------

async function handleLogin(event) {
  const body = await readBodyJson(event);
  const email = typeof body?.email === 'string' ? body.email.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!email || !password || email.length > 320 || password.length > 1024) {
    return json(400, { error: 'Enter your email and password.' });
  }

  const result = await passwordLogin(email, password);
  if (result.error === 'invalid') return json(401, { error: 'Incorrect email or password.' });
  if (result.error === 'rate') return json(429, { error: 'Too many sign-in attempts. Wait a few minutes and try again.' });
  if (result.error) return json(502, { error: 'Sign-in is unavailable right now. Please try again.' });

  const { session } = result;
  const ctx = { token: session.access_token };
  let profile = null;
  try {
    profile = await getProfile(ctx);
  } catch {
    return json(502, { error: 'Sign-in is unavailable right now. Please try again.' });
  }
  if (!profile) {
    // Authenticated with Supabase, but not a member of any organization: do not keep the session.
    await gotrue('/logout?scope=local', { token: session.access_token }).catch(() => {});
    return json(403, { error: 'Your account is not assigned to an organization. Contact your administrator.' });
  }
  const claims = jwtClaims(session.access_token) || {};
  return json(200, { email: claims.email || email, organization: { id: profile.orgId, name: profile.orgName } }, { cookies: sessionCookies(session) });
}

async function handleLogout(event) {
  const access = getCookie(event, ACCESS_COOKIE);
  // Revokes this session's refresh token at Supabase. (An access token that was
  // already issued stays valid until it expires: JWTs are stateless. Keep the
  // JWT expiry short in the Auth settings.)
  if (access) await gotrue('/logout?scope=local', { token: access }).catch(() => {});
  return json(200, { ok: true }, { cookies: clearCookies() });
}

async function handleMe(event, ctx) {
  const profile = await requireProfile(ctx);
  return json(200, { email: ctx.claims.email || null, organization: { id: profile.orgId, name: profile.orgName } });
}

// --- presigned uploads ---------------------------------------------------------

// The 6 MB Function URL cap no longer applies (bytes go straight to Storage), but
// the pipeline has its own ceiling: n8n inlines EVERY PDF, base64-encoded (x4/3),
// into ONE Anthropic Messages request, which that API rejects above 32 MB (413).
// 22 MiB of raw PDFs is ~29.3 MiB encoded, which leaves room for the prompt and
// schema. Anthropic also limits PDF pages per request (100 unless the model runs
// with a >=1M-token context) -- that cannot be checked from here.
const MAX_FILES = 40;
const MAX_TOTAL_BYTES = 22 * 1024 * 1024;
// One file can never exceed what one job may carry (SBA-L6). The Storage
// bucket's file_size_limit (supabase/schema.sql) is the same 22 MiB.
const MAX_FILE_BYTES = MAX_TOTAL_BYTES;
const PDF_MAGIC = '%PDF-';
// Supabase signed upload URLs are valid for 2 hours; the ticket expires with them.
const UPLOAD_TTL_MS = 2 * 60 * 60 * 1000;

const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');
// Where a job's files live. The schema's CHECK on loan_jobs.input_file_refs and
// the Storage policies both require exactly this layout.
const inputsFolder = (orgId, jobId) => orgId + '/inputs/' + jobId;

// Storage object keys accept a restricted character set. Keep the readable part
// of the name, replace the rest, and make names unique within one upload (two
// files picked from different folders can share a name). Callers have already
// checked that `original` ends in .pdf. The output stays inside the character
// set the database constraint accepts.
function storedName(original, taken) {
  const base = String(original).split(/[\\/]/).pop();
  const stem = base.slice(0, -4).replace(/[^A-Za-z0-9._ ()-]/g, '_').replace(/^[.\s]+/, '').trim().slice(0, 100) || 'document';
  let name = stem + '.pdf';
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = stem + ' (' + n + ').pdf';
  taken.add(name.toLowerCase());
  return name;
}

// The ticket is what ties step 3 to step 1: the server states which files it
// issued upload URLs for (and to whom), and step 3 accepts nothing the client
// says about them. Signed under its own label so nothing else signed with the
// same key can be replayed as a ticket.
const signTicket = (value) => createHmac('sha256', UPLOAD_TICKET_SECRET).update('upload-ticket:' + value).digest('base64url');
function makeTicket(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + signTicket(body);
}
// -> { ok: true, data } | { ok: false, reason: 'invalid' | 'expired' }
function readTicket(value) {
  if (typeof value !== 'string') return { ok: false, reason: 'invalid' };
  const parts = value.split('.');
  if (parts.length !== 2) return { ok: false, reason: 'invalid' };
  const [body, sig] = parts;
  const expected = signTicket(body);
  if (expected.length !== sig.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) {
    return { ok: false, reason: 'invalid' };
  }
  let data;
  try {
    data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (!data || !UUID_RE.test(data.jobId) || !UUID_RE.test(data.orgId) || typeof data.sub !== 'string' || typeof data.exp !== 'number' || !Array.isArray(data.files)) {
    return { ok: false, reason: 'invalid' };
  }
  if (data.exp <= Date.now()) return { ok: false, reason: 'expired' };
  return { ok: true, data };
}

// Storage signed upload URL for one object path. Storage checks, through RLS and
// with the user's own token, that this user may write that path; the returned
// token then authorizes exactly one PUT to it. Endpoint and response shape are
// those supabase-js's createSignedUploadUrl uses: POST .../object/upload/sign/
// <bucket>/<path> -> { url: '/object/upload/sign/<bucket>/<path>?token=...' }.
// No x-upsert: an object can be written once and never overwritten.
async function signUpload(ctx, path) {
  const res = await sb(ctx, '/storage/v1/object/upload/sign/' + STORAGE_BUCKET + '/' + encodePath(path), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error('Storage sign ' + res.status + ': ' + text.slice(0, 300));
  }
  const data = await res.json();
  if (!data || typeof data.url !== 'string') throw new Error('Could not prepare the upload: unexpected response from Storage.');
  return /^https?:\/\//.test(data.url) ? data.url : SUPABASE_PUBLIC_URL + '/storage/v1' + data.url;
}

// name -> size for every file currently in this job's upload folder.
async function listUploads(ctx, orgId, jobId) {
  const res = await sb(ctx, '/storage/v1/object/list/' + STORAGE_BUCKET, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prefix: inputsFolder(orgId, jobId), limit: MAX_FILES + 10, offset: 0 }),
  });
  if (!res.ok) throw new Error('Storage list ' + res.status + ': ' + (await res.text()).slice(0, 300));
  const rows = await res.json();
  // Folder entries come back with a null id/metadata; only files count.
  return new Map((Array.isArray(rows) ? rows : []).filter((o) => o && o.id).map((o) => [o.name, o.metadata && o.metadata.size]));
}

// The first `n` bytes of an uploaded object, as latin1 text. Reads one chunk of
// the download and cancels the rest (the Range header lets Storage send less).
async function readHead(ctx, path, n) {
  const res = await sb(ctx, '/storage/v1/object/' + STORAGE_BUCKET + '/' + encodePath(path), { headers: { range: 'bytes=0-' + (n - 1) } });
  if (!res.ok || !res.body) throw new Error('Storage read ' + res.status);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (total < n) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(chunks).subarray(0, n).toString('latin1');
}

// Step 1: validate the manifest and hand out signed upload URLs. Creates no row.
async function handleCreateUploads(event, ctx) {
  const body = await readBodyJson(event);
  const files = Array.isArray(body?.files) ? body.files : [];
  if (files.length === 0) return json(400, { error: 'No files provided.' });
  if (files.length > MAX_FILES) return json(400, { error: 'Too many files: ' + files.length + ' (the limit is ' + MAX_FILES + ').' });

  let total = 0;
  for (const f of files) {
    if (!f || typeof f.filename !== 'string' || !Number.isInteger(f.size)) {
      return json(400, { error: 'Each file needs { filename, size }.' });
    }
    if (!/\.pdf$/i.test(f.filename)) return json(400, { error: 'Only PDF files are accepted: ' + f.filename });
    if (f.size <= 0) return json(400, { error: f.filename + ' is empty.' });
    if (f.size > MAX_FILE_BYTES) {
      return json(400, { error: f.filename + ' is ' + mb(f.size) + '; the limit is ' + mb(MAX_FILE_BYTES) + ' per file.' });
    }
    total += f.size;
  }
  if (total > MAX_TOTAL_BYTES) {
    return json(400, { error: 'These files total ' + mb(total) + '; the limit for one job is ' + mb(MAX_TOTAL_BYTES) + '.' });
  }

  const { orgId, orgName, dailyJobLimit } = await requireProfile(ctx);

  // Advisory pre-check only -- reject clearly before the browser spends time
  // uploading a document set n8n's own "Check Daily Usage" node would refuse
  // anyway once the job is submitted. That node (organizations.daily_job_limit,
  // read with service_role, counted right before any Anthropic/Groq call) is
  // the actual enforcement and holds regardless of this check: nothing stops a
  // caller from hitting the n8n webhook directly, and a race between two
  // uploads started at once is expected to let both through here and be
  // settled there instead. If the count read itself fails, fall through and
  // let the upload proceed -- n8n's check still applies when the job is
  // actually submitted.
  if (typeof dailyJobLimit === 'number' && dailyJobLimit > 0) {
    const startOfDayUtc = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
    const countRes = await sb(ctx, '/rest/v1/loan_jobs?select=id&created_at=gte.' + encodeURIComponent(startOfDayUtc));
    if (countRes.ok) {
      const countToday = (await countRes.json()).length;
      if (countToday >= dailyJobLimit) {
        return json(429, {
          error: 'Daily limit of ' + dailyJobLimit + ' loan' + (dailyJobLimit === 1 ? '' : 's') +
            ' reached' + (orgName ? ' for ' + orgName : '') + '. Try again tomorrow or contact your administrator.',
          error_code: DAILY_LIMIT_ERROR_CODE,
        });
      }
    }
  }

  const jobId = randomUUID();
  const taken = new Set();
  const manifest = files.map((f) => ({ filename: f.filename, name: storedName(f.filename, taken), size: f.size }));

  let urls;
  try {
    urls = await Promise.all(manifest.map((m) => signUpload(ctx, inputsFolder(orgId, jobId) + '/' + m.name)));
  } catch (err) {
    if (err instanceof AuthError) throw err;
    return failure(event, 502, 'Could not prepare the upload. Please try again.', 'sign_upload', err && err.message);
  }

  return json(200, {
    ticket: makeTicket({ jobId, orgId, sub: ctx.claims.sub, exp: Date.now() + UPLOAD_TTL_MS, files: manifest.map((m) => ({ name: m.name, size: m.size })) }),
    uploads: manifest.map((m, i) => ({ filename: m.filename, url: urls[i] })),
  });
}

// Step 3: the files are (supposed to be) in Storage. Verify, then create the job
// and start the pipeline.
async function handleCreateJob(event, ctx) {
  const body = await readBodyJson(event);
  // Before presigned uploads this route took { files: [{ filename, base64 }] }.
  if (Array.isArray(body?.files)) return json(400, { error: 'This page is out of date. Please refresh it and try again.' });

  const ticket = readTicket(body?.ticket);
  if (!ticket.ok) {
    return json(400, {
      error: ticket.reason === 'expired'
        ? 'This upload session expired. Please upload the files again.'
        : 'Invalid upload session. Please upload the files again.',
    });
  }
  const { jobId, orgId, sub, files } = ticket.data;
  // The ticket was issued to this user in this organization; nobody else can redeem it.
  const profile = await requireProfile(ctx);
  if (sub !== ctx.claims.sub || orgId !== profile.orgId) {
    return json(400, { error: 'Invalid upload session. Please upload the files again.' });
  }

  // The ticket says what was issued; Storage says what actually arrived.
  let present;
  try {
    present = await listUploads(ctx, orgId, jobId);
  } catch (err) {
    if (err instanceof AuthError) throw err;
    return failure(event, 502, 'Could not verify the uploaded files. Please try again.', 'list_uploads', err && err.message);
  }
  for (const f of files) {
    if (!present.has(f.name)) return json(400, { error: f.name + ' did not finish uploading. Please try again.' });
    const size = present.get(f.name);
    // Fail closed: a size Storage does not report cannot be verified (SBA-L6).
    if (typeof size !== 'number') return json(400, { error: f.name + ' could not be verified. Please upload the files again.' });
    if (size !== f.size) return json(400, { error: f.name + ' was not uploaded completely. Please try again.' });
  }
  // Content, not just the name (SBA-L6): every file must start with %PDF-.
  // The n8n workflow checks again before any model call.
  for (const f of files) {
    let head;
    try {
      head = await readHead(ctx, inputsFolder(orgId, jobId) + '/' + f.name, PDF_MAGIC.length);
    } catch (err) {
      if (err instanceof AuthError) throw err;
      return failure(event, 502, 'Could not verify the uploaded files. Please try again.', 'read_upload_head', err && err.message);
    }
    if (head !== PDF_MAGIC) return json(400, { error: f.name + ' is not a PDF file. Only PDF documents are accepted.' });
  }

  const inputFileRefs = files.map((f) => inputsFolder(orgId, jobId) + '/' + f.name);
  const insertRes = await sb(ctx, '/rest/v1/loan_jobs', {
    method: 'POST',
    headers: { 'content-type': 'application/json', prefer: 'return=minimal' },
    // org_id / created_by are checked by RLS against the caller, so they cannot be forged.
    body: JSON.stringify({ id: jobId, org_id: orgId, created_by: sub, status: 'uploaded', input_file_refs: inputFileRefs }),
  });
  // 409: this ticket was already submitted (double click, retried request). The
  // job exists and is already running -- return it instead of starting a second,
  // billed run of the same documents.
  if (insertRes.status === 409) return json(200, { job_id: jobId });
  if (!insertRes.ok) {
    return failure(event, 502, 'Could not create the job. Please try again.', 'insert_job', insertRes.status + ' ' + (await insertRes.text()));
  }

  // From here the row exists at 'uploaded'. If processing cannot be started it
  // must not sit there forever looking like it is about to run.
  let startError = null;
  try {
    const webhookRes = await fetch(N8N_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Webhook-Secret': N8N_WEBHOOK_SECRET },
      body: JSON.stringify({ job_id: jobId }),
      signal: AbortSignal.timeout(10000),
    });
    if (!webhookRes.ok) startError = 'HTTP ' + webhookRes.status + ' ' + (await webhookRes.text()).slice(0, 200);
  } catch (err) {
    startError = err && err.message ? err.message : String(err);
  }
  if (startError) {
    logEvent('error', { event: 'upstream_error', request_id: requestIdOf(event), where: 'start_pipeline', job_id: jobId, detail: String(startError).slice(0, 500) });
    // Stored on the row and shown to users: generic, with the reference for the operator.
    const message = 'Could not start processing. Please try again. (reference ' + requestIdOf(event) + ')';
    // Best effort. RLS lets the creator fail their own job only while it is
    // still 'uploaded', so a job that n8n did pick up (e.g. our request timed
    // out but its side went through) is never clobbered.
    await sb(ctx, '/rest/v1/loan_jobs?id=eq.' + encodeURIComponent(jobId) + '&status=eq.uploaded', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', prefer: 'return=minimal' },
      body: JSON.stringify({ status: 'error', error_message: message }),
    }).catch((e) => { if (e instanceof AuthError) throw e; });
    return json(502, { error: message, request_id: requestIdOf(event) });
  }

  return json(200, { job_id: jobId });
}

function isStalled(row) {
  if (row.status !== 'extracting' && row.status !== 'drafting') return false;
  const last = Date.parse(row.updated_at || row.created_at || '');
  return Number.isFinite(last) && Date.now() - last > JOB_STALL_MINUTES * 60 * 1000;
}

async function handleGetJob(event, ctx, jobId) {
  // RLS returns the row only if it belongs to the caller's organization; someone
  // else's job is indistinguishable from one that does not exist.
  if (!UUID_RE.test(jobId)) return json(404, { error: 'Job not found.' });
  const res = await sb(ctx, '/rest/v1/loan_jobs?id=eq.' + encodeURIComponent(jobId) + '&select=*');
  if (!res.ok) return json(502, { error: 'Could not read job.' });
  const rows = await res.json();
  if (!rows.length) return json(404, { error: 'Job not found.' });
  const row = rows[0];

  const memo = row.draft_memo_json;
  const result = memo ? {
    borrower: memo.loan_summary?.borrower_legal_name ?? null,
    loan_amount: memo.loan_summary?.loan_amount_requested ?? null,
    dscr: memo.financial_analysis?.dscr ?? null,
    dscr_before_distributions: memo.financial_analysis?.dscr_before_distributions ?? null,
    dscr_meets_minimum: memo.financial_analysis?.dscr_meets_minimum ?? null,
    ltv_pct: memo.collateral?.ltv_pct ?? null,
    narrative_summary: memo.narrative_support?.regarding_summary ?? null,
    // update-7 item 2: output preview + CSV/XLSX export need guarantor detail
    // that the curated fields above don't carry — pass the raw array through
    // and let the frontend format it (same "simpler client-side" framing as
    // the export buttons themselves; no second formatting pass server-side).
    guarantors: Array.isArray(memo.guarantors) ? memo.guarantors.map((g) => ({
      name: g?.name ?? null,
      net_worth: g?.net_worth ?? null,
      liquidity: g?.liquidity ?? null,
    })) : [],
  } : null;

  // Human review (review/index.mjs): the packet is rebuilt from the stored draft
  // on every read, so it always reflects the current code and data; the latest
  // recorded review is marked stale if the draft changed after it was made.
  let reviewPacket = null;
  let review = null;
  let reviewError = null;
  if (row.status === 'done' && memo) {
    try {
      reviewPacket = buildReviewPacket(memo, { config: UNDERWRITING_CONFIG });
    } catch (err) {
      logEvent('error', { event: 'review_packet_error', request_id: requestIdOf(event), job_id: row.id, detail: String(err && err.message).slice(0, 500) });
      reviewError = 'The draft could not be prepared for review. (reference ' + requestIdOf(event) + ')';
    }
    const latest = await latestReview(ctx, row.id);
    review = reviewStateFor(reviewPacket, latest, ctx.claims.sub);
  }

  // output_doc_url / output_doc_pdf_url are columns on loan_jobs (see
  // supabase/schema.sql), written by n8n's "Update Job (Results)" in the same
  // PATCH that sets status='done'. The PDF URL is only ever written after
  // Storage confirmed the upload, so it is read as-is here -- no per-poll probe
  // of Storage. `?? null` keeps the response shape stable against a database
  // that predates the columns.
  return json(200, {
    review_packet: reviewPacket,
    review,
    review_error: reviewError,
    job_id: row.id,
    status: row.status,
    error_message: row.error_message,
    // Stable, machine-readable companion to error_message (supabase/schema.sql;
    // written by n8n, e.g. 'daily_limit_reached' from "Check Daily Usage") --
    // `?? null` for a database that predates the column, same convention as
    // output_doc_url/output_doc_pdf_url below. The UI checks this, never
    // error_message's own wording, for the small set of errors it reacts to
    // differently -- that wording is free to change without breaking it.
    error_code: row.error_code ?? null,
    // Still at extracting/drafting JOB_STALL_MINUTES after its last update:
    // the worker probably stopped. Reporting only; the row is not changed.
    stalled: isStalled(row),
    stalled_after_minutes: JOB_STALL_MINUTES,
    output_sheet_url: row.output_sheet_url,
    output_doc_url: row.output_doc_url ?? null,
    output_doc_pdf_url: row.output_doc_pdf_url ?? null,
    processed_at: row.updated_at,
    result,
  });
}

// Latest loan_job_reviews row for a job (RLS: only the caller's own bank), or null.
// A read failure degrades to "no review shown" rather than failing the poll.
async function latestReview(ctx, jobId) {
  const res = await sb(ctx, '/rest/v1/loan_job_reviews?job_id=eq.' + encodeURIComponent(jobId) +
    '&select=outcome,notes,acknowledged_flags,packet_fingerprint,reviewed_by,created_at&order=created_at.desc&limit=1');
  if (!res.ok) return null;
  const rows = await res.json();
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

// Records a human review of a finished DRAFT. The outcome is about the draft
// (accepted for the file / changes requested / rejected) -- never a credit
// decision -- and is validated against the packet rebuilt here from the stored
// draft, not against anything the browser claims the draft contained.
async function handleSubmitReview(event, ctx, jobId) {
  if (!UUID_RE.test(jobId)) return json(404, { error: 'Job not found.' });
  const body = await readBodyJson(event);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'The review must be a JSON object.' });

  const res = await sb(ctx, '/rest/v1/loan_jobs?id=eq.' + encodeURIComponent(jobId) + '&select=id,org_id,status,draft_memo_json');
  if (!res.ok) return json(502, { error: 'Could not read job.' });
  const row = (await res.json())[0];
  if (!row) return json(404, { error: 'Job not found.' });
  if (row.status !== 'done' || !row.draft_memo_json) return json(409, { error: 'Only a finished draft can be reviewed.' });

  let packet;
  try {
    packet = buildReviewPacket(row.draft_memo_json, { config: UNDERWRITING_CONFIG });
  } catch (err) {
    return failure(event, 422, 'The draft could not be prepared for review.', 'review_packet', err && err.message);
  }
  const result = validateReviewSubmission(packet, body);
  if (!result.ok) return json(400, { error: result.errors[0], errors: result.errors });

  // reviewed_by and created_at are filled by the database (auth.uid(), now());
  // RLS re-checks the bank and that the job is finished.
  const ins = await sb(ctx, '/rest/v1/loan_job_reviews', {
    method: 'POST',
    headers: { 'content-type': 'application/json', prefer: 'return=representation' },
    body: JSON.stringify({ job_id: row.id, org_id: row.org_id, ...result.record }),
  });
  if (!ins.ok) {
    return failure(event, ins.status === 403 ? 403 : 502, 'Could not record the review.', 'insert_review', ins.status + ' ' + (await ins.text()));
  }
  const saved = (await ins.json())[0];
  // Audit trail in the server log as well as the table: who (pseudonymous), which job, which outcome.
  logEvent('info', {
    event: 'review_submitted', request_id: requestIdOf(event), job_id: row.id, outcome: result.record.outcome,
    reviewer: pseudonym(ctx.claims.sub), org: pseudonym(row.org_id), acknowledged: result.record.acknowledged_flags.length,
  });
  return json(200, { review: reviewStateFor(packet, saved, ctx.claims.sub) });
}

async function handleGetJobPdf(event, ctx, jobId) {
  if (!UUID_RE.test(jobId)) return json(404, { error: 'PDF not available for this job yet.' });
  // Read the job first (through RLS): it names the organization folder the PDF lives in.
  const jobRes = await sb(ctx, '/rest/v1/loan_jobs?id=eq.' + encodeURIComponent(jobId) + '&select=org_id,output_doc_pdf_url');
  if (!jobRes.ok) return json(502, { error: 'Could not read job.' });
  const job = (await jobRes.json())[0];
  if (!job || !job.output_doc_pdf_url) return json(404, { error: 'PDF not available for this job yet.' });

  const res = await sb(ctx, '/storage/v1/object/' + STORAGE_BUCKET + '/' + encodePath(job.org_id + '/outputs/' + jobId + '.pdf'));
  if (!res.ok) return json(404, { error: 'PDF not available for this job yet.' });

  const buf = Buffer.from(await res.arrayBuffer());
  return {
    statusCode: 200,
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': 'attachment; filename="credit-memo-' + jobId + '.pdf"',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
    body: buf.toString('base64'),
    isBase64Encoded: true,
  };
}

export async function handler(event) {
  const method = event.requestContext?.http?.method || 'GET';
  const path = event.rawPath || '/';

  try {
    if (!path.startsWith('/api/')) return json(404, { error: 'Not found.' });

    if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !UPLOAD_TICKET_SECRET) {
      return json(500, { error: 'Server is not configured (SUPABASE_URL, SUPABASE_ANON_KEY, UPLOAD_TICKET_SECRET).' });
    }
    if (method !== 'GET' && !sameOrigin(event)) return json(403, { error: 'Cross-origin request refused.' });

    if (method === 'POST' && path === '/api/login') return await handleLogin(event);
    if (method === 'POST' && path === '/api/logout') return await handleLogout(event);
    if (method === 'GET' && path === '/api/me') return await withAuth(event, (ctx) => handleMe(event, ctx));
    if (method === 'POST' && path === '/api/uploads') return await withAuth(event, (ctx) => handleCreateUploads(event, ctx));
    if (method === 'POST' && path === '/api/jobs') return await withAuth(event, (ctx) => handleCreateJob(event, ctx));
    const jobReviewMatch = path.match(/^\/api\/jobs\/([^/]+)\/review$/);
    if (method === 'POST' && jobReviewMatch) return await withAuth(event, (ctx) => handleSubmitReview(event, ctx, jobReviewMatch[1]));
    const jobPdfMatch = path.match(/^\/api\/jobs\/([^/]+)\/pdf$/);
    if (method === 'GET' && jobPdfMatch) return await withAuth(event, (ctx) => handleGetJobPdf(event, ctx, jobPdfMatch[1]));
    const jobMatch = path.match(/^\/api\/jobs\/([^/]+)$/);
    if (method === 'GET' && jobMatch) return await withAuth(event, (ctx) => handleGetJob(event, ctx, jobMatch[1]));

    return json(404, { error: 'Not found.' });
  } catch (err) {
    return failure(event, 500, 'Server error.', 'handler', err && err.stack ? err.stack : err);
  }
}
