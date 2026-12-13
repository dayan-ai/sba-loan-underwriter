/*
 * Local runner for the SBA extraction pipeline.
 *
 * Loads n8n/lib/extraction-core.js — the same code the n8n Code nodes run — and
 * executes the extraction (and optionally the drafting step) against a folder of
 * borrower PDFs.
 *
 *   node scripts/run-local.mjs                          # default case: cypress-ridge
 *   node scripts/run-local.mjs --case trailhead-projection   # the new-company/projection case
 *   node scripts/run-local.mjs --dry                    # build the request, no API call
 *   node scripts/run-local.mjs --draft                  # also run the drafting step (1 extra
 *                                                        # API call: narrative_support only —
 *                                                        # everything else populates from JSON,
 *                                                        # no AI, per update-4 section 3)
 *   node scripts/run-local.mjs --docs <dir>             # any other folder
 *
 * Needs ANTHROPIC_API_KEY in the environment or in .env (never a key file).
 *
 * Paths that look like real client folders are refused — see CLIENT_DATA_GUARD.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { loadCore, loadDraftingCore, loadSchema, workingDir } from './lib/load-core.mjs';
import { secret } from './lib/env.mjs';

const schema = loadSchema();
const core = loadCore();
const outputDir = join(workingDir, 'output');
const syntheticRoot = join(workingDir, 'synthetic', 'out');
const defaultCase = join(syntheticRoot, 'cypress-ridge');

/*
 * Sending real borrower documents to a third-party AI API requires the lender's
 * written authorization. The runner refuses folders that look like real client
 * data unless that authorization is explicitly acknowledged via the env var.
 */
const CLIENT_DATA_GUARD = {
  blockedSubstrings: ['files from client'],
  overrideEnv: 'CLIENT_DATA_AUTHORIZED',
};

function assertNotClientData(dir) {
  const needle = dir.replace(/\\/g, '/').toLowerCase();
  const hit = CLIENT_DATA_GUARD.blockedSubstrings.find((s) => needle.includes(s));
  if (!hit) return;
  if (process.env[CLIENT_DATA_GUARD.overrideEnv] === 'yes') {
    console.warn('\n!! Reading REAL CLIENT DATA — override is set. Confirm authorization is on record.\n');
    return;
  }
  throw new Error(
    'Refusing to read real client documents from:\n  ' + dir + '\n\n' +
      'Third-party AI processing of real borrower data needs the lender\'s written authorization.\n' +
      'Use the synthetic set instead, or set ' + CLIENT_DATA_GUARD.overrideEnv + '=yes once ' +
      'authorization is on record.',
  );
}

// API keys come from the environment or <repo>/.env only (scripts/lib/env.mjs).
const apiKey = () => secret('ANTHROPIC_API_KEY');
const geminiApiKey = () => secret('GEMINI_API_KEY');
const groqApiKey = () => secret('GROQ_API_KEY');

async function callAnthropic(requestBody, key) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify(requestBody),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('HTTP ' + res.status + ' — response was not JSON:\n' + text.slice(0, 800));
  }
}

// Gemini's `interactions` API — confirmed endpoint + auth header against
// ai.google.dev's own raw docs, not a paraphrase (see extraction-core.js).
async function callGemini(requestBody, key) {
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify(requestBody),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('HTTP ' + res.status + ' — response was not JSON:\n' + text.slice(0, 800));
  }
}

// Groq's OpenAI-compatible chat completions — confirmed endpoint + auth
// header against console.groq.com's own docs (see drafting-core.js).
async function callGroq(requestBody, key) {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify(requestBody),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('HTTP ' + res.status + ' — response was not JSON:\n' + text.slice(0, 800));
  }
}

// --- scoring against the synthetic ground truth ---------------------------

function walkExpected(expected, actual, path, results) {
  for (const [key, want] of Object.entries(expected)) {
    if (key.startsWith('_')) continue;
    const here = path ? path + '.' + key : key;
    const got = actual === null || actual === undefined ? undefined : actual[key];

    if (Array.isArray(want)) {
      want.forEach((w, i) => {
        if (w && typeof w === 'object') walkExpected(w, Array.isArray(got) ? got[i] : undefined, here + '.' + i, results);
      });
    } else if (want && typeof want === 'object') {
      walkExpected(want, got, here, results);
    } else {
      const match =
        typeof want === 'number' && typeof got === 'number'
          ? Math.abs(want - got) < 0.005
          : want === got;
      results.push({ path: here, want, got: got === undefined ? null : got, match });
    }
  }
}

function score(actual, docsDir) {
  const gtPath = join(docsDir, 'ground-truth.json');
  if (!existsSync(gtPath)) return null;
  const expected = JSON.parse(readFileSync(gtPath, 'utf8'));
  const results = [];
  walkExpected(expected, actual, '', results);
  const hits = results.filter((r) => r.match).length;
  return { results, hits, total: results.length };
}

// --- pipeline -------------------------------------------------------------

async function run({ docsDir, dry, draft }) {
  assertNotClientData(docsDir);

  const files = readdirSync(docsDir).filter((f) => f.toLowerCase().endsWith('.pdf')).sort();
  if (files.length === 0) throw new Error('No PDFs in ' + docsDir);

  const documents = files.map((f) => ({
    filename: f,
    base64: readFileSync(join(docsDir, f)).toString('base64'),
  }));
  const mb = documents.reduce((n, d) => n + d.base64.length * 0.75, 0) / 1024 / 1024;

  console.log('borrower file: ' + docsDir);
  documents.forEach((d) => console.log('  - ' + d.filename));
  console.log(mb.toFixed(2) + ' MB total, model ' + core.EXTRACTION_MODEL + ' (extraction, via Anthropic)');

  // Anthropic is the active extraction path (real, funded key) — it's the piece
  // that touches raw borrower PII, and Anthropic has the cleanest verified terms
  // for that. Gemini's builder/parser stay
  // defined in extraction-core.js as a fallback path, just not called here.
  const requestBody = core.buildRequestBody(documents, null);

  if (dry) {
    const preview = JSON.parse(JSON.stringify(requestBody));
    preview.messages[0].content = preview.messages[0].content.map((c) =>
      c.type === 'document' ? { type: 'document', source: { '...': c.source.data.length + ' base64 chars' } } : c,
    );
    console.log('\ndry run — request body:\n' + JSON.stringify(preview, null, 2));
    return;
  }

  const key = apiKey();
  const started = Date.now();
  const apiResponse = await callAnthropic(requestBody, key);
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);

  const parsed = core.parseAnthropicResponse(apiResponse);
  const coercions = [];
  const extracted = core.coerceNumerics(parsed.extracted, schema, '', coercions);
  const schemaIssues = core.validateAgainstSchema(extracted);
  const result = core.computeDerivedFields(extracted, files);

  const review = result.extraction_meta.fields_needing_review;
  for (const p of ['financial_analysis.dscr', 'collateral.ltv_pct']) {
    const [a, b] = p.split('.');
    if (result[a][b] === null && !review.includes(p)) review.push(p);
  }

  const payload = {
    ...result,
    _pipeline: {
      source_files: files,
      validation: { schema_issues: schemaIssues, coercions, warnings: parsed.warnings },
      api_meta: { ...parsed.meta, elapsed_seconds: Number(elapsed) },
    },
  };

  mkdirSync(outputDir, { recursive: true });
  const outPath = join(outputDir, basename(docsDir) + '.extracted.json');
  writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf8');

  const u = parsed.meta.usage || {};
  console.log('\n' + elapsed + 's, in=' + (u.input_tokens ?? '?') + ' out=' + (u.output_tokens ?? '?'));
  console.log('loan_type:  ' + result.loan_type);
  console.log('borrower:   ' + (result.loan_summary.borrower_legal_name ?? 'null'));
  console.log('amount:     ' + (result.loan_summary.loan_amount_requested ?? 'null'));
  console.log('guarantors: ' + (result.guarantors || []).length);
  console.log('ebitda_after_distributions=' + (result.financial_analysis.ebitda_after_distributions ?? 'null') +
    ' ads=' + (result.financial_analysis.annual_debt_service ?? 'null') +
    ' dscr=' + (result.financial_analysis.dscr ?? 'null') +
    ' meets_min=' + result.financial_analysis.dscr_meets_minimum);
  console.log('ltv_pct=' + (result.collateral.ltv_pct ?? 'null') +
    ' max_allowed=' + (result.collateral.max_ltv_allowed_pct ?? 'null (held)'));
  console.log('dscr_before_distributions=' + (result.financial_analysis.dscr_before_distributions ?? 'null') +
    '  (ebitda before/after dist: ' + (result.financial_analysis.ebitda_before_distributions ?? 'null') +
    ' / ' + (result.financial_analysis.ebitda_after_distributions ?? 'null') + ')');
  console.log('confidence: ' + result.extraction_meta.overall_confidence);
  console.log('basis: ' + (result.borrower_financial_basis?.basis ?? 'null'));
  if (schemaIssues.length) console.log('SCHEMA ISSUES: ' + schemaIssues.map((i) => i.severity + ' ' + i.message).join(' | '));
  if (coercions.length) console.log('coercions: ' + coercions.length);
  (result.calculation_notes || []).forEach((n) => console.log('note: ' + n));
  console.log('-> ' + outPath);

  const s = score(result, docsDir);
  if (s) {
    console.log('\naccuracy vs ground truth: ' + s.hits + '/' + s.total);
    s.results.filter((r) => !r.match).forEach((r) =>
      console.log('  MISS ' + r.path + '  want=' + JSON.stringify(r.want) + ' got=' + JSON.stringify(r.got)));
  }

  if (draft) {
    // update-4 section 3: the ONLY AI call here drafts narrative_support.
    // Everything else in the memo is populated deterministically below.
    // Option 1: this call goes to Groq, not Anthropic —
    // it never sees a PDF, only already-validated JSON text, so Groq's lack
    // of native PDF support (why it's not used for extraction) doesn't apply.
    const draftingCore = loadDraftingCore();
    console.log('\ndrafting — narrative call via Groq, ' + draftingCore.GROQ_NARRATIVE_MODEL + ' (the only AI call in this step)...');
    const narrativeBody = draftingCore.buildGroqNarrativeRequestBody(result);
    const narrativeResponse = await callGroq(narrativeBody, groqApiKey());
    const parsedNarrative = draftingCore.parseGroqNarrativeResponse(narrativeResponse);
    const merged = draftingCore.mergeNarrative(result, parsedNarrative.narrative, parsedNarrative.issues);

    console.log('regarding_summary: ' + (merged.narrative_support.regarding_summary ?? 'null'));
    console.log('strengths: ' + merged.narrative_support.strengths.length + '  weaknesses: ' + merged.narrative_support.weaknesses.length);
    if (merged._narrative_fact_check.length) {
      console.log('fact-check flags (soft — review, not a hard failure):');
      merged._narrative_fact_check.forEach((f) => console.log('  ' + f));
    }

    console.log('\nbuilding memo placeholders (deterministic, no AI)...');
    const { tokens, warnings } = draftingCore.buildMemoPlaceholders(merged);
    if (warnings.length) {
      console.log('placeholder warnings (' + warnings.length + '):');
      warnings.forEach((w) => console.log('  ' + w));
    }

    const draftPath = join(outputDir, basename(docsDir) + '.draft-memo.json');
    writeFileSync(draftPath, JSON.stringify({ ...merged, _drafting: { tokens, warnings } }, null, 2), 'utf8');
    console.log('-> ' + draftPath);

    // Local stand-in for the live Google Docs replaceAll pass — proves the merge
    // end to end without needing a Google credential (update-4: "build/test
    // against a temporary Google Doc" — this is the offline equivalent).
    const templatePath = join(workingDir, 'config', 'memo-template.txt');
    if (existsSync(templatePath)) {
      const templateText = readFileSync(templatePath, 'utf8');
      const { rendered, unmatchedInTemplate } = draftingCore.renderTemplateLocally(templateText, tokens);
      const renderedPath = join(outputDir, basename(docsDir) + '.rendered-memo.txt');
      writeFileSync(renderedPath, rendered, 'utf8');
      console.log('-> ' + renderedPath + '  (local render, proves the merge without live Google Docs)');
      if (unmatchedInTemplate.length) {
        console.log('  template referenced unknown tokens: ' + unmatchedInTemplate.join(', '));
      }
    }
  }
}

// --- main -----------------------------------------------------------------

const argv = process.argv.slice(2);
const docsIdx = argv.indexOf('--docs');
const caseIdx = argv.indexOf('--case');
const docsDir =
  docsIdx !== -1 ? resolve(argv[docsIdx + 1])
  : caseIdx !== -1 ? join(syntheticRoot, argv[caseIdx + 1])
  : defaultCase;

try {
  await run({ docsDir, dry: argv.includes('--dry'), draft: argv.includes('--draft') });
} catch (err) {
  console.error('\nFAILED: ' + err.message);
  process.exitCode = 1;
}
