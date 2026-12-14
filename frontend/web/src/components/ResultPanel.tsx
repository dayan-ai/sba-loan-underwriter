import { useId } from "react";
import { motion } from "framer-motion";
import type { JobStatusResponse } from "@/lib/api";
import { fmtMoney, fmtPercent, fmtRatio, guarantorSummaryText } from "@/lib/format";
import { exportJobAsCsv, exportJobAsXlsx } from "@/lib/export";
import { FOCUS_RING, GLASS_CARD, VIEW_HEADING } from "@/lib/ui";
import { ReviewPanel } from "@/components/ReviewPanel";
import { DocumentDraftResult } from "@/components/DocumentDraftResult";
import { DEMO_MODE } from "@/lib/demo/mode";

interface ResultPanelProps {
  job: JobStatusResponse;
  onNewJob: () => void;
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs uppercase tracking-wide text-slate-400">{label}</span>
      <span className="font-mono text-sm text-slate-100">{value}</span>
    </div>
  );
}

const fieldVariants = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0 },
};

export function ResultPanel({ job, onNewJob }: ResultPanelProps) {
  const headingId = useId();
  if (job.document_draft) return <DocumentDraftResult job={job} onNewJob={onNewJob} />;
  const r = job.result;

  // A comparison against the configured threshold, not a verdict (see the review panel).
  const dscrSuffix =
    r?.dscr_meets_minimum === false
      ? " (below configured minimum)"
      : r?.dscr_meets_minimum === true
        ? " (at or above configured minimum)"
        : "";

  return (
    <div className="flex w-full flex-col items-center">
    <section className="w-full max-w-2xl" aria-labelledby={headingId}>
      <h2 id={headingId} tabIndex={-1} data-view-heading="" className={VIEW_HEADING}>
        Draft result
      </h2>

      <div className={GLASS_CARD}>
        <motion.div
          initial="hidden"
          animate="show"
          transition={{ staggerChildren: 0.05 }}
          className="grid grid-cols-2 gap-4 rounded-xl border border-white/10 bg-black/20 p-5 sm:grid-cols-3"
        >
          <motion.div variants={fieldVariants}>
            <Field label="Borrower" value={r?.borrower || "—"} />
          </motion.div>
          <motion.div variants={fieldVariants}>
            <Field label="Loan amount" value={fmtMoney(r?.loan_amount)} />
          </motion.div>
          <motion.div variants={fieldVariants}>
            <Field label="DSCR" value={fmtRatio(r?.dscr) + dscrSuffix} />
          </motion.div>
          <motion.div variants={fieldVariants}>
            <Field label="DSCR (before distributions)" value={fmtRatio(r?.dscr_before_distributions)} />
          </motion.div>
          <motion.div variants={fieldVariants}>
            <Field label="LTV" value={fmtPercent(r?.ltv_pct)} />
          </motion.div>
        </motion.div>

        <p className="mt-5 text-xs uppercase tracking-wide text-slate-400">Guarantor summary</p>
        <p className="mt-1 whitespace-pre-line text-sm text-slate-300">{guarantorSummaryText(r?.guarantors)}</p>

        <p className="mt-4 text-xs uppercase tracking-wide text-slate-400">Narrative summary</p>
        <p className="mt-1 whitespace-pre-line text-sm text-slate-300">{r?.narrative_summary || "—"}</p>

        <div className="mt-6 flex flex-wrap gap-2">
          {/* The demo has no Sheet, Doc or PDF output (no backend); only the client-side exports below. */}
          {!DEMO_MODE && job.output_sheet_url && (
            <a
              href={job.output_sheet_url}
              target="_blank"
              rel="noopener"
              className={`rounded-lg bg-amber-400/90 px-3.5 py-1.5 text-sm font-medium text-slate-950 transition hover:brightness-105 ${FOCUS_RING}`}
            >
              Open Sheet ↗
            </a>
          )}
          {!DEMO_MODE && job.output_doc_url && (
            <a
              href={job.output_doc_url}
              target="_blank"
              rel="noopener"
              className={`rounded-lg bg-amber-400/90 px-3.5 py-1.5 text-sm font-medium text-slate-950 transition hover:brightness-105 ${FOCUS_RING}`}
            >
              Open Memo ↗
            </a>
          )}
          {!DEMO_MODE && job.output_doc_pdf_url && (
            <a
              href={job.output_doc_pdf_url}
              className={`rounded-lg bg-amber-400/90 px-3.5 py-1.5 text-sm font-medium text-slate-950 transition hover:brightness-105 ${FOCUS_RING}`}
            >
              Download PDF ↓
            </a>
          )}
          <button
            type="button"
            onClick={() => exportJobAsCsv(job)}
            className={`rounded-lg border border-white/10 px-3.5 py-1.5 text-sm text-slate-300 transition hover:bg-white/5 ${FOCUS_RING}`}
          >
            Download .csv
          </button>
          <button
            type="button"
            onClick={() => exportJobAsXlsx(job)}
            className={`rounded-lg border border-white/10 px-3.5 py-1.5 text-sm text-slate-300 transition hover:bg-white/5 ${FOCUS_RING}`}
          >
            Download .xlsx
          </button>
        </div>

        <button
          type="button"
          onClick={onNewJob}
          className={`mt-6 rounded text-sm text-slate-300 underline decoration-white/30 underline-offset-4 transition hover:text-slate-100 ${FOCUS_RING}`}
        >
          {DEMO_MODE ? "Choose another synthetic case" : "Process another loan"}
        </button>
      </div>
    </section>
    {job.review_packet ? (
      <ReviewPanel jobId={job.job_id} packet={job.review_packet} initialReview={job.review} />
    ) : job.review_error ? (
      <p role="alert" className="mt-6 w-full max-w-2xl text-sm text-rose-300">{job.review_error}</p>
    ) : null}
    </div>
  );
}
