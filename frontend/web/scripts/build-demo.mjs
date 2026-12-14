/*
 * `npm run build:demo`: the static PUBLIC DEMO build (docs/DEMO.md).
 * Cross-platform, no extra dependencies:
 *   1. regenerate src/lib/demo/cases.generated.json with the real review
 *      layer (../../scripts/build-demo-data.mjs) when the repository root is
 *      present -- otherwise keep the committed copy, which `npm test`
 *      checks for drift;
 *   2. run `next build` with NEXT_PUBLIC_DEMO_MODE=1, which Next.js inlines so
 *      lib/api.ts answers every call from memory and makes no request.
 * Output: the same static export as `npm run build`, in out/.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const webDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const generator = join(webDir, "..", "..", "scripts", "build-demo-data.mjs");

function run(args, env = process.env) {
  const result = spawnSync(process.execPath, args, { cwd: webDir, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (existsSync(generator)) {
  run([generator]);
} else {
  console.warn(`build:demo: ${generator} not found; using the committed src/lib/demo/cases.generated.json.`);
}

run([join(webDir, "scripts", "prepare-pdfjs.mjs")]);

const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");
run([nextBin, "build"], { ...process.env, NEXT_PUBLIC_DEMO_MODE: "1" });
