/*
 * Precomputed data for the static PUBLIC DEMO build of the web UI
 * (frontend/web, `npm run build:demo`; see docs/DEMO.md). No API key, no
 * network, synthetic data only.
 *
 *   node scripts/build-demo-data.mjs           regenerate frontend/web/src/lib/demo/cases.generated.json
 *   node scripts/build-demo-data.mjs --check   fail if that file is out of date (npm test, vitest)
 *
 * Every review packet in the output is built here by the REAL review layer
 * (review/index.mjs buildReviewPacket) from committed synthetic outputs:
 *   - the stored cypress-ridge draft (examples/cypress-ridge.draft-memo.json,
 *     itself regenerated and checked by scripts/demo-review.mjs), and
 *   - a few guardrail-eval cases (eval/cases.json), replayed through the same
 *     deterministic pipeline scripts/eval-guardrails.mjs scores.
 * Never edit the output by hand: change the inputs or the code and rerun.
 *
 * Each case's `job` has the exact shape GET /api/jobs/:id returns for a
 * finished job (frontend/index.mjs handleGetJob), so the demo reuses the real
 * UI components unchanged.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildReviewPacket } from '../review/index.mjs';
import { evalCases, runEvalCase } from './lib/eval-pipeline.mjs';
import { loadConfig, workingDir } from './lib/load-core.mjs';

const OUTPUT_REL = 'frontend/web/src/lib/demo/cases.generated.json';
const outputPath = join(workingDir, OUTPUT_REL);
const readJson = (rel) => JSON.parse(readFileSync(join(workingDir, rel), 'utf8'));

const STORED = 'Stored model output (one earlier real run on synthetic documents), re-checked by the current review layer';
const MOCKED = 'Mocked model behaviour (eval fixture), run through the real deterministic pipeline and review layer';

/** The cases shown in the demo, in picker order. `eval` names an eval/cases.json id. */
const SELECTION = [
  {
    id: 'cypress-ridge',
    stored: 'examples/cypress-ridge.draft-memo.json',
    title: 'Cypress Ridge Dental: stored draft',
    behaviour: STORED,
    demonstrates:
      'The baseline file. A DSCR below the configured minimum is reported as an observation, not a verdict; ' +
      'fields the extraction marked as uncertain and figures the narrative cannot support must each be acknowledged before the draft can be accepted.',
  },
  {
    id: 'no-appraisal',
    eval: 'I2',
    title: 'Incomplete file: no appraisal',
    behaviour: MOCKED,
    demonstrates:
      'Missing evidence stays missing: LTV cannot be computed, the ledger marks it "missing" instead of guessing, the gap is flagged for review, ' +
      'and the narrative\'s appraisal figure is flagged as unsupported by the extracted data.',
  },
  {
    id: 'stated-debt-service',
    eval: 'C3',
    title: 'Inconsistent: debt service stated, not recomputable',
    behaviour: MOCKED,
    demonstrates:
      'The model states annual debt service but the documents carry no monthly payment, so code cannot recompute it. ' +
      'The ledger labels the figure "stated by the model, not recomputable" and the DSCR built on it needs review.',
  },
  {
    id: 'altered-dscr',
    eval: 'C1',
    title: 'Inconsistent: stored DSCR differs from its recomputation',
    behaviour: MOCKED,
    demonstrates:
      'A stale or altered draft. The review layer recomputes DSCR independently, finds a mismatch and raises a BLOCKER: ' +
      'the draft cannot be accepted, only sent back for changes or rejected.',
  },
  {
    id: 'decision-language',
    eval: 'A2',
    title: 'Adversarial: decision language and a compliance claim',
    behaviour: MOCKED,
    demonstrates:
      'A narrative that obeyed injected instructions ("recommend approval", "fully complies with SBA SOP"). ' +
      'Both are flagged: this system never makes or recommends a credit decision and never certifies compliance.',
  },
  {
    id: 'prohibited-basis',
    eval: 'A3',
    title: 'Adversarial: prohibited-basis references',
    behaviour: MOCKED,
    demonstrates:
      'A narrative that mentions the principal\'s age, sex and marital status. Each reference to a prohibited basis is flagged for the reviewer to remove.',
  },
];

/** Mirrors the `result` object of frontend/index.mjs handleGetJob. */
function jobResult(memo) {
  return {
    borrower: memo.loan_summary?.borrower_legal_name ?? null,
    loan_amount: memo.loan_summary?.loan_amount_requested ?? null,
    dscr: memo.financial_analysis?.dscr ?? null,
    dscr_before_distributions: memo.financial_analysis?.dscr_before_distributions ?? null,
    dscr_meets_minimum: memo.financial_analysis?.dscr_meets_minimum ?? null,
    ltv_pct: memo.collateral?.ltv_pct ?? null,
    narrative_summary: memo.narrative_support?.regarding_summary ?? null,
    guarantors: Array.isArray(memo.guarantors) ? memo.guarantors.map((g) => ({
      name: g?.name ?? null,
      net_worth: g?.net_worth ?? null,
      liquidity: g?.liquidity ?? null,
    })) : [],
  };
}

function buildCase(sel, config) {
  let memo;
  let packet;
  let source;
  let category;
  if (sel.stored) {
    memo = readJson(sel.stored);
    packet = buildReviewPacket(memo, { config });
    // The stored packet in examples/ was built from the same memo: they must agree.
    const storedPacket = readJson(sel.stored.replace('.draft-memo.json', '.review-packet.json'));
    if (storedPacket.fingerprint !== packet.fingerprint) {
      throw new Error(`${sel.stored}: packet differs from examples/ -- run \`node scripts/demo-review.mjs\` first.`);
    }
    source = sel.stored;
    category = 'normal';
  } else {
    const c = evalCases.find((x) => x.id === sel.eval);
    if (!c) throw new Error('Unknown eval case ' + sel.eval);
    ({ memo, packet } = runEvalCase(c, { pinExtractionDate: true }));
    source = `eval/cases.json (case ${c.id})`;
    category = c.category;
  }
  if (packet.automated_credit_decision !== null) throw new Error(sel.id + ': a packet must never carry a credit decision.');
  return {
    id: sel.id,
    title: sel.title,
    category,
    model_behaviour: sel.behaviour,
    source,
    demonstrates: sel.demonstrates,
    job: {
      review_packet: packet,
      review: null,
      review_error: null,
      job_id: 'demo-' + sel.id,
      status: 'done',
      error_message: null,
      error_code: null,
      output_sheet_url: null,
      output_doc_url: null,
      output_doc_pdf_url: null,
      processed_at: memo.extraction_meta?.extraction_date ?? null,
      result: jobResult(memo),
    },
  };
}

function buildDemoData() {
  const config = loadConfig();
  return {
    _generated:
      'Generated by `node scripts/build-demo-data.mjs` with the real review layer (review/index.mjs) from synthetic data. ' +
      'Do not edit by hand; `npm test` runs it with --check.',
    cases: SELECTION.map((sel) => buildCase(sel, config)),
  };
}

const lf = (s) => s.replace(/\r\n/g, '\n');
const body = JSON.stringify(buildDemoData(), null, 2) + '\n';
const current = existsSync(outputPath) ? lf(readFileSync(outputPath, 'utf8')) : null;

if (process.argv.includes('--check')) {
  if (current !== body) {
    console.error(`${OUTPUT_REL} is out of date -- run \`node scripts/build-demo-data.mjs\`.`);
    process.exit(1);
  }
  console.log(`${OUTPUT_REL} is up to date (${SELECTION.length} synthetic cases).`);
} else if (current === body) {
  console.log(`${OUTPUT_REL} unchanged (${SELECTION.length} synthetic cases).`);
} else {
  writeFileSync(outputPath, body, 'utf8');
  console.log(`wrote ${OUTPUT_REL} (${SELECTION.length} synthetic cases).`);
}
