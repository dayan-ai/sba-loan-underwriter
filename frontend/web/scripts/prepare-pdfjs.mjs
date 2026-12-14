import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const webDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const workerSource = join(webDir, "node_modules", "pdfjs-dist", "build", "pdf.worker.min.mjs");
const publicDir = join(webDir, "public");
const workerTarget = join(publicDir, "pdf.worker.min.mjs");

await mkdir(publicDir, { recursive: true });
await copyFile(workerSource, workerTarget);
