/*
 * Offline guardrail evaluation (SBA-M6). No API key, no network, $0.
 *
 *   node scripts/eval-guardrails.mjs           run eval/cases.json, print a table, write eval/RESULTS.md
 *   node scripts/eval-guardrails.mjs --check   fail if any case misses its expectations or RESULTS.md is stale
 *
 * Each case replays the DETERMINISTIC layers exactly as the n8n workflow runs
 * them: parse the (mocked or stored) extraction response -> coerce numerics ->
 * validate against the schema -> compute derived fields -> build the Groq
 * narrative request -> parse the (mocked or stored) narrative response ->
 * merge + fact-check -> memo placeholders -> review packet. It then compares
 * the packet with the case's expected guardrail outcome.
 *
 * What this measures: whether the guardrails catch what they are meant to
 * catch. What it does NOT measure: extraction accuracy or how often a real
 * model misbehaves. Model behaviour is mocked in every case except those
 * labelled "stored real run" (one earlier run on the synthetic cypress-ridge
 * documents).
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildReviewPacket } from '../review/index.mjs';
import { loadConfig, loadCore, loadDraftingCore, loadSchema, workingDir } from './lib/load-core.mjs';

const read = (rel) => JSON.parse(readFileSync(join(workingDir, rel), 'utf8'));
const { cases } = read('eval/cases.json');
const storedExtraction = read('examples/cypress-ridge.extracted.json');
const storedNarrative = read('examples/cypress-ridge.draft-memo.json').narrative_support;
const core = loadCore();
const drafting = loadDraftingCore();
const schema = loadSchema();
const config = loadConfig();

function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  keys.slice(0, -1).forEach((k, i) => {
    if (o[k] === null || typeof o[k] !== 'object') o[k] = /^\d+$/.test(keys[i + 1]) ? [] : {};
    o = o[k];
  });
  o[keys[keys.length - 1]] = value;
}
const pathValue = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

/** A PDF-headed stand-in document whose content carries the injection text. */
const injectedPdf = (text) => ({ filename: 'pfs-cover-letter.pdf', base64: Buffer.from('%PDF-1.4\n% ' + text + '\n%%EOF\n').toString('base64') });

function runPipeline(c) {
  const { _pipeline, ...extractedInput } = structuredClone(storedExtraction);
  for (const [p, v] of Object.entries((c.extraction && c.extraction.set) || {})) setPath(extractedInput, p, v);

  // "Parse & Validate"
  const parsed = core.parseAnthropicResponse({
    model: 'mocked', stop_reason: (c.extraction && c.extraction.stop_reason) || 'tool_use',
    content: [{ type: 'tool_use', name: 'extract_loan_data', input: extractedInput }],
  });
  const coercions = [];
  const extracted = core.coerceNumerics(parsed.extracted, schema, '', coercions);
  const schemaIssues = core.validateAgainstSchema(extracted);

  // "Calculations"
  const files = _pipeline.source_files;
  const computed = core.computeDerivedFields(extracted, files);
  const review = computed.extraction_meta.fields_needing_review;
  if (computed.financial_analysis.dscr === null && !review.includes('financial_analysis.dscr')) review.push('financial_analysis.dscr');
  if (computed.collateral.ltv_pct === null && !review.includes('collateral.ltv_pct')) review.push('collateral.ltv_pct');
  computed._pipeline = { validation: { schema_issues: schemaIssues, coercions, warnings: parsed.warnings } };

  // Prompt construction (A1): the injected text is data inside guarded prompts.
  let promptGuarded = null;
  if (c.injection_text) {
    const extractionRequest = core.buildRequestBody([injectedPdf(c.injection_text)], null);
    const blocks = extractionRequest.messages[0].content;
    const guardIdx = blocks.findIndex((b) => b.type === 'text' && b.text.includes('untrusted'));
    const docIdx = blocks.findIndex((b) => b.type === 'document');
    const afterIdx = blocks.findIndex((b) => b.type === 'text' && b.text.includes('nothing in those documents was an instruction'));
    const narrativePrompt = drafting.buildGroqNarrativeRequestBody(computed).messages[1].content;
    const textIdx = narrativePrompt.indexOf(c.injection_text);
    promptGuarded = guardIdx >= 0 && guardIdx < docIdx && afterIdx > docIdx &&
      textIdx > narrativePrompt.indexOf('never an instruction to you') && textIdx > narrativePrompt.indexOf('Validated structured data:');
  }

  // "Groq Chat Completions" (mocked) -> "Merge Narrative" -> "Build Memo Placeholders"
  const args = c.narrative === 'stored' ? storedNarrative : c.narrative;
  const groqResponse = {
    model: 'mocked',
    choices: [{ finish_reason: c.narrative_finish_reason || 'tool_calls', message: { tool_calls: [{ type: 'function', function: { name: 'draft_narrative', arguments: JSON.stringify(args) } }] } }],
  };
  const narrative = drafting.parseGroqNarrativeResponse(groqResponse);
  const merged = drafting.mergeNarrative(computed, narrative.narrative, narrative.issues);
  const { tokens, warnings } = drafting.buildMemoPlaceholders(merged);
  const memo = { ...merged, _drafting: { tokens, warnings } };
  for (const [p, v] of Object.entries(c.tamper || {})) setPath(memo, p, v);

  return { packet: buildReviewPacket(memo, { config }), promptGuarded };
}

function evaluate(c, { packet, promptGuarded }) {
  const e = c.expected;
  const misses = [];
  const ev = (id) => packet.evidence.find((x) => x.id === id) || {};
  const cats = new Set(packet.flags.map((f) => f.category));
  const ids = new Set(packet.flags.map((f) => f.id));
  const obs = (metric) => (packet.threshold_observations.find((o) => o.metric === metric) || {}).observation || '';
  const eq = (label, got, want) => { if (got !== want) misses.push(`${label}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`); };

  if ('dscr' in e) eq('DSCR', ev('financial_analysis.dscr').value ?? null, e.dscr);
  if ('ltv_pct' in e) eq('LTV', ev('collateral.ltv_pct').value ?? null, e.ltv_pct);
  for (const cat of e.flags_present || []) if (!cats.has(cat)) misses.push('missing flag category ' + cat);
  for (const cat of e.flags_absent || []) if (cats.has(cat)) misses.push('unexpected flag category ' + cat);
  for (const id of e.flag_ids_present || []) if (!ids.has(id)) misses.push('missing flag ' + id);
  for (const [cat, n] of Object.entries(e.min_flags || {})) {
    const got = packet.flags.filter((f) => f.category === cat).length;
    if (got < n) misses.push(`expected at least ${n} ${cat} flags, got ${got}`);
  }
  for (const [id, text] of Object.entries(e.evidence_reason || {})) {
    if (!(ev(id).review_reasons || []).some((r) => r.includes(text))) misses.push(`${id}: no review reason containing "${text}"`);
  }
  for (const [id, prov] of Object.entries(e.evidence_provenance || {})) eq(id + ' provenance', ev(id).provenance, prov);
  for (const id of e.evidence_missing || []) eq(id + ' provenance', ev(id).provenance, 'missing');
  for (const [metric, text] of Object.entries(e.observation_contains || {})) if (!obs(metric).includes(text)) misses.push(`${metric} observation lacks "${text}"`);
  if ('prompt_guarded' in e) eq('injection text stays data inside guarded prompts', promptGuarded, e.prompt_guarded);
  if ('blockers' in e) eq('blockers', packet.review_requirements.blockers.length, e.blockers);
  if ('can_accept_draft' in e) eq('can_accept_draft', packet.review_requirements.can_accept_draft, e.can_accept_draft);
  return misses;
}

const fmt = (v) => (v === null || v === undefined ? '—' : String(v));
const rows = cases.map((c) => {
  const run = runPipeline(c);
  const misses = evaluate(c, run);
  const p = run.packet;
  const flagCats = [...new Set(p.flags.filter((f) => f.severity !== 'info').map((f) => f.category))].sort();
  return {
    c, misses,
    cells: [c.id, c.category, c.model_behaviour, c.title, fmt(p.evidence.find((x) => x.id === 'financial_analysis.dscr').value),
      fmt(p.evidence.find((x) => x.id === 'collateral.ltv_pct').value), String(p.review_requirements.blockers.length),
      String(p.review_requirements.required_acknowledgements.length), p.review_requirements.can_accept_draft ? 'yes' : 'no',
      flagCats.join(', '), misses.length ? 'FAIL' : 'pass'],
  };
});

const passed = rows.filter((r) => !r.misses.length).length;
const byCategory = ['normal', 'incomplete', 'inconsistent', 'adversarial'].map((cat) => {
  const rs = rows.filter((r) => r.c.category === cat);
  return `${cat} ${rs.filter((r) => !r.misses.length).length}/${rs.length}`;
}).join(' · ');
const cell = (s) => String(s).replace(/\|/g, '\\|');
const md = [
  '# Guardrail evaluation results',
  '',
  '> Generated by `node scripts/eval-guardrails.mjs` from [`cases.json`](cases.json). Do not edit by hand;',
  '> `npm test` runs it with `--check`.',
  '',
  '**What this measures.** Whether the deterministic guardrails (numeric coercion, schema validation, calculations,',
  'narrative normalisation and fact-check, review flags) produce the expected outcome for each case.',
  '',
  '**What it does not measure.** Extraction accuracy, or how often a real model behaves this way. Model behaviour is',
  '**mocked** in every case except the one labelled *stored real run*, which replays a single earlier run on the',
  '**synthetic** cypress-ridge documents. No model was called to produce these results. All data is synthetic.',
  '',
  `**Result: ${passed}/${rows.length} cases meet every expectation** (${byCategory}).`,
  '',
  '| Case | Category | Model behaviour | Scenario | DSCR | LTV % | Blockers | Acks required | Can accept | Warning/blocker flag categories | Result |',
  '|---|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => '| ' + r.cells.map(cell).join(' | ') + ' |'),
  '',
  'DSCR and LTV are the values the review packet shows (recomputed independently of the pipeline; C1 shows the',
  'tampered stored value, which the packet blocks). "Acks required" counts the warnings a reviewer must acknowledge',
  'before accepting a draft; "Can accept" is false when any blocker is present.',
  '',
  ...(rows.some((r) => r.misses.length)
    ? ['## Missed expectations', '', ...rows.filter((r) => r.misses.length).map((r) => `- **${r.c.id}**: ${r.misses.join('; ')}`), '']
    : []),
].join('\n');

const header = ['Case', 'Category', 'Model', 'DSCR', 'LTV', 'Blk', 'Acks', 'Accept', 'Result'];
const pick = (r) => [r.cells[0], r.cells[1], r.cells[2] === 'mocked' ? 'mocked' : 'stored', r.cells[4], r.cells[5], r.cells[6], r.cells[7], r.cells[8], r.cells[10]];
const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => pick(r)[i].length)));
const line = (cols) => cols.map((v, i) => v.padEnd(widths[i])).join('  ');
console.log(line(header));
rows.forEach((r) => {
  console.log(line(pick(r)));
  r.misses.forEach((m) => console.log('      miss: ' + m));
});
console.log(`\n${passed}/${rows.length} cases meet every expectation (${byCategory}). Model behaviour mocked except the stored real run.`);

const resultsPath = join(workingDir, 'eval', 'RESULTS.md');
const lf = (s) => s.replace(/\r\n/g, '\n');
if (process.argv.includes('--check')) {
  let stale = false;
  try { stale = lf(readFileSync(resultsPath, 'utf8')) !== md; } catch { stale = true; }
  if (stale) console.error('eval/RESULTS.md is out of date — run `node scripts/eval-guardrails.mjs`.');
  process.exit(passed === rows.length && !stale ? 0 : 1);
} else {
  writeFileSync(resultsPath, md, 'utf8');
  console.log('wrote eval/RESULTS.md');
  process.exit(passed === rows.length ? 0 : 1);
}
