#!/usr/bin/env node
/*
 * Builds the GitHub Release assets into dist/release/<tag>/ (Node 22+, no
 * extra dependencies, no network apart from npm ci, synthetic data only):
 *
 *   sba-loan-underwriter-<tag>-browser-demo.zip    static demo + serve.mjs (node serve.mjs)
 *   sba-loan-underwriter-<tag>-synthetic-pdfs.zip  both synthetic cases + ground truth
 *   sample-report-<case>.md                         reports from the browser-local parser
 *   RELEASE_NOTES.md                                docs/releases/<tag>.md
 *   SHA256SUMS.txt                                  sha256sum -c compatible
 *
 *   node scripts/build-release.mjs [--tag v0.1.0] [--skip-build]
 *
 * --skip-build reuses an existing frontend/web/out (from npm run build:demo).
 * ZIP entries are sorted with a fixed timestamp, so the synthetic-PDF bundle is
 * byte-reproducible; the demo build itself embeds Next.js build ids.
 * See docs/RELEASING.md.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const web = join(root, "frontend", "web");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const args = process.argv.slice(2);
const tagIndex = args.indexOf("--tag");
const tag = tagIndex >= 0 ? args[tagIndex + 1] : `v${pkg.version}`;
if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(tag ?? "")) throw new Error(`Invalid tag "${tag}".`);
if (tag !== `v${pkg.version}`) throw new Error(`Tag ${tag} does not match package.json version ${pkg.version}.`);
const notes = join(root, "docs", "releases", `${tag}.md`);
if (!existsSync(notes)) throw new Error(`Missing release notes: ${relative(root, notes)}`);

const outDir = join(root, "dist", "release", tag);
const CASES = ["cypress-ridge", "trailhead-projection"];
const DOS_TIME = 0; // 00:00:00
const DOS_DATE = ((2026 - 1980) << 9) | (12 << 5) | 1; // 2026-12-01

function run(command, commandArgs, cwd) {
  const result = spawnSync(command, commandArgs, { cwd, stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) throw new Error(`${command} ${commandArgs.join(" ")} failed (${result.status}).`);
}

function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

function localHeader(nameBytes, data, packed) {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x0800, 6); // UTF-8 names
  header.writeUInt16LE(8, 8); // deflate
  header.writeUInt16LE(DOS_TIME, 10);
  header.writeUInt16LE(DOS_DATE, 12);
  header.writeUInt32LE(crc32(data), 14);
  header.writeUInt32LE(packed.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(nameBytes.length, 26);
  return header;
}

/** Deterministic ZIP (deflate, sorted entries, fixed timestamps). entries: [{ name, data }]. */
function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const nameBytes = Buffer.from(name, "utf8");
    const packed = deflateRawSync(data, { level: 9 });
    const header = localHeader(nameBytes, data, packed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    header.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);
    locals.push(header, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += header.length + nameBytes.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centrals.reduce((total, part) => total + part.length, 0), 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

function treeEntries(dir, prefix) {
  return listFiles(dir).map((path) => ({
    name: `${prefix}/${relative(dir, path).split(sep).join("/")}`,
    data: readFileSync(path),
  }));
}

const demoReadme = (folder) => `SBA Loan Underwriter ${tag} - static browser demo

Synthetic documents only. This is a prototype that prepares DRAFTS for a qualified
human reviewer; it does not approve, deny or recommend credit.

Run (Node.js 22 or later, no install step):

  cd ${folder}
  node serve.mjs

then open http://localhost:8080/ (PORT=3100 node serve.mjs to change the port).
PDF text is parsed in your browser with PDF.js; no file is uploaded, no AI or
OCR is used, and nothing is stored after you reload the page. Try it with the
PDFs from the synthetic-pdfs ZIP of the same release.
`;

const pdfReadme = `SBA Loan Underwriter ${tag} - synthetic example PDFs

Every borrower, person, address and figure in these files is FICTIONAL, generated
by synthetic/generate.py for pipeline testing. Not real tax filings.

cypress-ridge/         existing dental practice, 7 PDFs (3 years of 1120-S returns,
                       business financials, loan request, two personal financial
                       statements) + ground-truth.json
trailhead-projection/  new entity, 4 PDFs (loan request, 3-year projection,
                       no-activity letter, one personal financial statement)
                       + ground-truth.json

The browser-local parser reads explicitly labelled fields only. On trailhead-projection
it leaves projected income blank on purpose (projections are not historical results).
`;

function buildAssets(site) {
  const demoFolder = `sba-loan-underwriter-demo-${tag}`;
  const assets = {
    [`sba-loan-underwriter-${tag}-browser-demo.zip`]: zip([
      ...treeEntries(site, `${demoFolder}/site`),
      { name: `${demoFolder}/serve.mjs`, data: readFileSync(join(web, "scripts", "serve-static.mjs")) },
      { name: `${demoFolder}/README.txt`, data: Buffer.from(demoReadme(demoFolder)) },
      { name: `${demoFolder}/LICENSE`, data: readFileSync(join(root, "LICENSE")) },
    ]),
    [`sba-loan-underwriter-${tag}-synthetic-pdfs.zip`]: zip([
      ...CASES.flatMap((name) => treeEntries(join(root, "synthetic", "out", name), `synthetic-pdfs-${tag}/${name}`)),
      { name: `synthetic-pdfs-${tag}/README.txt`, data: Buffer.from(pdfReadme) },
    ]),
  };
  for (const name of CASES) {
    assets[`sample-report-${name}.md`] = readFileSync(join(root, "examples", "browser-demo", `${name}.underwriting-review-report.md`));
  }
  assets["RELEASE_NOTES.md"] = readFileSync(notes);
  return assets;
}

function main() {
  if (!args.includes("--skip-build")) {
    run("npm", ["ci"], web);
    run("npm", ["run", "build:demo"], web);
  }
  run("npm", ["run", "samples:check"], web);
  const site = join(web, "out");
  if (!existsSync(join(site, "index.html"))) throw new Error("frontend/web/out is missing; run npm run build:demo.");

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const assets = buildAssets(site);
  const sums = Object.entries(assets).map(([name, data]) => {
    writeFileSync(join(outDir, name), data);
    return `${createHash("sha256").update(data).digest("hex")}  ${name}`;
  });
  writeFileSync(join(outDir, "SHA256SUMS.txt"), `${sums.join("\n")}\n`);
  for (const name of [...Object.keys(assets), "SHA256SUMS.txt"]) {
    console.log(`${String(statSync(join(outDir, name)).size).padStart(9)}  ${relative(root, join(outDir, name))}`);
  }
}

main();
