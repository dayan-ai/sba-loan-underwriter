import { useId } from "react";
import { motion } from "framer-motion";
import type { JobStatus } from "@/lib/api";
import { GLASS_CARD, VIEW_HEADING } from "@/lib/ui";
import { DEMO_MODE } from "@/lib/demo/mode";

const STEPS: { key: JobStatus; label: string }[] = [
  { key: "uploaded", label: "Uploaded" },
  { key: "extracting", label: "Extracting" },
  { key: "drafting", label: "Drafting" },
  { key: "done", label: "Done" },
];
const STEP_ORDER = STEPS.map((s) => s.key);

/** Plain-language status for the badge and the screen-reader announcement. */
export const STATUS_TEXT: Record<JobStatus, string> = {
  uploaded: "Documents uploaded — waiting to start",
  extracting: "Extracting figures from the documents",
  drafting: "Drafting the credit memo",
  done: "Draft ready",
  error: "The job failed",
};

interface StatusPanelProps {
  jobId: string;
  status: JobStatus;
  /** The last status check failed transiently and is being retried. */
  reconnecting: boolean;
}

export function StatusPanel({ jobId, status, reconnecting }: StatusPanelProps) {
  const headingId = useId();
  const currentIdx = STEP_ORDER.indexOf(status);
  const statusText = STATUS_TEXT[status] ?? status;

  return (
    <section className="w-full max-w-lg text-center" aria-labelledby={headingId}>
      <h2 id={headingId} tabIndex={-1} data-view-heading="" className={VIEW_HEADING}>
        Processing
      </h2>

      <div className={GLASS_CARD}>
        {DEMO_MODE && (
          <p role="note" className="mb-4 rounded-lg border border-fuchsia-300/30 bg-fuchsia-950/60 px-3 py-2 text-xs text-fuchsia-100">
            Simulated — no AI model is called in this demo. These steps replay a result precomputed from synthetic data.
          </p>
        )}
        <p className="font-mono text-xs text-slate-400">
          Job <span className="text-slate-300">{jobId}</span>
        </p>

        {/* Polite live region (audit SBA-M7): stays mounted while the status
            changes, so each change is announced once without interrupting. */}
        <div aria-live="polite" aria-atomic="true" className="mt-4 flex flex-col items-center gap-2">
          <motion.span
            key={status}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-slate-200"
          >
            <span className="sr-only">Status: </span>
            {statusText}
          </motion.span>
          {reconnecting && (
            <span className="text-xs text-amber-200">Connection problem — retrying the status check…</span>
          )}
        </div>

        <ol className="mt-6 grid grid-cols-4 gap-2" aria-label="Progress">
          {STEPS.map((step, idx) => {
            const complete = idx < currentIdx;
            const active = idx === currentIdx;
            return (
              <motion.li
                key={step.key}
                aria-current={active ? "step" : undefined}
                animate={{ scale: active ? 1.05 : 1 }}
                transition={{ duration: 0.25 }}
                className={[
                  "rounded-lg px-2 py-2 text-xs font-medium transition-colors duration-300",
                  complete && "bg-emerald-700 text-white",
                  active && "bg-sky-700 text-white shadow-lg shadow-sky-400/30",
                  !complete && !active && "bg-white/5 text-slate-400",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {step.label}
                {complete && <span className="sr-only"> (complete)</span>}
              </motion.li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
