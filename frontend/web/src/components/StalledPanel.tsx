import { useId } from "react";
import type { JobStatus } from "@/lib/api";
import type { StallReason } from "@/lib/polling";
import { FOCUS_RING, GLASS_CARD, VIEW_HEADING } from "@/lib/ui";
import { STATUS_TEXT } from "@/components/StatusPanel";

interface StalledPanelProps {
  jobId: string;
  status: JobStatus;
  reason: StallReason;
  onKeepWaiting: () => void;
  onStartOver: () => void;
}

const COPY: Record<StallReason, { title: string; body: string }> = {
  time_limit: {
    title: "This is taking longer than expected",
    body: "The draft has not finished after 15 minutes. Large or unusual documents can take longer, or the job may be stuck.",
  },
  unreachable: {
    title: "Can't reach the server",
    body: "Several status checks in a row failed. Check your connection, then keep waiting to try again.",
  },
};

/** Shown when polling stops (audit SBA-M5): the user decides whether to keep waiting or start over. */
export function StalledPanel({ jobId, status, reason, onKeepWaiting, onStartOver }: StalledPanelProps) {
  const headingId = useId();
  const copy = COPY[reason];

  return (
    <section className="w-full max-w-lg text-center" aria-labelledby={headingId}>
      <h2 id={headingId} tabIndex={-1} data-view-heading="" className={VIEW_HEADING}>
        {copy.title}
      </h2>
      <div className={GLASS_CARD}>
        <p className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          {copy.body}
        </p>
        <p className="mt-4 text-xs text-slate-400">
          Last known status: <span className="text-slate-200">{STATUS_TEXT[status] ?? status}</span>
          <br />
          Job <span className="font-mono text-slate-300">{jobId}</span>
        </p>
        <p className="mt-2 text-xs text-slate-400">
          Starting over only leaves this screen; it does not cancel the job.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={onKeepWaiting}
            className={`rounded-lg bg-gradient-to-r from-sky-700 to-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-indigo-500/25 transition hover:brightness-110 ${FOCUS_RING}`}
          >
            Keep waiting
          </button>
          <button
            type="button"
            onClick={onStartOver}
            className={`rounded-lg border border-white/15 px-4 py-2 text-sm text-slate-200 transition hover:bg-white/5 ${FOCUS_RING}`}
          >
            Start over
          </button>
        </div>
      </div>
    </section>
  );
}
