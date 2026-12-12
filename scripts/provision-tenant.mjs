/*
 * Operator tool: create/configure an organization (a bank / lender) and, optionally,
 * add a user to it.
 *
 *     node scripts/provision-tenant.mjs --org "Bank A" --email alice@banka.example
 *     node scripts/provision-tenant.mjs --org "Bank A" --slug bank-a --email bob@banka.example --password '...'
 *
 *     # Configure (or reconfigure) an organization's Google output targets --
 *     # no user needed, --email may be omitted:
 *     node scripts/provision-tenant.mjs --org "Bank A" \
 *       --drive-folder <bank A's Drive folder id> \
 *       --sheet-id <bank A's copy of the master-sheet spreadsheet id> \
 *       --template-doc <bank A's copy of the credit-memo template doc id> \
 *       [--sheet-tab "Loan Pipeline"]
 *
 * People cannot sign themselves up: an account only reaches anything once it has
 * a `profiles` row linking it to an organization, and only this tool (with the
 * service_role key, which lives with you and n8n, never in the frontend) writes
 * one. Turn off "Allow new users to sign up" in the Supabase Auth settings.
 *
 * Re-running with the same --slug reuses the existing organization: any of
 * --drive-folder/--sheet-id/--template-doc/--sheet-tab/--daily-limit given are
 * applied to it (this is the only way to change them -- there is no admin UI),
 * and if --email is also given, another user is added to it. --daily-limit
 * sets organizations.daily_job_limit, an AI-cost circuit breaker n8n enforces
 * per organization before any Anthropic/Groq call (default 12/day if never set).
 *
 * Before pointing an organization at a Drive folder/Sheet/Doc, share each of
 * them with the Google account the n8n "Google Drive"/"Google Sheets"/"Google
 * Docs" credentials are connected as (Editor access) -- n8n uses one shared
 * connection for every organization; per-organization isolation is enforced by
 * each organization only ever naming its own folder/sheet/doc, not by having a
 * separate Google connection per bank. Without --password a strong one is
 * generated and printed once; the user has no way to change it inside this app
 * yet, so hand it over securely.
 *
 * Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (see .env.example).
 */
import crypto from 'node:crypto';
import { secret } from './lib/env.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']] : acc), []));
const orgName = args.org && args.org !== 'true' ? args.org.trim() : '';
const email = args.email && args.email !== 'true' ? args.email.trim().toLowerCase() : '';
const orgConfig = {};
if (args['drive-folder'] && args['drive-folder'] !== 'true') orgConfig.google_drive_folder_id = args['drive-folder'].trim();
if (args['sheet-id'] && args['sheet-id'] !== 'true') orgConfig.master_sheet_id = args['sheet-id'].trim();
if (args['template-doc'] && args['template-doc'] !== 'true') orgConfig.template_doc_id = args['template-doc'].trim();
if (args['sheet-tab'] && args['sheet-tab'] !== 'true') orgConfig.sheet_tab_name = args['sheet-tab'].trim();
if (args['daily-limit'] && args['daily-limit'] !== 'true') {
  const n = Number(args['daily-limit']);
  if (!Number.isInteger(n) || n <= 0) { console.error('--daily-limit must be a positive whole number'); process.exit(2); }
  orgConfig.daily_job_limit = n;
}

const usage = 'usage: node scripts/provision-tenant.mjs --org "<organization name>" ' +
  '[--email <user email>] [--slug <slug>] [--password <password>] ' +
  '[--drive-folder <id>] [--sheet-id <id>] [--template-doc <id>] [--sheet-tab <name>] [--daily-limit <n>]';
if (!orgName) { console.error(usage); process.exit(2); }
if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { console.error(usage); process.exit(2); }
if (!email && Object.keys(orgConfig).length === 0) {
  console.error('nothing to do: pass --email to add a user, and/or --drive-folder/--sheet-id/--template-doc/--sheet-tab to configure the organization.\n' + usage);
  process.exit(2);
}
const slug = (args.slug && args.slug !== 'true' ? args.slug : orgName).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63);
if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) { console.error('could not derive a valid slug from "' + orgName + '"; pass --slug'); process.exit(2); }

const BASE = secret('SUPABASE_URL').replace(/\/+$/, '');
const KEY = secret('SUPABASE_SERVICE_ROLE_KEY');
const headers = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'content-type': 'application/json' };
const generated = !!email && !(args.password && args.password !== 'true');
const password = generated ? crypto.randomBytes(15).toString('base64url') : args.password;
if (email && password.length < 12) { console.error('use a password of at least 12 characters'); process.exit(2); }

async function call(method, path, body, extra = {}) {
  const res = await fetch(BASE + path, { method, headers: { ...headers, ...extra }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}
const fail = (msg, r) => { console.error('\n' + msg + (r ? ' (HTTP ' + r.status + ': ' + JSON.stringify(r.data).slice(0, 300) + ')' : '')); process.exit(1); };

// 1. the organization: reuse it if the slug exists
let r = await call('GET', '/rest/v1/organizations?slug=eq.' + encodeURIComponent(slug) + '&select=id,name');
if (!r.ok) fail('could not read organizations (has supabase/schema.sql been applied?)', r);
let org = r.data[0];
let created = false;
if (!org) {
  r = await call('POST', '/rest/v1/organizations', { name: orgName, slug, ...orgConfig }, { prefer: 'return=representation' });
  if (!r.ok) fail('could not create the organization', r);
  org = r.data[0];
  created = true;
}

// 2. apply any output-target config to an existing organization (a fresh one
// already got it in the insert above, but PATCHing is harmless -- same values).
if (!created && Object.keys(orgConfig).length > 0) {
  r = await call('PATCH', '/rest/v1/organizations?id=eq.' + encodeURIComponent(org.id), orgConfig, { prefer: 'return=representation' });
  if (!r.ok) fail('could not update the organization\'s output targets', r);
  org = r.data[0];
}

console.log((created ? 'created' : 'using existing') + ' organization: ' + org.name + '  (slug ' + slug + ', id ' + org.id + ')');
if (Object.keys(orgConfig).length > 0) {
  console.log('output targets set: ' + Object.keys(orgConfig).join(', '));
}

// 3. the account (Supabase Auth admin API), only if requested; email_confirm so it can sign in immediately
if (email) {
  r = await call('POST', '/auth/v1/admin/users', { email, password, email_confirm: true });
  if (!r.ok) fail(r.status === 422 ? 'an account for ' + email + ' already exists' : 'could not create the account', r);
  const userId = r.data.id;

  // 4. link them; if that fails, do not leave a profile-less account behind
  r = await call('POST', '/rest/v1/profiles', { id: userId, org_id: org.id });
  if (!r.ok) {
    await call('DELETE', '/auth/v1/admin/users/' + userId);
    fail('could not link the account to the organization; the account was removed again', r);
  }

  console.log('added user:  ' + email + '  (id ' + userId + ')');
  if (generated) console.log('password:    ' + password + '    <- shown once; the user cannot change it in this app yet');
}
