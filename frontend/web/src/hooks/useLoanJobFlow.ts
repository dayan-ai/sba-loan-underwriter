"use client";

/*
 * Orchestrates the whole upload -> status -> result flow: one hook, six
 * views (upload, status, stalled, result, trial = the daily-limit screen,
 * error). See lib/api.ts for the typed requests, lib/upload.ts for the
 * presigned-upload mechanics and lib/polling.ts for the polling policy
 * (backoff on transient errors, overall time limit).
 */
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ApiError,
  DAILY_LIMIT_ERROR_CODE,
  SessionExpiredError,
  createJob,
  createDocumentJob,
  createUploadTickets,
  getJob,
  type JobStatus,
  type JobStatusResponse,
} from "@/lib/api";
import { fmtBytes, uploadAll } from "@/lib/upload";
import { isTransientPollError, nextPollStep, type StallReason } from "@/lib/polling";
import { buildDocumentJob, extractDocuments } from "@/lib/documentProcessing";
import { DEMO_MODE } from "@/lib/demo/mode";
import { canProcessUpload, uploadSelectionReducer } from "@/lib/uploadSelection";

export type FlowView =
  | { kind: "upload" }
  /** `reconnecting`: the last status check failed transiently and is being retried. */
  | { kind: "status"; jobId: string; status: JobStatus; reconnecting: boolean }
  /** Polling stopped (time limit or server unreachable); the job itself may still be running. */
  | { kind: "stalled"; jobId: string; status: JobStatus; reason: StallReason }
  | { kind: "result"; job: JobStatusResponse }
  | { kind: "trial" }
  | { kind: "error"; message: string };

export interface UploadProgress {
  text: string;
  percent: number;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong.";
}

export function useLoanJobFlow() {
  const router = useRouter();

  const [view, setView] = useState<FlowView>({ kind: "upload" });
  const [selection, dispatchSelection] = useReducer(uploadSelectionReducer, {
    files: [],
    syntheticOnlyAcknowledged: false,
  });
  const { files, syntheticOnlyAcknowledged } = selection;
  const [busy, setBusy] = useState(false); // true from Process click until the job exists (or the attempt fails)
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const attemptRef = useRef(0);
  const processingControllerRef = useRef<AbortController | null>(null);

  // Leaving mid-upload would silently abandon the files already sent.
  useEffect(() => {
    if (!busy) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [busy]);

  const addFiles = useCallback(
    (incoming: FileList | File[]) => {
      if (busy) return;
      dispatchSelection({ type: "add-files", files: Array.from(incoming) });
      setUploadError(null);
    },
    [busy],
  );

  const removeFile = useCallback(
    (index: number) => {
      if (busy) return;
      dispatchSelection({ type: "remove-file", index });
      setUploadError(null);
    },
    [busy],
  );

  const setSyntheticOnlyAcknowledged = useCallback((acknowledged: boolean) => {
    dispatchSelection({ type: "acknowledge-synthetic-only", acknowledged });
  }, []);

  const reset = useCallback(() => {
    attemptRef.current += 1;
    processingControllerRef.current?.abort();
    processingControllerRef.current = null;
    setBusy(false);
    dispatchSelection({ type: "reset" });
    setUploadError(null);
    setProgress(null);
    setView({ kind: "upload" });
  }, []);

  const submit = useCallback(async () => {
    if (!canProcessUpload(files, busy, DEMO_MODE, syntheticOnlyAcknowledged)) return;
    const attempt = ++attemptRef.current;
    const isCurrentAttempt = () => attempt === attemptRef.current;
    const controller = new AbortController();
    processingControllerRef.current = controller;
    setBusy(true);
    setUploadError(null);
    const selected = files.slice();
    try {
      if (DEMO_MODE) {
        setProgress({ text: "Reading PDFs locally in this browser…", percent: 0 });
        const draft = await extractDocuments(selected, (completed, total, filename) => {
          if (!isCurrentAttempt()) return;
          setProgress({
            text: `Read ${filename} locally — ${completed} of ${total} PDFs`,
            percent: (completed / total) * 90,
          });
        }, controller.signal);
        if (!isCurrentAttempt()) return;
        setProgress({ text: "Building calculations and evidence locally…", percent: 95 });
        const localJob = await buildDocumentJob(draft, "pending");
        if (!isCurrentAttempt()) return;
        const job = await createDocumentJob(localJob);
        if (!isCurrentAttempt()) return;
        dispatchSelection({ type: "reset" });
        setView({ kind: "status", jobId: job.job_id, status: "uploaded", reconnecting: false });
        return;
      }

      setProgress({ text: "Preparing upload…", percent: 0 });
      const issued = await createUploadTickets(selected.map((f) => ({ filename: f.name, size: f.size })));
      if (!isCurrentAttempt()) return;
      if (!Array.isArray(issued.uploads) || issued.uploads.length !== selected.length) {
        throw new Error("Unexpected response while preparing the upload.");
      }

      await uploadAll(selected, issued.uploads, (loaded, total, done) => {
        if (!isCurrentAttempt()) return;
        setProgress({
          text:
            `Uploading ${fmtBytes(loaded)} of ${fmtBytes(total)} — ` +
            `${done} of ${selected.length} ${selected.length === 1 ? "file" : "files"}`,
          percent: total ? (loaded / total) * 100 : 100,
        });
      });

      // Every file is in Storage; only now is the job created and the pipeline started.
      setProgress({ text: "Starting analysis…", percent: 100 });
      const job = await createJob(issued.ticket);

      if (!isCurrentAttempt()) return;
      dispatchSelection({ type: "reset" });
      setView({ kind: "status", jobId: job.job_id, status: "uploaded", reconnecting: false });
    } catch (err) {
      if (!isCurrentAttempt()) return;
      if (err instanceof SessionExpiredError) {
        router.replace("/login");
        return;
      }
      setUploadError(errorMessage(err));
    } finally {
      if (isCurrentAttempt()) {
        processingControllerRef.current = null;
        setBusy(false);
        setProgress(null);
      }
    }
  }, [files, busy, router, syntheticOnlyAcknowledged]);

  // --- status polling --------------------------------------------------------

  const activeJobId = view.kind === "status" ? view.jobId : null;
  // Kept in sync in its own effect, never written during render (a real
  // lint finding from this project's react-hooks/refs rule, not noise --
  // mutating a ref mid-render breaks the purity the React Compiler assumes).
  // This avoids the polling effect below depending on `router` directly,
  // which has no documented identity-stability guarantee and would restart
  // the poll loop on every re-render if it isn't stable.
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  });

  useEffect(() => {
    if (activeJobId === null) return;
    const jobId = activeJobId;
    // Aborted on unmount or when the view leaves this job: stops the loop and
    // cancels any in-flight request.
    const controller = new AbortController();
    const startedAt = Date.now();
    let consecutiveFailures = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    function scheduleNext() {
      const step = nextPollStep({ consecutiveFailures, elapsedMs: Date.now() - startedAt });
      if (step.kind === "stalled") {
        setView((prev) => ({
          kind: "stalled",
          jobId,
          reason: step.reason,
          status: prev.kind === "status" ? prev.status : "uploaded",
        }));
        return;
      }
      timer = setTimeout(poll, step.delayMs);
    }

    async function poll() {
      let data: JobStatusResponse;
      try {
        data = await getJob(jobId, { signal: controller.signal });
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof SessionExpiredError) {
          routerRef.current.replace("/login");
          return;
        }
        if (isTransientPollError(err)) {
          consecutiveFailures += 1;
          setView((prev) =>
            prev.kind === "status" && prev.jobId === jobId && !prev.reconnecting ? { ...prev, reconnecting: true } : prev,
          );
          scheduleNext();
          return;
        }
        setView({ kind: "error", message: err instanceof ApiError ? err.message : "Could not check status." });
        return;
      }
      if (controller.signal.aborted) return;
      consecutiveFailures = 0;

      if (data.status === "error") {
        setView(
          data.error_code === DAILY_LIMIT_ERROR_CODE
            ? { kind: "trial" }
            : { kind: "error", message: data.error_message || "The job failed." },
        );
        return;
      }
      if (data.status === "done") {
        setView({ kind: "result", job: data });
        return;
      }
      setView({ kind: "status", jobId, status: data.status, reconnecting: false });
      scheduleNext();
    }

    poll();

    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [activeJobId]);

  /** From the stalled view: resume polling with a fresh time window. */
  const keepWaiting = useCallback(() => {
    setView((prev) =>
      prev.kind === "stalled" ? { kind: "status", jobId: prev.jobId, status: prev.status, reconnecting: false } : prev,
    );
  }, []);

  return {
    view,
    files,
    syntheticOnlyAcknowledged,
    busy,
    uploadError,
    progress,
    addFiles,
    removeFile,
    setSyntheticOnlyAcknowledged,
    submit,
    reset,
    keepWaiting,
  };
}
