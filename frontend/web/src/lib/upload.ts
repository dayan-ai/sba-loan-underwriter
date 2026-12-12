/*
 * Presigned upload (browser -> Supabase Storage directly), ported verbatim
 * (behavior, not styling) from ../../public/app.js's uploadWithRetry/
 * uploadAll/putToStorage. The Lambda only issues signed upload URLs
 * (POST /api/uploads) and, once every file is in Storage, records the job
 * (POST /api/jobs) -- see lib/api.ts. File bytes never go through the
 * Lambda, so the 6 MB Function URL request cap does not apply.
 */

export const UPLOAD_CONCURRENCY = 3;
const UPLOAD_ATTEMPTS = 3;

export function fmtBytes(n: number): string {
  if (n <= 0) return "0 KB";
  return n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
}

class RetryableUploadError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = "RetryableUploadError";
    this.retryable = retryable;
  }
}

// Storage never overwrites an uploaded document. So when a retry finds the
// file already there, the first attempt did land and only its response was
// lost: that counts as done. (The server still checks every file's size
// before the job starts.)
function alreadyExists(xhr: XMLHttpRequest): boolean {
  try {
    const b = JSON.parse(xhr.responseText) as { statusCode?: string; error?: string; message?: string };
    return b.statusCode === "409" || b.error === "Duplicate" || /already exists/i.test(b.message || "");
  } catch {
    return false;
  }
}

// One PUT straight to Storage. Multipart with an empty-named file part is what
// supabase-js's uploadToSignedUrl sends for a browser File. XHR rather than
// fetch because only XHR reports upload progress.
function putToStorage(
  url: string,
  file: File,
  onProgress: (loaded: number) => void,
  isRetry: boolean,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = (message: string, retryable: boolean) => reject(new RetryableUploadError(message, retryable));
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else if (isRetry && alreadyExists(xhr)) resolve();
      else fail("HTTP " + xhr.status, xhr.status >= 500 || xhr.status === 408 || xhr.status === 429);
    };
    xhr.onerror = () => fail("network error", true);
    xhr.onabort = () => fail("aborted", false);
    const form = new FormData();
    form.append("cacheControl", "3600");
    form.append("", file.type === "application/pdf" ? file : new Blob([file], { type: "application/pdf" }), file.name);
    xhr.send(form);
  });
}

// A signed URL is bound to its object path, so retrying a dropped connection
// can only ever write the same file to the same place.
async function uploadWithRetry(file: File, url: string, onProgress: (loaded: number) => void): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      onProgress(0);
      await putToStorage(url, file, onProgress, attempt > 1);
      onProgress(file.size);
      return;
    } catch (err) {
      const retryable = err instanceof RetryableUploadError && err.retryable;
      if (!retryable || attempt >= UPLOAD_ATTEMPTS) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`Could not upload "${file.name}" (${message}).`);
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
    }
  }
}

export interface UploadTarget {
  url: string;
}

export async function uploadAll(
  files: File[],
  uploads: UploadTarget[],
  onProgress: (loaded: number, total: number, done: number) => void,
): Promise<void> {
  const total = files.reduce((sum, f) => sum + f.size, 0);
  const loaded = files.map(() => 0);
  let done = 0;
  let next = 0;
  let failure: Error | null = null;
  const report = () => onProgress(loaded.reduce((a, b) => a + b, 0), total, done);

  async function worker() {
    while (!failure) {
      const i = next++;
      if (i >= files.length) return;
      try {
        await uploadWithRetry(files[i], uploads[i].url, (n) => {
          loaded[i] = n;
          report();
        });
        done++;
        report();
      } catch (err) {
        failure = failure || (err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, files.length) }, worker));
  if (failure) throw failure;
}
