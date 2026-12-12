/*
 * Loads n8n/lib/extraction-core.js — the exact text inlined into the n8n Code
 * nodes — with the same three constants injected that build-workflow.mjs
 * injects. Used by run-local.mjs, selftest.mjs, build-workflow.mjs and demo-review.mjs so all
 * of them exercise the production code path.
 */

import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const workingDir = join(here, '..', '..');

/*
 * The runtime persona lives in a fenced block inside underwriter-system-prompt.md
 * so the file stays readable as documentation. Pull the block out rather than
 * keeping a second copy of the prompt in code.
 */
export function loadSystemPrompt() {
  // Normalise line endings: a Windows checkout with core.autocrlf=true has CRLF here.
  const md = readFileSync(join(workingDir, 'underwriter-system-prompt.md'), 'utf8').replace(/\r\n/g, '\n');
  const match = md.match(/```[a-zA-Z]*\n([\s\S]*?)```/);
  if (!match) {
    throw new Error(
      'No fenced code block found in underwriter-system-prompt.md — the system prompt ' +
        'is read from the first ``` block in that file.',
    );
  }
  const prompt = match[1].trim();
  if (prompt.length < 200) {
    throw new Error('System prompt looks truncated (' + prompt.length + ' chars).');
  }
  return prompt;
}

export function loadSchema() {
  return JSON.parse(readFileSync(join(workingDir, 'extraction-schema.json'), 'utf8'));
}

export function loadConfig() {
  return JSON.parse(readFileSync(join(workingDir, 'config', 'underwriting-config.json'), 'utf8'));
}

export function loadMemoSections() {
  return JSON.parse(readFileSync(join(workingDir, 'config', 'memo-sections.json'), 'utf8'));
}

const CORE_PATH = join(workingDir, 'n8n', 'lib', 'extraction-core.js');
const DRAFTING_CORE_PATH = join(workingDir, 'n8n', 'lib', 'drafting-core.js');

export function coreText() {
  return readFileSync(CORE_PATH, 'utf8');
}

export function draftingCoreText() {
  return readFileSync(DRAFTING_CORE_PATH, 'utf8');
}

/*
 * Compiles a core's text as a function body, the way n8n runs a Code node.
 * vm.compileFunction (rather than `new Function`) adds no wrapper text and
 * records the real file name, so stack traces and coverage (c8) point at
 * n8n/lib/*.js lines. The export list is appended after the file's own text.
 */
function compileCore(text, filename, params, exportsText) {
  return compileFunction(text + exportsText, params, { filename });
}

const EXPORTS =
  '\nreturn { buildRequestBody, parseAnthropicResponse, buildGeminiRequestBody, parseGeminiResponse,' +
  ' coerceNumerics, validateAgainstSchema,' +
  ' computeDerivedFields, resolveThresholds,' +
  ' EXTRACTION_MODEL, GEMINI_EXTRACTION_MODEL, MAX_LTV_SUSPICIOUS_BELOW_PCT };';

const DRAFTING_EXPORTS =
  '\nreturn { buildNarrativeRequestBody, parseNarrativeResponse, buildGroqNarrativeRequestBody,' +
  ' parseGroqNarrativeResponse, normalizeNarrative, factCheckNarrative, extractFigureTokens, mergeNarrative,' +
  ' buildMemoPlaceholders, buildDocsApiBatchUpdateRequests, buildSheetRow, renderTemplateLocally,' +
  ' NARRATIVE_MODEL, GROQ_NARRATIVE_MODEL, GROQ_NARRATIVE_MAX_COMPLETION_TOKENS, MAX_NARRATIVE_BULLETS, MAX_NARRATIVE_TEXT_CHARS, MAX_GUARANTOR_SLOTS, NOT_FOUND, PLACEHOLDER_SPECS, GUARANTOR_FIELD_SPECS };';

/* Optional overrides let selftest.mjs exercise alternate configs. */
export function loadCore(overrides = {}) {
  const schema = overrides.schema ?? loadSchema();
  const prompt = overrides.systemPrompt ?? loadSystemPrompt();
  const config = overrides.config ?? loadConfig();

  const factory = compileCore(coreText(), CORE_PATH, ['LOAN_SCHEMA', 'UNDERWRITER_SYSTEM_PROMPT', 'UNDERWRITING_CONFIG'], EXPORTS);
  return factory(schema, prompt, config);
}

/* drafting-core.js only needs the schema (for narrative_support's shape) and the
 * system prompt — no threshold config, since it never computes anything. */
export function loadDraftingCore(overrides = {}) {
  const schema = overrides.schema ?? loadSchema();
  const prompt = overrides.systemPrompt ?? loadSystemPrompt();

  const factory = compileCore(draftingCoreText(), DRAFTING_CORE_PATH, ['LOAN_SCHEMA', 'UNDERWRITER_SYSTEM_PROMPT'], DRAFTING_EXPORTS);
  return factory(schema, prompt);
}
