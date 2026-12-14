/*
 * Sample underwriting reports for the two synthetic cases, produced by the
 * same browser-local parser (src/lib/documentProcessing.ts) and report builder
 * (src/lib/documentReport.ts) the hosted demo runs. Node 22.18+ strips the
 * TypeScript types; no network, no AI, synthetic PDFs only.
 *
 *   node scripts/release-samples.mts           write ../../examples/browser-demo/*.md
 *   node scripts/release-samples.mts --check   fail if those files are out of date
 *
 * The extraction timestamp, job id and processing time are pinned so the output
 * (including the review fingerprint) is reproducible; the UI uses the real time.
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDocumentJob, extractDocuments } from "../src/lib/documentProcessing.ts";
import { documentReportMarkdown } from "../src/lib/documentReport.ts";

const PINNED_TIME = "2026-12-01T10:00:00.000Z";
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const outputDir = join(repoRoot, "examples", "browser-demo");
const CASES = ["cypress-ridge", "trailhead-projection"];

async function reportFor(caseName: string): Promise<string> {
  const caseDir = join(repoRoot, "synthetic", "out", caseName);
  const names = readdirSync(caseDir).filter((name) => name.endsWith(".pdf")).sort();
  const files = names.map((name) => new File([readFileSync(join(caseDir, name))], name, { type: "application/pdf" }));
  const draft = await extractDocuments(files, () => undefined);
  const pinned = { ...draft, memo: { ...draft.memo, extraction_meta: { ...draft.memo.extraction_meta, extraction_date: PINNED_TIME } } };
  const job = await buildDocumentJob(pinned, `sample-${caseName}`, PINNED_TIME);
  const markdown = documentReportMarkdown(job);
  if (markdown === null) throw new Error(`${caseName}: no review packet was produced.`);
  return markdown;
}

function readOrEmpty(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

const check = process.argv.includes("--check");
mkdirSync(outputDir, { recursive: true });
let stale = 0;
for (const caseName of CASES) {
  const target = join(outputDir, `${caseName}.underwriting-review-report.md`);
  const markdown = await reportFor(caseName);
  if (!check) {
    writeFileSync(target, markdown);
    console.log(`wrote ${target}`);
  } else if (readOrEmpty(target) !== markdown) {
    stale += 1;
    console.error(`stale: ${target} (run node scripts/release-samples.mts)`);
  }
}
if (stale) process.exit(1);
