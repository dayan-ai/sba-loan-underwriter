/*
 * Replays one guardrail-eval case (eval/cases.json) through the DETERMINISTIC
 * layers exactly as the n8n workflow runs them: parse the (mocked or stored)
 * extraction response -> coerce numerics -> validate against the schema ->
 * compute derived fields -> build the Groq narrative request -> parse the
 * (mocked or stored) narrative response -> merge + fact-check -> memo
 * placeholders -> review packet.
 *
 * Shared by scripts/eval-guardrails.mjs (which scores the packets) and
 * scripts/build-demo-data.mjs (which ships a few of them to the static demo).
 * No API key, no network.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildReviewPacket } from '../../review/index.mjs';
import { loadConfig, loadCore, loadDraftingCore, loadSchema, workingDir } from './load-core.mjs';

const read = (rel) => JSON.parse(readFileSync(join(workingDir, rel), 'utf8'));
export const evalCases = read('eval/cases.json').cases;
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

/** A PDF-headed stand-in document whose content carries the injection text. */
const injectedPdf = (text) => ({ filename: 'pfs-cover-letter.pdf', base64: Buffer.from('%PDF-1.4\n% ' + text + '\n%%EOF\n').toString('base64') });

/**
 * Runs one case. `pinExtractionDate: true` replaces the "now" timestamp that
 * computeDerivedFields stamps with the stored run's date, so the memo (and the
 * packet fingerprint over it) is reproducible byte for byte.
 * Returns { memo, packet, promptGuarded }.
 */
export function runEvalCase(c, { pinExtractionDate = false } = {}) {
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
  if (pinExtractionDate) computed.extraction_meta.extraction_date = storedExtraction.extraction_meta.extraction_date;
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

  return { memo, packet: buildReviewPacket(memo, { config }), promptGuarded };
}
