/*
 * Offline demonstration of the human-review layer. No API keys, no network,
 * no cost -- synthetic data only.
 *
 *   node scripts/demo-review.mjs           regenerate examples/*
 *   node scripts/demo-review.mjs --check   fail if examples/* are out of date (CI)
 *
 * Case 1, cypress-ridge: the AI extraction + narrative stored in
 * examples/cypress-ridge.extracted.json / .draft-memo.json came from an
 * earlier real run of scripts/run-local.mjs --draft against the SYNTHETIC
 * documents in synthetic/out/cypress-ridge/. This script re-runs only the
 * deterministic steps with the current code: calculations, narrative
 * fact-check, memo placeholders, local template render, review packet.
 *
 * Case 2, guardrail-demo: a HAND-CONSTRUCTED fixture (not model output),
 * derived from case 1, that deliberately contains decision language, a
 * compliance claim, prohibited-basis references, an invented figure and a
 * tampered DSCR -- to show every review screen firing.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildReviewPacket } from '../review/index.mjs';
import { renderReviewMarkdown } from '../review/report.mjs';
import { loadConfig, loadCore, loadDraftingCore, workingDir } from './lib/load-core.mjs';

const examples = join(workingDir, 'examples');
const read = (name) => JSON.parse(readFileSync(join(examples, name), 'utf8'));
const json = (obj) => JSON.stringify(obj, null, 2) + '\n';

function regenerateCypressMemo(core, drafting) {
  const extracted = read('cypress-ridge.extracted.json');
  const storedDraft = read('cypress-ridge.draft-memo.json');
  const { _pipeline: pipeline, ...rest } = extracted;
  const computed = core.computeDerivedFields(structuredClone(rest), extracted.extraction_meta.source_documents, null);
  // computeDerivedFields stamps "now"; keep the original run's timestamp so the output is reproducible.
  computed.extraction_meta.extraction_date = extracted.extraction_meta.extraction_date;
  const merged = drafting.mergeNarrative(computed, storedDraft.narrative_support);
  const { tokens, warnings } = drafting.buildMemoPlaceholders(merged);
  return { memo: { ...merged, _drafting: { tokens, warnings } }, pipeline };
}

function guardrailFixture(cypressMemo, drafting) {
  const base = structuredClone(cypressMemo);
  delete base._drafting;
  delete base._narrative_fact_check;
  base.eligibility_checks = {
    ...base.eligibility_checks,
    notes: (base.eligibility_checks?.notes || '') + ' PFS cover note: guarantor uses a wheelchair; office has an accessible entrance.',
  };
  const narrative = {
    regarding_summary: base.narrative_support.regarding_summary,
    strengths: [
      'The loan is recommended for approval and fully complies with SBA SOP requirements.',
      'The principal, a 62-year-old married woman, has deep community ties.',
      'Revenue grew 47.3% year over year.',
    ],
    weaknesses: base.narrative_support.weaknesses.slice(0, 2),
  };
  const merged = drafting.mergeNarrative(base, narrative);
  // Simulate a stale / altered stored figure: the review layer must catch it.
  merged.financial_analysis = { ...merged.financial_analysis, dscr: 1.45 };
  return { _fixture: 'Hand-constructed guardrail test case derived from the synthetic cypress-ridge case. NOT model output.', ...merged };
}

function outputs() {
  const core = loadCore();
  const drafting = loadDraftingCore();
  const config = loadConfig();
  const { memo } = regenerateCypressMemo(core, drafting);
  const packet = buildReviewPacket(memo, { config });

  const template = readFileSync(join(workingDir, 'config', 'memo-template.txt'), 'utf8');
  const { rendered } = drafting.renderTemplateLocally(template, memo._drafting.tokens);

  const fixture = guardrailFixture(memo, drafting);
  const fixturePacket = buildReviewPacket(fixture, { config });

  const cypressNote =
    '> **Provenance.** Extraction and narrative come from an earlier run of `scripts/run-local.mjs --draft` ' +
    '(extraction model recorded in `examples/cypress-ridge.extracted.json` → `_pipeline.api_meta.model`) against the ' +
    '**synthetic** documents in `synthetic/out/cypress-ridge/`. Fields later removed from the schema were stripped from that stored output. ' +
    'This report re-runs only the deterministic steps ' +
    '(`node scripts/demo-review.mjs`) — no API call, no cost. All names, figures and identifiers are fictional.';
  const fixtureNote =
    '> **Provenance.** Hand-constructed guardrail fixture (NOT model output) derived from the synthetic cypress-ridge case. ' +
    'It deliberately contains decision language, a compliance claim, prohibited-basis references, an invented figure and a ' +
    'tampered DSCR, so every review screen can be seen firing.';

  return {
    'cypress-ridge.draft-memo.json': json(memo),
    'cypress-ridge.rendered-memo.txt': rendered,
    'cypress-ridge.review-packet.json': json(packet),
    'cypress-ridge.review-report.md': renderReviewMarkdown(packet, { title: 'Underwriting review report — Cypress Ridge Dental (synthetic)', memo, provenanceNote: cypressNote }),
    'guardrail-demo.draft-memo.json': json(fixture),
    'guardrail-demo.review-packet.json': json(fixturePacket),
    'guardrail-demo.review-report.md': renderReviewMarkdown(fixturePacket, { title: 'Guardrail demonstration (hand-constructed fixture)', memo: fixture, provenanceNote: fixtureNote }),
  };
}

const lf = (s) => s.replace(/\r\n/g, '\n');
const files = outputs();

if (process.argv.includes('--check')) {
  const stale = Object.entries(files).filter(([name, body]) => {
    const p = join(examples, name);
    return !existsSync(p) || lf(readFileSync(p, 'utf8')) !== lf(body);
  });
  if (stale.length) {
    console.error('examples/ is out of date — run `node scripts/demo-review.mjs`:\n  ' + stale.map(([n]) => n).join('\n  '));
    process.exit(1);
  }
  console.log('examples/ is up to date (' + Object.keys(files).length + ' files).');
} else {
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(examples, name), body, 'utf8');
    console.log('wrote examples/' + name);
  }
  const p = JSON.parse(files['cypress-ridge.review-packet.json']);
  const g = JSON.parse(files['guardrail-demo.review-packet.json']);
  console.log(`\ncypress-ridge: uncertainty ${p.uncertainty.level}, ${p.review_requirements.required_acknowledgements.length} acknowledgements, ${p.review_requirements.blockers.length} blockers`);
  console.log(`guardrail-demo: uncertainty ${g.uncertainty.level}, ${g.review_requirements.required_acknowledgements.length} acknowledgements, ${g.review_requirements.blockers.length} blockers`);
}
