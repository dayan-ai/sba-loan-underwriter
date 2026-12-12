/*
 * Generates sba-extraction.workflow.json.
 *
 * The Code nodes get lib/extraction-core.js inlined verbatim, preceded by the
 * schema, the underwriter system prompt, and the threshold config as consts —
 * the same three values scripts/lib/load-core.mjs injects locally.
 *
 *   node n8n/build-workflow.mjs           build and write the workflow JSON
 *   node n8n/build-workflow.mjs --check   build and validate only; writes nothing
 *                                         (CI; needs no credentials or settings)
 *
 * Known limitation: the Code-node bodies below live in template strings, so
 * they are syntax-checked by --check but not linted or type-checked.
 */

import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  coreText,
  draftingCoreText,
  loadConfig,
  loadSchema,
  loadSystemPrompt,
} from '../scripts/lib/load-core.mjs';
import { optional } from '../scripts/lib/env.mjs';

const here = dirname(fileURLToPath(import.meta.url));

// Credentials are attached to the generated workflow by n8n credential id (see .env.example)
// so a re-import cannot silently drop them. If an id is not configured the attachment is
// omitted and you connect that credential in the n8n editor after importing.
const cred = (envName, name) => {
  const id = optional(envName);
  return id ? { id, name } : undefined;
};

const schema = loadSchema();
const systemPrompt = loadSystemPrompt();
const config = loadConfig();
const core = coreText();
const draftingCore = draftingCoreText();

// Memo template: every organization supplies its own Google Doc credit-memo
// template containing {{TOKEN}} placeholders (token inventory:
// n8n/PLACEHOLDER_REFERENCE.md; a generic reference layout:
// config/memo-template.txt). The workflow copies that organization's template
// per job and fills the tokens with a Docs API batchUpdate (replaceAllText) --
// figures are never written by a model. Template, Drive folder and master
// Sheet ids are per-organization columns (supabase/schema.sql) resolved at
// runtime by the "Load Org Config" node below, never build-time constants, so
// one deployment can serve several lenders without sharing outputs.
const GOOGLE_DOCS_CREDENTIAL = cred('N8N_CRED_GOOGLE_DOCS_ID', 'Google Docs account 2');
const GOOGLE_DRIVE_CREDENTIAL = cred('N8N_CRED_GOOGLE_DRIVE_ID', 'Google Drive account 3');

// update-7 item 1 fix: these three credential attachments existed ONLY as live
// hand-edits in the n8n UI from the 2026-08-10 session (webhook shared-secret,
// Anthropic, Groq) — never captured here, unlike the Sheets branch's explicit
// GOOGLE_SHEETS_CREDENTIAL. A full re-import silently dropped all three
// (discovered live: activation failed on "Webhook: missing httpHeaderAuth",
// and a follow-up credentials-list diff showed Anthropic/Groq missing too even
// though activation didn't flag them). Capturing them explicitly now so this
// can never regress silently again.
const WEBHOOK_SECRET_CREDENTIAL = cred('N8N_CRED_WEBHOOK_SECRET_ID', 'Webhook Shared Secret');
const ANTHROPIC_CREDENTIAL = cred('N8N_CRED_ANTHROPIC_ID', 'Anthropic x-api-key');
const GROQ_CREDENTIAL = cred('N8N_CRED_GROQ_ID', 'Groq Bearer Token');

// Model calls (SBA-M5): per-attempt timeout and bounded retries. Worst case
// per call is MODEL_CALL_RETRY.maxTries x MODEL_CALL_TIMEOUT_MS plus the waits
// (~30 min); JOB_STALL_MINUTES in frontend/index.mjs (default 45) sits above
// that, so a job is only reported as stalled once no live attempt can remain.
const MODEL_CALL_TIMEOUT_MS = 600000;
const MODEL_CALL_RETRY = { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000 };

// --- Sheets output branch (update-6 section 2) -----------------------------
//
// One master spreadsheet per organization, one row per loan (verified with a real
// create + append + read-back before this branch was wired in --
// drive.file + spreadsheets scopes). Multi-tenant follow-up: the id is no longer a build-time
// constant here -- each organization's own spreadsheet id
// (organizations.master_sheet_id) and tab name (organizations.sheet_tab_name)
// are resolved per job by the "Load Org Config" node below, so every bank
// appends only to its own sheet.
const GOOGLE_SHEETS_CREDENTIAL = cred('N8N_CRED_GOOGLE_SHEETS_ID', 'Google Sheets account');

// --- Daily usage cap (update-6 section 3; per-organization since 2026-09-22) --
//
// Not a metering/cost-tracking system — a circuit breaker against runaway
// Anthropic/Groq spend (AI security / API abuse prevention): it runs before
// any AI call, per job. Originally one workflow-wide constant; now each
// organization has its own cap (organizations.daily_job_limit — see
// supabase/schema.sql), resolved per job by "Load Org Config" and used by
// "Check Daily Usage" below, so one organization's own limit can be raised or
// lowered without a workflow rebuild+push and without affecting any other
// organization on the same deployment. DEFAULT_DAILY_JOB_LIMIT is only the
// fallback for the (should-never-happen, since the column is NOT NULL
// DEFAULT 12) case where an organization's own value is somehow missing.
// Deliberately counts existing loan_jobs rows (created_at already indexed)
// rather than adding a new counter table — the whole point is to keep this
// small.
const DEFAULT_DAILY_JOB_LIMIT = 12;
const DAILY_LIMIT_MESSAGE = 'Daily job limit reached for this organization';
// Stable, machine-readable companion to DAILY_LIMIT_MESSAGE: loan_jobs.error_code,
// read verbatim by the API and the Next.js UI instead of pattern-matching the
// human-readable message above, whose wording is free to change.
const DAILY_LIMIT_ERROR_CODE = 'daily_limit_reached';

// --- Supabase glue (update-5 section 3) ------------------------------------
//
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / SUPABASE_STORAGE_BUCKET are
// container environment variables of the n8n service (deploy/oracle/.env, same
// as DB_POSTGRESDB_PASSWORD and N8N_ENCRYPTION_KEY) — never baked into this
// workflow JSON. Every node below reads them independently via $env rather
// than passing the key through item data, so it never lands in n8n's
// execution history/DB in plaintext.
//
// Flow: Webhook receives { job_id } -> Load Job (atomically claims the row:
// uploaded -> extracting) -> Load Org Config -> Check Daily Usage (circuit
// breaker) -> Download Borrower Documents (from Supabase Storage, replaces the old
// local-glob Read node) -> the existing extraction/calculation/narrative
// pipeline, UNCHANGED -> Mark Drafting (also stores extracted_json) -> ... ->
// Build Memo Placeholders -> Build Sheet Row -> Append Row to Master Sheet ->
// Copy Template -> Update Doc -> Export Doc As PDF -> Upload PDF To Storage ->
// Update Job (Results) (stores draft_memo_json, output_sheet_url,
// output_doc_url, output_doc_pdf_url, and status=done together — deliberately
// fully sequential, not parallel; see that node's own notes for the exact
// race this shape was designed to avoid, first found and fixed on the Sheets
// branch, then applied proactively to Docs before it could bite the same
// way). Copy Template/Update Doc use onError: continueRegularOutput so a
// Docs API hiccup on any single loan can't block Update Job (Results), which
// must always run.
//
// Failures inside the guarded nodes are routed to "Mark Job Failed" (see
// below), which sets status='error'. Failures outside them (n8n itself dying
// mid-run) leave the row at extracting/drafting; the API reports such a job
// as `stalled` after JOB_STALL_MINUTES (frontend/index.mjs).

const loadJob = `
const jobId = ($json.body && $json.body.job_id) || $json.job_id;
if (!jobId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(jobId))) {
  throw new Error('Webhook payload "job_id" is missing or not a UUID. Expected POST body: { "job_id": "<uuid>" }.');
}

const SUPABASE_URL = $env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = $env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set on the n8n container.');
}

// Claim the job atomically, before any AI call: one PATCH moves the row from
// 'uploaded' to 'extracting' and returns it. A replayed or duplicated webhook
// for a job that is already running, done, reviewed or failed matches no row,
// so it claims nothing -- and then this node returns NO items, which ends the
// execution here: no AI call is billed and no stored draft or review is
// overwritten. Deliberately not a throw: that would route to "Mark Job
// Failed" and could flip a job another execution is still processing.
const claimed = await this.helpers.httpRequest({
  method: 'PATCH',
  url: SUPABASE_URL + '/rest/v1/loan_jobs',
  qs: { id: 'eq.' + jobId, status: 'eq.uploaded', select: '*' },
  headers: {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  },
  body: { status: 'extracting' },
  json: true,
});

if (!Array.isArray(claimed) || claimed.length === 0) {
  return [];
}

const job = claimed[0];
if (!Array.isArray(job.input_file_refs) || job.input_file_refs.length === 0) {
  throw new Error('loan_jobs.' + jobId + '.input_file_refs is empty — nothing to process.');
}

// Multi-tenancy. This workflow reads Storage with service_role, which bypasses
// Row Level Security, so it is the one component that would happily read another
// organization's documents if a job pointed at them. The database refuses to
// store such a job (CHECK on loan_jobs.input_file_refs); this re-checks anyway,
// because this is the place the mistake would do damage. Every file must sit
// directly in THIS job's own folder: <org_id>/inputs/<job_id>/<name>.
if (!job.org_id) {
  throw new Error('loan_jobs.' + jobId + ' has no org_id — refusing to process a job that belongs to no organization.');
}
const ownFolder = job.org_id + '/inputs/' + jobId + '/';
const stray = job.input_file_refs.filter((r) =>
  typeof r !== 'string' || !r.startsWith(ownFolder) || r.length === ownFolder.length || r.slice(ownFolder.length).includes('/'));
if (stray.length > 0) {
  throw new Error('loan_jobs.' + jobId + '.input_file_refs has ' + stray.length + ' file(s) outside this job\\'s own folder (' + ownFolder + ') — refusing to read them.');
}

return [{ json: { jobId, orgId: job.org_id, inputFileRefs: job.input_file_refs } }];
`;

// Multi-tenant follow-up (2026-09-22): resolves the calling organization's own
// Google output targets so "Copy Template" / "Append Row to Master Sheet"
// below never fall back to a workflow-wide default or (worse) another
// organization's Drive folder/Sheet/Doc. Runs immediately after "Load Job",
// before "Check Daily Usage" and any AI call, so a misconfigured organization
// fails fast and cheaply rather than after billed Anthropic/Groq spend.
const loadOrgConfig = `
const { jobId, orgId } = $('Load Job').first().json;
const SUPABASE_URL = $env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = $env.SUPABASE_SERVICE_ROLE_KEY;

const rows = await this.helpers.httpRequest({
  method: 'GET',
  url: SUPABASE_URL + '/rest/v1/organizations',
  qs: { id: 'eq.' + orgId, select: 'name,google_drive_folder_id,master_sheet_id,template_doc_id,sheet_tab_name,daily_job_limit' },
  headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY },
  json: true,
});
const org = Array.isArray(rows) && rows[0];
if (!org) {
  throw new Error('organizations.' + orgId + ' not found — cannot resolve output targets for job ' + jobId + '.');
}

// Each organization owns its own Drive folder, master Sheet and memo template
// Doc (supabase/schema.sql) so that one bank's loan is never copied into or
// appended onto another bank's Drive resources. A newly-created organization
// has none of these set until an operator runs scripts/provision-tenant.mjs
// with --drive-folder/--sheet-id/--template-doc — refuse outright rather than
// silently falling back to some other value.
const missing = ['google_drive_folder_id', 'master_sheet_id', 'template_doc_id'].filter((k) => !org[k]);
if (missing.length > 0) {
  throw new Error(
    'organizations.' + orgId + ' ("' + (org.name || 'unnamed') + '") is missing ' + missing.join(', ') +
      ' — run scripts/provision-tenant.mjs to configure this organization\\'s Google output targets before it can process a job.'
  );
}

const sheetTabName = org.sheet_tab_name || 'Loan Pipeline';
// A1 range notation for "the whole tab, by name" -- single-quoted per Google's
// own convention for a title containing spaces, with any literal quote in the
// name itself doubled (A1 notation's own escaping rule), computed once here in
// plain JS rather than inline in the httpRequest node's expression.
const sheetRange = "'" + sheetTabName.replace(/'/g, "''") + "'";

// AI-cost circuit breaker (2026-09-22): this organization's own daily job cap.
// The database column is NOT NULL DEFAULT ${JSON.stringify(DEFAULT_DAILY_JOB_LIMIT)}, so org.daily_job_limit should
// always be a positive number — this is only a defensive fallback, not the
// normal path, for the same reason "Check Daily Usage" also falls back rather
// than throws: a missing/invalid cap here should not itself block a job, only
// a job count that has actually crossed a real cap should.
const dailyJobLimit = (typeof org.daily_job_limit === 'number' && org.daily_job_limit > 0) ? org.daily_job_limit : ${JSON.stringify(DEFAULT_DAILY_JOB_LIMIT)};

return [{
  json: {
    orgName: org.name || null,
    driveFolderId: org.google_drive_folder_id,
    masterSheetId: org.master_sheet_id,
    templateDocId: org.template_doc_id,
    sheetTabName,
    sheetRange,
    dailyJobLimit,
  },
}];
`;

const checkDailyUsage = `
const { jobId, orgId } = $('Load Job').first().json;
const SUPABASE_URL = $env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = $env.SUPABASE_SERVICE_ROLE_KEY;
// Per-organization cap resolved by "Load Org Config" (organizations.daily_job_limit).
const DAILY_JOB_LIMIT = $('Load Org Config').first().json.dailyJobLimit;

// Runs before any AI call. Counts today's OTHER loan_jobs rows OF THIS
// ORGANIZATION (this job's own 'uploaded' row already exists by the time the
// webhook fires, so it's excluded) — a simple circuit breaker, not a metering
// system, per update-6 section 3. Per organization, so that one bank using up
// its own allowance cannot lock the other banks on the same deployment out,
// and so one organization's cap can be raised or lowered independently (see
// scripts/provision-tenant.mjs --daily-limit). A blocked job still counts
// once it's rejected, which is fine: the lockout should hold for the rest of
// the day either way.
const startOfDayUtc = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
const rows = await this.helpers.httpRequest({
  method: 'GET',
  url: SUPABASE_URL + '/rest/v1/loan_jobs',
  qs: { created_at: 'gte.' + startOfDayUtc, id: 'neq.' + jobId, org_id: 'eq.' + orgId, select: 'id' },
  headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY },
  json: true,
});
const countToday = Array.isArray(rows) ? rows.length : 0;

if (countToday >= DAILY_JOB_LIMIT) {
  await this.helpers.httpRequest({
    method: 'PATCH',
    url: SUPABASE_URL + '/rest/v1/loan_jobs',
    qs: { id: 'eq.' + jobId },
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: {
      status: 'error',
      error_message: ${JSON.stringify(DAILY_LIMIT_MESSAGE)} + ' (' + DAILY_JOB_LIMIT + '/day)',
      error_code: ${JSON.stringify(DAILY_LIMIT_ERROR_CODE)},
    },
    json: true,
  });
  throw new Error('Daily trial limit reached (' + countToday + '/' + DAILY_JOB_LIMIT + ') — blocked job ' + jobId + ' before any AI calls.');
}

return $input.all();
`;

const downloadBorrowerDocuments = `
const { jobId, orgId, inputFileRefs } = $('Load Job').first().json;
const SUPABASE_URL = $env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = $env.SUPABASE_SERVICE_ROLE_KEY;
const BUCKET = $env.SUPABASE_STORAGE_BUCKET || 'loan-documents';

const results = [];
for (const path of inputFileRefs) {
  const buffer = await this.helpers.httpRequest({
    method: 'GET',
    url: SUPABASE_URL + '/storage/v1/object/' + BUCKET + '/' + path,
    headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY },
    encoding: 'arraybuffer',
    returnFullResponse: false,
  });
  const filename = path.split('/').pop() || path;
  const binaryData = await this.helpers.prepareBinaryData(Buffer.from(buffer), filename, 'application/pdf');
  // jobId/orgId are carried on every item so "Build Anthropic Request" can
  // assert, right before the one AI call that sees these documents, that every
  // item it is about to send really belongs to this execution's own job and
  // organization — see that node for why.
  results.push({ json: { jobId, orgId, filename }, binary: { data: binaryData } });
}

if (results.length === 0) {
  throw new Error('No documents downloaded from Supabase Storage for job ' + jobId + '.');
}

return results;
`;

const markDrafting = `
const jobId = $('Load Job').first().json.jobId;
const extracted = $input.first().json;
const SUPABASE_URL = $env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = $env.SUPABASE_SERVICE_ROLE_KEY;

await this.helpers.httpRequest({
  method: 'PATCH',
  url: SUPABASE_URL + '/rest/v1/loan_jobs',
  qs: { id: 'eq.' + jobId },
  headers: {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY,
    'Content-Type': 'application/json',
    Prefer: 'return=minimal',
  },
  body: { status: 'drafting', extracted_json: extracted },
  json: true,
});

return $input.all();
`;

// Minimum-viable error path (2026-08-27). Every fallible node from "Load Job"
// through "Append Row to Master Sheet", plus the terminal "Update Job (Results)",
// has onError:'continueErrorOutput' and
// routes its error output here, so a pipeline failure flips the loan_jobs row
// to status='error' with a real message instead of leaving it silently stuck
// at 'extracting'/'drafting' (which is exactly what happened when Groq
// decommissioned llama-3.3-70b-versatile — the Merge Narrative throw failed the
// n8n execution but never touched the row, and the frontend polled 'drafting'
// forever). This is deliberately targeted, not a full n8n Error Workflow: it
// only catches throws inside those wired nodes, runs in the SAME execution (so
// $('Load Job') / $('Webhook') are still resolvable), and re-throws at the end
// so the execution itself is still recorded as failed. The four Google
// Docs/PDF nodes keep their existing onError:'continueRegularOutput' (a Docs
// hiccup must not fail the job) and are not wired here.
const markJobFailed = `
const SUPABASE_URL = $env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = $env.SUPABASE_SERVICE_ROLE_KEY;

let jobId = null;
try { jobId = $('Load Job').first().json.jobId; } catch (e) {}
if (!jobId) {
  try {
    const wh = $('Webhook').first().json || {};
    jobId = (wh.body && wh.body.job_id) || wh.job_id || null;
  } catch (e) {}
}

const item = $input.first() || {};
const errObj = (item.json && item.json.error) || {};
const failedNode =
  (errObj.node && (errObj.node.name || errObj.node)) ||
  (errObj.context && errObj.context.nodeCause) ||
  'unknown node';
const rawMsg =
  errObj.message ||
  errObj.description ||
  (typeof errObj === 'string' ? errObj : '') ||
  JSON.stringify(errObj).slice(0, 400) ||
  'unknown error';
const message = ('Pipeline failed at "' + failedNode + '": ' + rawMsg).slice(0, 800);

if (jobId) {
  try {
    await this.helpers.httpRequest({
      method: 'PATCH',
      url: SUPABASE_URL + '/rest/v1/loan_jobs',
      // Only flip rows that are still mid-flight — never clobber a 'done' row.
      qs: { id: 'eq.' + jobId, status: 'in.(uploaded,extracting,drafting)' },
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: { status: 'error', error_message: message },
      json: true,
    });
  } catch (patchErr) {
    throw new Error('Pipeline failed AND could not PATCH loan_jobs ' + jobId + ' to error: ' +
      (patchErr && patchErr.message) + ' | original: ' + message);
  }
}

// Re-throw so the n8n execution is still recorded as failed (visibility in the
// executions list). The loan_jobs row is now correctly 'error' regardless.
throw new Error(message + (jobId ? ' [loan_jobs ' + jobId + ' set to error]' : ' [no job_id resolved — row NOT updated]'));
`;

const updateJobResults = `
const jobId = $('Load Job').first().json.jobId;
// Read by name, not $input — this node now runs after "Upload PDF To Storage"
// (see build-workflow.mjs notes), not directly off "Build Memo Placeholders",
// so $input would be the Storage upload response, not the memo.
const merged = $('Build Memo Placeholders').first().json;
const SUPABASE_URL = $env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = $env.SUPABASE_SERVICE_ROLE_KEY;

// PDF export step: onError continueRegularOutput on both "Export Doc As PDF"
// and "Upload PDF To Storage" means a failure there leaves no binary/success
// signal reaching this node rather than throwing -- pdfUrl just comes out
// null in that case, same defensive shape as docUrl below. pdfUrl is only ever
// non-null when Storage confirmed the upload (the response carries Key), which
// is what lets the frontend trust the stored column instead of probing Storage.
const uploadNode = $('Upload PDF To Storage').first();
const pdfUploadOk = !!(uploadNode && uploadNode.json && uploadNode.json.Key);
const pdfUrl = pdfUploadOk ? '/api/jobs/' + jobId + '/pdf' : null;

// update-7 item 1: Copy Template's own output carries the per-loan doc id
// (onError: continueRegularOutput means a Docs failure leaves .id undefined
// here rather than throwing — docUrl just comes out null in that case).
const copyTemplateResult = $('Copy Template').first();
const docId = copyTemplateResult && copyTemplateResult.json && copyTemplateResult.json.id;
const docUrl = docId ? 'https://docs.google.com/document/d/' + docId + '/edit' : null;

// Multi-tenant follow-up: this organization's own spreadsheet, not a
// workflow-wide constant — see "Load Org Config".
const masterSheetId = $('Load Org Config').first().json.masterSheetId;
const sheetUrl = 'https://docs.google.com/spreadsheets/d/' + masterSheetId + '/edit';

// ONE PATCH sets status='done' and every output_* column together. Both URL
// columns are defined by supabase/schema.sql, so there is deliberately no
// fallback that retries without them: an earlier three-tier "self-healing"
// PATCH existed only because those columns had not been added to the live
// table yet, and a fallback like that turns schema drift into a job that
// reaches 'done' with its links silently missing. If this PATCH fails the job
// must not read as done -- this node is error-guarded, so "Mark Job Failed"
// sets status='error' with the reason instead of leaving the row at 'drafting'.
try {
  await this.helpers.httpRequest({
    method: 'PATCH',
    url: SUPABASE_URL + '/rest/v1/loan_jobs',
    qs: { id: 'eq.' + jobId },
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: {
      status: 'done',
      draft_memo_json: merged,
      output_sheet_url: sheetUrl,
      output_doc_url: docUrl,
      output_doc_pdf_url: pdfUrl,
    },
    json: true,
  });
} catch (e) {
  throw new Error('Could not write results to loan_jobs ' + jobId + ': ' + (e && e.message) +
    ' -- if loan_jobs lacks output_doc_url / output_doc_pdf_url, apply supabase/schema.sql first.');
}

return [{ json: merged }];
`;

const PREAMBLE =
  '// ---------------------------------------------------------------------\n' +
  '// GENERATED — do not edit here. Edit n8n/lib/extraction-core.js (or the\n' +
  '// schema / config / system prompt) and run `node n8n/build-workflow.mjs`,\n' +
  '// then re-import this workflow.\n' +
  '// ---------------------------------------------------------------------\n' +
  'const LOAN_SCHEMA = ' + JSON.stringify(schema, null, 2) + ';\n\n' +
  'const UNDERWRITER_SYSTEM_PROMPT = ' + JSON.stringify(systemPrompt) + ';\n\n' +
  'const UNDERWRITING_CONFIG = ' + JSON.stringify(config, null, 2) + ';\n\n' +
  core +
  '\n// --- node body ---------------------------------------------------------\n';

const buildRequest = PREAMBLE + `
// Collect every PDF the Read node produced into one request, so the model can
// cross-reference the tax return against the financial statements.
const { jobId: expectedJobId, orgId: expectedOrgId } = $('Load Job').first().json;
const items = $input.all();

// This is the one place a document actually leaves the pipeline for a third
// party (Anthropic). n8n gives every webhook call its own isolated execution,
// so items here can only ever be this same execution's own "Download Borrower
// Documents" output in practice -- but that is an inference about how n8n
// behaves, not something enforced by this code. Assert it directly instead of
// trusting the inference: every item must be tagged with THIS execution's own
// jobId/orgId (set by "Download Borrower Documents" from "Load Job"), so a
// future refactor that ever merges in data from another node/execution fails
// loudly here rather than silently sending another organization's borrower
// documents to the model.
for (let i = 0; i < items.length; i++) {
  const tag = items[i].json || {};
  if (tag.jobId !== expectedJobId || tag.orgId !== expectedOrgId) {
    throw new Error(
      'Refusing to build the extraction request: item ' + i + ' is tagged job=' + tag.jobId + '/org=' + tag.orgId +
        ', not this execution\\'s job=' + expectedJobId + '/org=' + expectedOrgId +
        '. Sending it to the AI provider would leak another job\\'s or organization\\'s documents.'
    );
  }
}

const documents = [];

for (let i = 0; i < items.length; i++) {
  const binary = items[i].binary && items[i].binary.data;
  if (!binary) continue;

  // n8n holds binary in memory as base64; in filesystem mode it does not, so
  // prefer the helper and fall back to the in-memory field.
  let base64;
  try {
    base64 = (await this.helpers.getBinaryDataBuffer(i, 'data')).toString('base64');
  } catch (e) {
    base64 = binary.data;
  }
  documents.push({ filename: binary.fileName || ('document-' + (i + 1) + '.pdf'), base64 });
}

if (documents.length === 0) {
  throw new Error('No PDFs reached this node. Check "Download Borrower Documents" and the job input_file_refs.');
}

const totalMb = documents.reduce((n, d) => n + d.base64.length * 0.75, 0) / (1024 * 1024);
if (totalMb > 30) {
  throw new Error(
    'Borrower file is ~' + totalMb.toFixed(1) + ' MB across ' + documents.length +
      ' documents, over the 32 MB request limit. Split the run or drop non-essential documents.'
  );
}

const requestBody = buildRequestBody(documents, null);

return [{
  json: {
    requestBody,
    sourceFilenames: documents.map(d => d.filename),
    documentCount: documents.length,
    totalMegabytes: Number(totalMb.toFixed(2)),
  },
}];
`;

const parseResponse = PREAMBLE + `
const built = $('Build Anthropic Request').first().json;
const apiResponse = $input.first().json;

const parsed = parseAnthropicResponse(apiResponse);

// coerceNumerics returns a new object; schema issues, coercions and the
// max_tokens warning travel with the draft (_pipeline.validation, set by
// "Calculations") and become review flags in review/index.mjs.
const coercionLog = [];
const extracted = coerceNumerics(parsed.extracted, LOAN_SCHEMA, '', coercionLog);

const schemaIssues = validateAgainstSchema(extracted);

return [{
  json: {
    extracted,
    sourceFilenames: built.sourceFilenames,
    validation: {
      schema_issues: schemaIssues,
      coercions: coercionLog,
      warnings: parsed.warnings,
    },
    api_meta: parsed.meta,
  },
}];
`;

const calculations = PREAMBLE + `
const item = $input.first();
const extracted = item.json.extracted;
const sourceFilenames = item.json.sourceFilenames;

// Thresholds are applied from config here, authoritatively — never from the model.
const result = computeDerivedFields(extracted, sourceFilenames);

const review = result.extraction_meta.fields_needing_review;
if (result.financial_analysis.dscr === null && review.indexOf('financial_analysis.dscr') === -1) {
  review.push('financial_analysis.dscr');
}
if (result.collateral.ltv_pct === null && review.indexOf('collateral.ltv_pct') === -1) {
  review.push('collateral.ltv_pct');
}

return [{
  json: {
    ...result,
    _pipeline: {
      job_id: $('Load Job').first().json.jobId,
      org_id: $('Load Job').first().json.orgId,
      source_files: sourceFilenames,
      validation: item.json.validation,
      api_meta: item.json.api_meta,
    },
  },
}];
`;

// --- drafting (update-4 section 3): narrative-only AI call, everything else
// populated directly from the validated JSON, no AI call, no drift risk. -----

const DRAFTING_PREAMBLE =
  '// ---------------------------------------------------------------------\n' +
  '// GENERATED — do not edit here. Edit n8n/lib/drafting-core.js and run\n' +
  '// `node n8n/build-workflow.mjs`, then re-import this workflow.\n' +
  '// ---------------------------------------------------------------------\n' +
  'const LOAN_SCHEMA = ' + JSON.stringify(schema, null, 2) + ';\n\n' +
  'const UNDERWRITER_SYSTEM_PROMPT = ' + JSON.stringify(systemPrompt) + ';\n\n' +
  draftingCore +
  '\n// --- node body ---------------------------------------------------------\n';

const buildNarrativeRequest = DRAFTING_PREAMBLE + `
const computed = $input.first().json;

// Same tenant-isolation backstop as "Build Anthropic Request": this is the
// other of the two places borrower-derived context leaves the pipeline for a
// third party (Groq). "Calculations" tagged computed._pipeline with this same
// execution's own job_id/org_id; refuse rather than send it if that ever
// disagrees with "Load Job"'s own record for this run.
const expected = $('Load Job').first().json;
const tag = (computed && computed._pipeline) || {};
if (tag.job_id !== expected.jobId || tag.org_id !== expected.orgId) {
  throw new Error(
    'Refusing to build the narrative request: upstream data is tagged job=' + tag.job_id + '/org=' + tag.org_id +
      ', not this execution\\'s job=' + expected.jobId + '/org=' + expected.orgId +
      '. Sending it to the AI provider would leak another job\\'s or organization\\'s data.'
  );
}

// Option 1 (mirrored from run-local.mjs): narrative goes to
// Groq, not Anthropic — this call never sees a PDF, only already-validated
// JSON text, so Groq's lack of native PDF support (the reason it's not used
// for extraction) doesn't apply here.
const narrativeRequestBody = buildGroqNarrativeRequestBody(computed);
return [{ json: { narrativeRequestBody, computed } }];
`;

const mergeNarrativeCode = DRAFTING_PREAMBLE + `
const computed = $('Build Narrative Request').first().json.computed;
const apiResponse = $input.first().json;
const parsed = parseGroqNarrativeResponse(apiResponse);
// parsed.issues (shape normalisation, truncation) are stored as
// _narrative_issues and become review flags.
const merged = mergeNarrative(computed, parsed.narrative, parsed.issues);
return [{ json: { merged, narrativeMeta: parsed.meta } }];
`;

const buildPlaceholders = DRAFTING_PREAMBLE + `
const merged = $input.first().json.merged;
const { tokens, warnings } = buildMemoPlaceholders(merged);
// docsApiRequests feeds "Update Doc" (a plain HTTP Request node calling
// documents.batchUpdate directly — see that node's notes for why).
const docsApiRequests = buildDocsApiBatchUpdateRequests(tokens);

// Same convention as Calculations' _pipeline: the schema-shaped object stays
// clean at the top level; pipeline-only detail lives in a namespaced key.
return [{
  json: {
    ...merged,
    _drafting: { tokens, warnings, docsApiRequests },
  },
}];
`;

const buildSheetRowCode = DRAFTING_PREAMBLE + `
const jobId = $('Load Job').first().json.jobId;
const memo = $input.first().json;
const tokens = memo._drafting.tokens;
// Numeric columns carry numbers from the memo; text columns carry text that
// "Append Row to Master Sheet" sends with valueInputOption=RAW, so a borrower
// name such as "=HYPERLINK(...)" is stored as text, never run as a formula.
const row = buildSheetRow(jobId, tokens, memo);
// "Append Row to Master Sheet" is now a raw Sheets API values.append call
// (see that node) against whichever spreadsheet this job's organization owns,
// resolved only at runtime — it can no longer rely on the native Sheets
// node's "Map Automatically" matching row values to column headers by name
// at design time. Emit an explicit array in a fixed column order instead;
// every organization's own copy of the master sheet must keep this same
// header order (see supabase/SETUP.md).
const SHEET_COLUMNS = ['Job ID', 'Processed At', 'Borrower', 'Loan Amount', 'DSCR', 'DSCR (Before Distributions)', 'LTV %', 'Guarantor Summary', 'Narrative Summary'];
const values = SHEET_COLUMNS.map((c) => (row[c] === undefined ? null : row[c]));
return [{ json: { row, values } }];
`;

const workflow = {
  name: 'SBA 7(a) underwriting draft pipeline (human review required)',
  nodes: [
    {
      parameters: {
        httpMethod: 'POST',
        path: 'loan-job',
        responseMode: 'onReceived',
        authentication: 'headerAuth',
        options: {},
      },
      id: 'a1000000-0000-4000-8000-000000000001',
      name: 'Webhook',
      type: 'n8n-nodes-base.webhook',
      typeVersion: 2.1,
      position: [-460, 300],
      credentials: { httpHeaderAuth: WEBHOOK_SECRET_CREDENTIAL },
      notes:
        'update-5 section 3: replaces Manual Trigger. POST { "job_id": "<uuid>" }. ' +
        'responseMode is onReceived — the pipeline takes well over 30s (real Anthropic/Groq ' +
        'calls), so this acks immediately rather than holding the HTTP connection open; the ' +
        'frontend is expected to poll the loan_jobs row for status, not wait on this response. ' +
        'Attach a Header Auth credential (the X-Webhook-Secret header the API sends, ' +
        'N8N_WEBHOOK_SECRET) so nobody else can trigger billed API calls through this URL. ' +
        '"Load Job" then claims the job atomically, so a replayed request does nothing.',
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: loadJob },
      id: 'a1000000-0000-4000-8000-00000000001a',
      name: 'Load Job',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [-240, 300],
      notes:
        'Claims the loan_jobs row atomically (PATCH status=eq.uploaded -> extracting, return=representation); ' +
        'if nothing was claimed (replayed webhook, job already running or finished) it returns no items and ' +
        'the execution ends before any AI call. Validates input_file_refs is non-empty. ' +
        'Multi-tenancy: also requires the job to have an org_id and every input file to sit directly in ' +
        'this job\'s own <org_id>/inputs/<job_id>/ folder, and passes orgId on. This workflow reads Storage ' +
        'with service_role (no RLS), so it must not trust what a job points at; the database CHECK is the ' +
        'first line, this is the second.',
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: loadOrgConfig },
      id: 'a1000000-0000-4000-8000-000000000021',
      name: 'Load Org Config',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [-130, 300],
      notes:
        'Multi-tenant follow-up (2026-09-22): resolves this job\'s organization\'s own Google Drive ' +
        'folder / master Sheet / memo template Doc (organizations.google_drive_folder_id / ' +
        '.master_sheet_id / .template_doc_id / .sheet_tab_name) so "Copy Template" and "Append Row to ' +
        'Master Sheet" further down never fall back to a shared default or another organization\'s Drive ' +
        'resources -- a gap found once multi-tenant RLS landed (every organization was ' +
        'still sharing one workflow-wide GOOGLE_DOC_TEMPLATE_ID / GOOGLE_SHEET_MASTER_ID). Also resolves ' +
        '(same query) this organization\'s own daily_job_limit for "Check Daily Usage" right after -- an ' +
        'AI-cost/abuse circuit breaker, not an output target, so it has its own safe fallback ' +
        '(' + DEFAULT_DAILY_JOB_LIMIT + ') and is never a reason this node refuses the job outright. Runs immediately ' +
        'after "Load Job" and before "Check Daily Usage" / any AI call, so an unconfigured organization ' +
        'fails fast and cheaply. Refuses outright (throws, routed to "Mark Job Failed") if the organization ' +
        'is missing any of the three Drive/Sheet/Doc IDs -- see scripts/provision-tenant.mjs to set them.',
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: checkDailyUsage },
      id: 'a1000000-0000-4000-8000-000000000018',
      name: 'Check Daily Usage',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [-130, 440],
      notes:
        'update-6 section 3: circuit breaker, not a metering system. AI security / API abuse ' +
        'prevention: runs before any AI call — counts today\'s other loan_jobs rows (indexed on ' +
        'created_at already) against this job\'s own organization\'s daily_job_limit (resolved by ' +
        '"Load Org Config"; falls back to ' + DEFAULT_DAILY_JOB_LIMIT + ' if that is ever missing — see ' +
        'supabase/schema.sql). Over limit: PATCHes status=error/error_message/error_code (' +
        '"' + DAILY_LIMIT_ERROR_CODE + '") on this job and throws, stopping the branch before any ' +
        'Anthropic/Groq spend. error_code is what the frontend actually checks (2026-09-22) — ' +
        'error_message\'s wording is free to change (it now includes the org\'s own limit, "(N/day)") ' +
        'without silently breaking that check again, unlike the exact-string match it replaced. This is ' +
        'the authoritative enforcement — ' +
        'the frontend\'s own pre-upload check (frontend/index.mjs handleCreateUploads) is advisory only, ' +
        'to avoid a wasted upload, and cannot be relied on for cost control by itself (nothing stops a ' +
        'caller from hitting the webhook directly).',
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: downloadBorrowerDocuments },
      id: 'a1000000-0000-4000-8000-000000000002',
      name: 'Download Borrower Documents',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [200, 300],
      notes:
        'Replaces the old local-glob Read node — pulls each file in input_file_refs from ' +
        'Supabase Storage and attaches it as binary data, one item per file, in the exact ' +
        'shape "Build Anthropic Request" already expects. That node needed zero changes.',
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: buildRequest },
      id: 'a1000000-0000-4000-8000-000000000003',
      name: 'Build Anthropic Request',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [420, 300],
    },
    {
      parameters: {
        method: 'POST',
        url: 'https://api.anthropic.com/v1/messages',
        authentication: 'genericCredentialType',
        genericAuthType: 'httpHeaderAuth',
        sendHeaders: true,
        headerParameters: {
          parameters: [
            { name: 'anthropic-version', value: '2023-06-01' },
            { name: 'content-type', value: 'application/json' },
          ],
        },
        sendBody: true,
        specifyBody: 'json',
        jsonBody: '={{ JSON.stringify($json.requestBody) }}',
        options: {
          timeout: MODEL_CALL_TIMEOUT_MS,
          response: { response: { responseFormat: 'json' } },
        },
      },
      id: 'a1000000-0000-4000-8000-000000000004',
      name: 'Anthropic Messages',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.4,
      position: [640, 300],
      ...MODEL_CALL_RETRY,
      credentials: { httpHeaderAuth: ANTHROPIC_CREDENTIAL },
      notes:
        'Credential: Header Auth named "Anthropic x-api-key" — Name = x-api-key, ' +
        'Value = the API key. Retries (SBA-M5): an HTTP error (429, 5xx/529 overloaded, a network ' +
        'error or the timeout) fails the node and n8n retries it, ' + MODEL_CALL_RETRY.maxTries +
        ' attempts in all, ' + MODEL_CALL_RETRY.waitBetweenTries / 1000 + ' s apart (fixed wait; n8n has ' +
        'no exponential backoff). A non-transient 4xx is retried too (n8n cannot tell them apart) but ' +
        'is not billed. After the last attempt the error goes to "Mark Job Failed".',
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: parseResponse },
      id: 'a1000000-0000-4000-8000-000000000005',
      name: 'Parse & Validate',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [860, 300],
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: calculations },
      id: 'a1000000-0000-4000-8000-000000000006',
      name: 'Calculations',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [1080, 300],
      notes: 'DSCR, LTV, and threshold comparison. Thresholds come from config, never from the model.',
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: markDrafting },
      id: 'a1000000-0000-4000-8000-00000000001c',
      name: 'Mark Drafting',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [1300, 300],
      notes:
        'Stores extracted_json on the loan_jobs row and flips status to "drafting", then passes ' +
        'Calculations\' output through unchanged — Build Narrative Request still reads it via ' +
        '$input.first().json exactly as before.',
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: buildNarrativeRequest },
      id: 'a1000000-0000-4000-8000-000000000009',
      name: 'Build Narrative Request',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [1300, 520],
      notes:
        'update-4 section 3: the ONLY AI call in the drafting step. Drafts narrative_support ' +
        '(regarding_summary/strengths/weaknesses) only — grounded in the already-validated JSON, ' +
        'forbidden from introducing new figures. Everything else in the memo is populated directly ' +
        'from the JSON with no AI call, no drift risk.',
    },
    {
      parameters: {
        method: 'POST',
        url: 'https://api.groq.com/openai/v1/chat/completions',
        authentication: 'genericCredentialType',
        genericAuthType: 'httpHeaderAuth',
        sendHeaders: true,
        headerParameters: {
          parameters: [
            { name: 'content-type', value: 'application/json' },
          ],
        },
        sendBody: true,
        specifyBody: 'json',
        jsonBody: '={{ JSON.stringify($json.narrativeRequestBody) }}',
        options: {
          timeout: MODEL_CALL_TIMEOUT_MS,
          response: { response: { responseFormat: 'json' } },
        },
      },
      id: 'a1000000-0000-4000-8000-000000000010',
      name: 'Groq Chat Completions (Narrative)',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.4,
      position: [1520, 520],
      ...MODEL_CALL_RETRY,
      credentials: { httpHeaderAuth: GROQ_CREDENTIAL },
      notes:
        'Fixed this round: was wired to Anthropic (never actually matched the tested ' +
        'Anthropic+Groq combination). Credential: Header Auth named "Groq Bearer Token" — ' +
        'Name = Authorization, Value = "Bearer <the Groq API key>" (Groq\'s chat completions ' +
        'endpoint is OpenAI-compatible and expects a Bearer token, not x-api-key). Endpoint + ' +
        'auth header confirmed against console.groq.com\'s own docs, same as run-local.mjs\'s ' +
        'callGroq(). Retries as for "Anthropic Messages".',
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: mergeNarrativeCode },
      id: 'a1000000-0000-4000-8000-000000000011',
      name: 'Merge Narrative',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [1740, 520],
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: buildPlaceholders },
      id: 'a1000000-0000-4000-8000-000000000012',
      name: 'Build Memo Placeholders',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [1960, 520],
      notes:
        'Deterministic — no AI call. Formats every fact-based field (money/percent/DSCR/dates) and ' +
        'builds the {{TOKEN}} -> value map for the Google Docs replaceAll actions. A null value ' +
        'renders as a visible "[NOT FOUND]" marker, never blank, so a gap cannot silently disappear ' +
        'in the rendered memo.',
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: updateJobResults },
      id: 'a1000000-0000-4000-8000-00000000001d',
      name: 'Update Job (Results)',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [2180, 300],
      notes:
        'update-5 section 3 / update-6 section 2 / update-7 item 1: stores draft_memo_json, ' +
        'output_sheet_url, output_doc_url, output_doc_pdf_url, and flips status to "done" — all in ONE PATCH, ' +
        'deliberately. An earlier version set output_sheet_url in a separate node running in ' +
        'PARALLEL with this one; a real race was caught live testing the frontend (status flipped ' +
        'to "done" before the Sheets branch\'s separate write landed, so the frontend stopped ' +
        'polling with no sheet link yet). Fixed by moving this node to run AFTER "Append Row to ' +
        'Master Sheet" instead of directly off "Build Memo Placeholders", and folding ' +
        'output_sheet_url into this same PATCH. The same shape was applied proactively to the Docs ' +
        'branch when it was re-enabled (this node now runs after "Update Doc" too) rather than ' +
        'waiting to rediscover the identical race — status=done now provably means the sheet row ' +
        'AND the doc (and its PDF, when export succeeded) both already exist. output_doc_url and ' +
        'output_doc_pdf_url are real loan_jobs columns (supabase/schema.sql) written in the same PATCH ' +
        'with no fallback: a failed write routes to "Mark Job Failed" (status="error" + reason) rather ' +
        'than reaching "done" with the links silently missing. output_doc_pdf_url is only non-null when ' +
        '"Upload PDF To Storage" confirmed the upload, which is what lets the frontend trust the column ' +
        'instead of probing Storage. Reads merged by node name ($(\'Build Memo Placeholders\')), not ' +
        '$input, since $input here is now the Storage upload response.',
    },
    {
      parameters: {
        method: 'POST',
        url: '={{ "https://www.googleapis.com/drive/v3/files/" + $("Load Org Config").first().json.templateDocId + "/copy?fields=id,name" }}',
        authentication: 'predefinedCredentialType',
        nodeCredentialType: 'googleDriveOAuth2Api',
        sendBody: true,
        specifyBody: 'json',
        jsonBody:
          '={{ JSON.stringify({ ' +
          'name: ((($("Build Memo Placeholders").first().json.loan_summary && ' +
          '$("Build Memo Placeholders").first().json.loan_summary.borrower_legal_name) || "Borrower") + " — SBA Credit Memo Draft"), ' +
          'parents: [ $("Load Org Config").first().json.driveFolderId ] ' +
          '}) }}',
        options: {
          timeout: 60000,
          response: { response: { responseFormat: 'json' } },
        },
      },
      id: 'a1000000-0000-4000-8000-000000000013',
      name: 'Copy Template',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.4,
      position: [2180, 700],
      onError: 'continueRegularOutput',
      disabled: false,
      credentials: { googleDriveOAuth2Api: GOOGLE_DRIVE_CREDENTIAL },
      notes:
        'Multi-tenant follow-up (2026-09-22): rebuilt as a raw HTTP Request node calling Drive API v3 ' +
        'files.copy directly, same pattern as "Update Doc"/"Export Doc As PDF" below and for the same ' +
        'reason -- fileId (templateDocId) and the destination folder (driveFolderId) are now resolved ' +
        'per job from "Load Org Config" (organizations.template_doc_id / .google_drive_folder_id), not a ' +
        'single build-time GOOGLE_DOC_TEMPLATE_ID. The native Google Drive node\'s "copy" operation picks ' +
        'its destination folder through a design-time resource-locator field (sameFolder / a cached-name ' +
        'picker), which has no clean way to take a value that differs per organization and is only known ' +
        'at runtime; files.copy\'s own `parents` array in the request body does this directly in one call ' +
        '(https://developers.google.com/drive/api/reference/rest/v3/files/copy). `?fields=id,name` keeps ' +
        '"Update Doc"\'s existing `$json.id` reference (Copy Template\'s output) working unchanged -- see ' +
        'that node\'s notes. Credential is still "Google Drive account 3" via predefinedCredentialType, ' +
        'same connection as before (n8n uses one shared Google connection for every organization; each ' +
        'organization\'s own folder/template must be shared with that connection\'s account -- see ' +
        'supabase/SETUP.md). onError stays continueRegularOutput so a Docs API hiccup on any single loan ' +
        'cannot block the "Update Job (Results)" branch, which must always run. NOT yet verified live ' +
        '(the parameter shape is drawn directly from Drive\'s documented REST API, not from opening this ' +
        'node in the n8n editor) -- run the same live temp-workflow check this project used for "Update ' +
        'Doc"/"Export Doc As PDF" before pushing.',
    },
    {
      parameters: {
        method: 'POST',
        url: '={{ "https://docs.googleapis.com/v1/documents/" + $json.id + ":batchUpdate" }}',
        authentication: 'predefinedCredentialType',
        nodeCredentialType: 'googleDocsOAuth2Api',
        sendBody: true,
        specifyBody: 'json',
        jsonBody: '={{ JSON.stringify({ requests: $("Build Memo Placeholders").first().json._drafting.docsApiRequests }) }}',
        options: { timeout: 120000 },
      },
      id: 'a1000000-0000-4000-8000-000000000014',
      name: 'Update Doc',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.4,
      position: [2400, 700],
      onError: 'continueRegularOutput',
      disabled: false,
      credentials: { googleDocsOAuth2Api: GOOGLE_DOCS_CREDENTIAL },
      notes:
        'update-7 item 1: DONE. Calls documents.batchUpdate directly with one replaceAllText request ' +
        'per token (buildDocsApiBatchUpdateRequests() in drafting-core.js) via a plain HTTP Request ' +
        'node, not the native n8n Google Docs node. Deliberate: the native node\'s "Update" operation ' +
        'needs its actionsUi parameter set via a whole-array expression, and opening that node in the ' +
        'n8n editor (verified live) silently collapses the expression into a static "Action Fields" ' +
        'summary — a live human edit would quietly break every future loan\'s replacement, and its ' +
        'credential-type requirement ("googleApi") didn\'t match what its own credential picker ' +
        'offered ("Google Docs OAuth2 API") either. The raw HTTP Request approach was proven live in a ' +
        'temp workflow (create + batchUpdate + independent GET read-back, 92/92 tokens confirmed) ' +
        'before being wired in here. $json.id is Copy Template\'s output (the newly ' +
        'copied doc\'s id from Drive\'s copy response). Credential is "Google Docs account 2" — see ' +
        '"Copy Template" notes for why this reuses an already-connected credential from last night\'s ' +
        'mix-up rather than a newly created one. onError stays continueRegularOutput, same reasoning ' +
        'as "Copy Template".',
    },
    {
      parameters: {
        method: 'GET',
        url:
          '={{ "https://www.googleapis.com/drive/v3/files/" + $("Copy Template").first().json.id + "/export" }}',
        authentication: 'predefinedCredentialType',
        nodeCredentialType: 'googleDriveOAuth2Api',
        sendQuery: true,
        queryParameters: { parameters: [{ name: 'mimeType', value: 'application/pdf' }] },
        options: {
          response: { response: { responseFormat: 'file', outputPropertyName: 'data' } },
        },
      },
      id: 'a1000000-0000-4000-8000-00000000001e',
      name: 'Export Doc As PDF',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.4,
      position: [2620, 700],
      onError: 'continueRegularOutput',
      disabled: false,
      credentials: { googleDriveOAuth2Api: GOOGLE_DRIVE_CREDENTIAL },
      notes:
        'PDF export step (this session). Drive API files.export, verified against Google\'s current ' +
        'docs before building (GET .../files/{id}/export?mimeType=application/pdf, raw binary ' +
        'response, 10MB export limit). Reads the doc id by name from "Copy Template" ($json here is ' +
        'Update Doc\'s batchUpdate response, which has documentId, not id — a real mistake caught ' +
        'before shipping, not after: an httpRequest node replaces $json with its own response, it does ' +
        'not pass the input through). responseFormat: "file" / outputPropertyName: "data" verified ' +
        'live in a temp workflow first (real PDF bytes, correct %PDF- magic bytes) before being wired ' +
        'in here. onError stays continueRegularOutput, same reasoning as Copy ' +
        'Template/Update Doc: a PDF export hiccup on one loan must not block "Update Job (Results)".',
    },
    {
      parameters: {
        method: 'POST',
        url:
          '={{ $env.SUPABASE_URL }}/storage/v1/object/{{ $env.SUPABASE_STORAGE_BUCKET || "loan-documents" }}' +
          '/{{ $("Load Job").first().json.orgId }}/outputs/{{ $("Load Job").first().json.jobId }}.pdf',
        sendBody: true,
        contentType: 'binaryData',
        inputDataFieldName: 'data',
        sendHeaders: true,
        headerParameters: {
          parameters: [
            { name: 'apikey', value: '={{ $env.SUPABASE_SERVICE_ROLE_KEY }}' },
            { name: 'Authorization', value: '=Bearer {{ $env.SUPABASE_SERVICE_ROLE_KEY }}' },
            { name: 'x-upsert', value: 'true' },
          ],
        },
        options: {},
      },
      id: 'a1000000-0000-4000-8000-00000000001f',
      name: 'Upload PDF To Storage',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.4,
      position: [2840, 700],
      onError: 'continueRegularOutput',
      disabled: false,
      notes:
        'Uploads the exported PDF bytes to the same Supabase Storage bucket input documents are read ' +
        'from, under <org_id>/outputs/<job_id>.pdf (the organization\'s own folder: Storage policies let ' +
        'the frontend read it only for members of that organization, and never write it). No predefined Supabase credential type exists in n8n, ' +
        'so auth is plain header params reading $env directly (same pattern as every other Supabase ' +
        'call in this workflow, all in Code nodes — this is the one exception, a plain httpRequest ' +
        'node, because sending a raw binary body needs contentType: "binaryData" + inputDataFieldName, ' +
        'which only the native node supports; a Code node calling this.helpers.httpRequest with a raw ' +
        'Buffer body was tried first and silently JSON-serialized the buffer instead of sending it raw ' +
        '(caught via an independent Storage read-back showing a byte count ~3.5x too large — real bug, ' +
        'found live, not assumed) before switching to this node type. Verified with a byte-exact ' +
        'independent read-back from Storage before being wired in here. "Update Job (Results)" reads ' +
        'this node\'s own response body (the Key field) by name to know whether the upload succeeded, ' +
        'not $input directly, since $input by the time that node runs is this response, not the memo.',
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: buildSheetRowCode },
      id: 'a1000000-0000-4000-8000-000000000015',
      name: 'Build Sheet Row',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [2180, 900],
      notes:
        'update-6 section 2: Sheets output branch. Deterministic — reuses the exact same ' +
        'already-formatted tokens Build Memo Placeholders produced (buildSheetRow() in ' +
        'drafting-core.js), no second formatting pass, no AI call.',
    },
    {
      parameters: {
        method: 'POST',
        url:
          '={{ "https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent($("Load Org Config").first().json.masterSheetId) + ' +
          '"/values/" + encodeURIComponent($("Load Org Config").first().json.sheetRange) + ":append" }}',
        authentication: 'predefinedCredentialType',
        nodeCredentialType: 'googleSheetsOAuth2Api',
        sendQuery: true,
        queryParameters: {
          parameters: [
            // RAW (SBA-M2): values are stored exactly as sent. Borrower-derived text
            // beginning with = + - @ is never parsed as a formula; numbers stay numbers.
            { name: 'valueInputOption', value: 'RAW' },
            { name: 'insertDataOption', value: 'INSERT_ROWS' },
          ],
        },
        sendBody: true,
        specifyBody: 'json',
        jsonBody: '={{ JSON.stringify({ values: [ $json.values ] }) }}',
        options: {
          timeout: 60000,
          response: { response: { responseFormat: 'json' } },
        },
      },
      id: 'a1000000-0000-4000-8000-000000000016',
      name: 'Append Row to Master Sheet',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.4,
      position: [2400, 900],
      credentials: { googleSheetsOAuth2Api: GOOGLE_SHEETS_CREDENTIAL },
      notes:
        'Multi-tenant follow-up (2026-09-22): rebuilt as a raw HTTP Request node calling Sheets API v4 ' +
        'spreadsheets.values.append directly, addressing the sheet by NAME (A1 range notation, single-' +
        'quoted per Google\'s own convention for a title containing spaces) rather than the native Google ' +
        'Sheets node\'s tab picker, which resolves a gid through a design-time dropdown/cachedResultName -- ' +
        'that assumes one build-time-known spreadsheet, incompatible with organizations.master_sheet_id, ' +
        'which differs per organization and is only known at runtime (resolved by "Load Org Config"). ' +
        'Writes to each organization\'s own spreadsheet/tab (organizations.master_sheet_id / ' +
        '.sheet_tab_name), never the shared pilot sheet every organization used to append to. ' +
        '"Build Sheet Row" now emits an explicit `values` array in a fixed column order (Job ID, ' +
        'Processed At, Borrower, Loan Amount, DSCR, DSCR (Before Distributions), LTV %, Guarantor ' +
        'Summary, Narrative Summary) instead of relying on the native node\'s Map Automatically (by ' +
        'header name) -- every organization\'s own copy of the master sheet must keep that exact column ' +
        'order (see supabase/SETUP.md). Credential is still "Google Sheets account" via ' +
        'predefinedCredentialType, same shared connection as before (see "Copy Template" notes on why one ' +
        'shared connection is fine as long as each organization\'s own sheet is shared with it). NOT yet ' +
        'verified live -- run the same live temp-workflow check this project used for "Update Doc"/' +
        '"Export Doc As PDF" before pushing.',
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: markJobFailed },
      id: 'a1000000-0000-4000-8000-000000000020',
      name: 'Mark Job Failed',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [1080, 1040],
      notes:
        'Minimum-viable error path (2026-08-27). Every fallible node from "Load Job" through ' +
        '"Append Row to Master Sheet", plus the terminal "Update Job (Results)", has ' +
        'onError:"continueErrorOutput" and its error output ' +
        'wired here. PATCHes the loan_jobs row to status="error" with a real message (only if ' +
        'it is still uploaded/extracting/drafting — never clobbers "done"), then re-throws so ' +
        'the n8n execution is still recorded as failed. Runs in the same execution, so ' +
        '$("Load Job")/$("Webhook") resolve for the job_id. Not a full n8n Error Workflow — it ' +
        'does not catch failures outside those wired nodes (n8n infra errors, the Google ' +
        'Docs/PDF nodes which intentionally continueRegularOutput). Added after Groq ' +
        'decommissioned llama-3.3-70b-versatile and the Merge Narrative throw left a job stuck ' +
        'at "drafting" with no error_message.',
    },
  ],
  connections: (() => {
    // Error output (main[1]) target shared by every guarded node.
    const ERR = [{ node: 'Mark Job Failed', type: 'main', index: 0 }];
    const ok = (node) => [[{ node, type: 'main', index: 0 }]];
    // Guarded: success on main[0] as before, throw routed to Mark Job Failed on
    // main[1] (each of these nodes gets onError:'continueErrorOutput').
    const guard = (node) => [[{ node, type: 'main', index: 0 }], ERR];
    return {
      Webhook: { main: ok('Load Job') },
      'Load Job': { main: guard('Load Org Config') },
      'Load Org Config': { main: guard('Check Daily Usage') },
      'Check Daily Usage': { main: ok('Download Borrower Documents') },
      'Download Borrower Documents': { main: guard('Build Anthropic Request') },
      'Build Anthropic Request': { main: guard('Anthropic Messages') },
      'Anthropic Messages': { main: guard('Parse & Validate') },
      'Parse & Validate': { main: guard('Calculations') },
      Calculations: { main: guard('Mark Drafting') },
      'Mark Drafting': { main: guard('Build Narrative Request') },
      'Build Narrative Request': { main: guard('Groq Chat Completions (Narrative)') },
      'Groq Chat Completions (Narrative)': { main: guard('Merge Narrative') },
      'Merge Narrative': { main: guard('Build Memo Placeholders') },
      'Build Memo Placeholders': { main: guard('Build Sheet Row') },
      'Build Sheet Row': { main: guard('Append Row to Master Sheet') },
      'Append Row to Master Sheet': { main: guard('Copy Template') },
      'Copy Template': { main: ok('Update Doc') },
      'Update Doc': { main: ok('Export Doc As PDF') },
      'Export Doc As PDF': { main: ok('Upload PDF To Storage') },
      'Upload PDF To Storage': { main: ok('Update Job (Results)') },
      // Terminal node: nothing on the success output, error output -> Mark Job Failed.
      'Update Job (Results)': { main: [[], ERR] },
    };
  })(),
  settings: { executionOrder: 'v1' },
  pinData: {},
};

// --- error-path wiring (2026-08-27) --------------------------------------
// Set onError:'continueErrorOutput' on every node whose error output is routed
// to "Mark Job Failed" in connections above, so a throw there flips the
// loan_jobs row to status='error' instead of leaving it silently stuck.
// Keep this list in sync with the guard(...) calls in connections.
const ERROR_GUARDED_NODES = [
  'Load Job',
  'Load Org Config',
  'Download Borrower Documents',
  'Build Anthropic Request',
  'Anthropic Messages',
  'Parse & Validate',
  'Calculations',
  'Mark Drafting',
  'Build Narrative Request',
  'Groq Chat Completions (Narrative)',
  'Merge Narrative',
  'Build Memo Placeholders',
  'Build Sheet Row',
  'Append Row to Master Sheet',
  // The final write that flips the row to 'done' (and stores both output URLs).
  // It no longer has a silent fallback, so a failure here must surface as an error.
  'Update Job (Results)',
];
for (const name of ERROR_GUARDED_NODES) {
  const node = workflow.nodes.find((n) => n.name === name);
  if (!node) throw new Error('ERROR_GUARDED_NODES: no node named "' + name + '"');
  node.onError = 'continueErrorOutput';
}
// Sanity: every guard() target in connections must have a matching onError node,
// and Mark Job Failed must exist with no outgoing connection.
if (!workflow.nodes.some((n) => n.name === 'Mark Job Failed')) {
  throw new Error('Mark Job Failed node missing');
}
for (const [from, conn] of Object.entries(workflow.connections)) {
  const routesToErr = (conn.main || []).some((br, i) => i === 1 && (br || []).some((c) => c.node === 'Mark Job Failed'));
  const guarded = ERROR_GUARDED_NODES.includes(from);
  if (routesToErr !== guarded) {
    throw new Error('error-wiring mismatch for "' + from + '": routesToErr=' + routesToErr + ' guarded=' + guarded);
  }
}

// --- validation (always runs; `--check` stops here) -------------------------
// Every Code node must compile (the bodies are template strings, so a typo is
// otherwise only found inside n8n), and the safety-relevant settings must be
// present in the generated JSON rather than only in this file's comments.
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const byName = (name) => workflow.nodes.find((n) => n.name === name);
for (const node of workflow.nodes.filter((n) => n.type === 'n8n-nodes-base.code')) {
  try {
    // Constructing (not calling) the function parses the body with n8n's globals as parameters.
    new AsyncFunction('$json', '$input', '$', '$env', node.parameters.jsCode);
  } catch (e) {
    throw new Error('Code node "' + node.name + '" does not compile: ' + e.message);
  }
}
assert.equal(new Set(workflow.nodes.map((n) => n.name)).size, workflow.nodes.length, 'node names must be unique');
for (const [from, conn] of Object.entries(workflow.connections)) {
  assert.ok(byName(from), 'connection from unknown node ' + from);
  for (const branch of conn.main || []) for (const c of branch || []) assert.ok(byName(c.node), 'connection to unknown node ' + c.node);
}
for (const name of ['Anthropic Messages', 'Groq Chat Completions (Narrative)']) {
  const n = byName(name);
  assert.ok(n.retryOnFail === true && n.maxTries >= 2 && n.maxTries <= 5 && n.waitBetweenTries > 0, name + ': bounded retries required');
  assert.ok(!JSON.stringify(n.parameters.options).includes('neverError'), name + ': neverError would disable the retries');
}
const sheetQuery = byName('Append Row to Master Sheet').parameters.queryParameters.parameters;
assert.equal(sheetQuery.find((q) => q.name === 'valueInputOption').value, 'RAW', 'Sheets append must use RAW');
const loadJobCode = byName('Load Job').parameters.jsCode;
assert.ok(loadJobCode.includes("status: 'eq.uploaded'") && loadJobCode.includes('return=representation') && loadJobCode.includes('return [];'),
  'Load Job must claim the job atomically and stop when nothing was claimed');
assert.ok(loadJobCode.indexOf('return=representation') < byName('Load Job').parameters.jsCode.indexOf('input_file_refs'), 'claim before anything else');

const summary = [
  '  nodes:              ' + workflow.nodes.length,
  '  error-guarded:      ' + ERROR_GUARDED_NODES.length + ' nodes -> "Mark Job Failed"',
  '  code nodes compile: ' + workflow.nodes.filter((n) => n.type === 'n8n-nodes-base.code').length,
  '  extraction core:    ' + core.length + ' chars',
  '  drafting core:      ' + draftingCore.length + ' chars',
  '  system prompt:      ' + systemPrompt.length + ' chars',
  '  dscr minimum:       ' + config.defaults.dscr_minimum_required,
  '  max ltv:            ' + (config.defaults.max_ltv_allowed_pct ?? 'null (not configured — no LTV comparison)'),
  '  model calls:        ' + MODEL_CALL_RETRY.maxTries + ' attempts, ' + MODEL_CALL_RETRY.waitBetweenTries + ' ms apart, ' + MODEL_CALL_TIMEOUT_MS + ' ms timeout each',
  '  google output targets: resolved per-organization at runtime (see "Load Org Config")',
  '  daily job limit:    per-organization (organizations.daily_job_limit), default ' + DEFAULT_DAILY_JOB_LIMIT,
];

if (process.argv.includes('--check')) {
  console.log('workflow check passed (nothing written)');
  console.log(summary.join('\n'));
} else {
  const out = join(here, 'sba-extraction.workflow.json');
  writeFileSync(out, JSON.stringify(workflow, null, 2), 'utf8');
  console.log('wrote ' + out);
  console.log(summary.join('\n'));
}
