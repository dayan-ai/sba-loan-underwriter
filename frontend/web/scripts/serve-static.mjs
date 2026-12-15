#!/usr/bin/env node
/*
 * Minimal, dependency-free static server for the exported demo (Node 22+).
 * Shipped as serve.mjs in the release ZIP; also usable from the repository:
 *
 *   node scripts/serve-static.mjs out            # after npm run build:demo
 *   node serve.mjs                               # inside the extracted release ZIP (serves ./site)
 *
 * Binds to 127.0.0.1 (a secure context, so SHA-256 review fingerprints work),
 * port 8080 by default (PORT=... to change). Serves .mjs as JavaScript so the
 * PDF.js worker loads, maps clean URLs to .html files and refuses paths
 * outside the site directory.
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.argv[2] ?? join(scriptDir, "site"));
const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? "127.0.0.1";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json",
};
const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};

async function isFile(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function resolveFile(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0]);
  } catch {
    return null;
  }
  const target = resolve(root, `.${decoded}`);
  if (target !== root && !target.startsWith(root + sep)) return null;
  for (const candidate of [target, `${target}.html`, join(target, "index.html")]) {
    if (await isFile(candidate)) return candidate;
  }
  return null;
}

createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, HEADERS).end();
    return;
  }
  const file = await resolveFile(request.url ?? "/");
  const fallback = join(root, "404.html");
  const path = file ?? ((await isFile(fallback)) ? fallback : null);
  if (!path) {
    response.writeHead(404, { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
    return;
  }
  const body = await readFile(path);
  response.writeHead(file ? 200 : 404, {
    ...HEADERS,
    "Content-Type": TYPES[extname(path)] ?? "application/octet-stream",
  });
  response.end(request.method === "HEAD" ? undefined : body);
}).listen(port, host, () => {
  console.log(`Serving ${root} at http://localhost:${port}/ (synthetic PDFs only; Ctrl+C to stop)`);
});
