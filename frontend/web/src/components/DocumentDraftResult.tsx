"use client";

import { useMemo, useState } from "react";
import type { JobStatusResponse } from "@/lib/api";
import { FOCUS_RING, GLASS_CARD, VIEW_HEADING } from "@/lib/ui";
import { ReviewPanel } from "@/components/ReviewPanel";
import { fmtMoney, fmtPercent, fmtRatio } from "@/lib/format";
import {
  buildDocumentJob,
  copyMemoWithFieldValue,
  DOCUMENT_FIELDS,
  isDocumentFieldPath,
  parseDocumentNumber,
} from "@/lib/documentProcessing";
import { recompute } from "../../../../review/evidence.mjs";
import { renderReviewMarkdown } from "../../../../review/report.mjs";
import { getJob, updateDocumentJob } from "@/lib/api";

interface DocumentDraftResultProps {
  job: JobStatusResponse;
  onNewJob: () => void;
}

function readField(memo: NonNullable<JobStatusResponse["document_draft"]>["memo"], path: string): string | number | null {
  if (path === "loan_summary.borrower_legal_name") return memo.loan_summary.borrower_legal_name;
  if (path === "loan_summary.loan_amount_requested") return memo.loan_summary.loan_amount_requested;
  if (path.startsWith("financial_analysis.")) return memo.financial_analysis[path.slice("financial_analysis.".length)] ?? null;
  if (path === "collateral.purchase_price") return memo.collateral.purchase_price;
  if (path === "collateral.appraised_value") return memo.collateral.appraised_value;
  return null;
}

function escapeMarkdown(value: string): string {
  return value.replace(/[\\`*_{}\[\]()#+.!<>|]/g, "\\$&").replace(/\r?\n/g, " ");
}

function downloadReport(job: JobStatusResponse): void {
  if (!job.review_packet || !job.document_draft) return;
  const warningNote = [
    "**Processing:** PDF text was parsed in this browser using explicit field labels. No AI, OCR, backend, or external document service was used.",
    "**Use restriction:** Synthetic documents only. Do not use this public deployment for confidential borrower records.",
    job.document_draft.warnings.length
      ? `**Processing warnings:**\n${job.document_draft.warnings.map((warning) => `- ${escapeMarkdown(warning)}`).join("\n")}`
      : "",
  ].filter(Boolean).join("\n\n");
  const markdown = renderReviewMarkdown(job.review_packet, {
    title: "Evidence-backed underwriting draft",
    memo: job.document_draft.memo,
    provenanceNote: warningNote,
    borrowerReferences: job.document_draft.sourceEvidence["loan_summary.borrower_legal_name"] ?? [],
  });
  const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "underwriting-review-report.md";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DocumentDraftResult({ job: initialJob, onNewJob }: DocumentDraftResultProps) {
  const [job, setJob] = useState(initialJob);
  const documentDraft = job.document_draft!;
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(DOCUMENT_FIELDS.map((field) => [field.path, String(readField(documentDraft.memo, field.path) ?? "")])),
  );
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const invalidFields = DOCUMENT_FIELDS.filter(
    (field) => field.kind === "number" && values[field.path].trim() !== "" && Number.isNaN(parseDocumentNumber(values[field.path])),
  );
  const previewMemo = useMemo(() => {
    let next = documentDraft.memo;
    for (const field of DOCUMENT_FIELDS) {
      if (!isDocumentFieldPath(field.path)) continue;
      const value = field.kind === "text"
        ? values[field.path].trim() || null
        : parseDocumentNumber(values[field.path]);
      next = copyMemoWithFieldValue(next, field.path, value);
    }
    return next;
  }, [documentDraft.memo, values]);
  const calculations = recompute(documentDraft.memo);

  async function applyEdits() {
    if (invalidFields.length || updating) return;
    setUpdating(true);
    setError(null);
    try {
      const updated = await buildDocumentJob(
        { ...documentDraft, memo: previewMemo },
        job.job_id,
        job.processed_at,
      );
      await updateDocumentJob(job.job_id, updated);
      setJob(await getJob(job.job_id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The updated draft could not be rebuilt.");
    } finally {
      setUpdating(false);
    }
  }

  const packet = job.review_packet;

  return (
    <div className="flex w-full flex-col items-center">
      <section className="w-full max-w-4xl" aria-labelledby="document-result-heading">
        <h2 id="document-result-heading" tabIndex={-1} data-view-heading="" className={VIEW_HEADING}>
          Document-derived draft
        </h2>
        <div className={GLASS_CARD}>
          <p role="note" className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
            Synthetic documents only. Text matching is deliberately conservative; verify every value against its cited page.
            No OCR or AI extraction is performed, and missing or conflicting figures remain blank.
          </p>

          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">EBITDA before distributions</p>
              <p className="mt-1 font-mono text-sm text-slate-100">{fmtMoney(calculations["financial_analysis.ebitda_before_distributions"])}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">EBITDA after distributions</p>
              <p className="mt-1 font-mono text-sm text-slate-100">{fmtMoney(calculations["financial_analysis.ebitda_after_distributions"])}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">Annual debt service</p>
              <p className="mt-1 font-mono text-sm text-slate-100">{fmtMoney(calculations["financial_analysis.annual_debt_service"])}</p>
              {calculations._months_assumed && <p className="mt-1 text-xs text-amber-200">12 months assumed; verify.</p>}
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">DSCR after distributions</p>
              <p className="mt-1 font-mono text-sm text-slate-100">{fmtRatio(calculations["financial_analysis.dscr"])}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">DSCR before distributions</p>
              <p className="mt-1 font-mono text-sm text-slate-100">{fmtRatio(calculations["financial_analysis.dscr_before_distributions"])}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">Loan-to-value</p>
              <p className="mt-1 font-mono text-sm text-slate-100">{fmtPercent(calculations["collateral.ltv_pct"])}</p>
            </div>
          </div>

          <div className="mt-6 border-t border-white/10 pt-5">
            <h3 className="text-sm font-semibold text-slate-100">Extracted fields and source evidence</h3>
            <p className="mt-1 text-xs text-slate-400">
              Values below are editable. A change updates calculations, the evidence ledger, and the downloadable report only after you apply it.
            </p>
            <div className="mt-4 space-y-4">
              {DOCUMENT_FIELDS.map((field) => {
                const sources = documentDraft.sourceEvidence[field.path] ?? [];
                return (
                  <div key={field.path} className="grid gap-2 sm:grid-cols-[minmax(12rem,0.8fr)_minmax(14rem,1fr)]">
                    <label className="text-sm text-slate-200" htmlFor={`field-${field.path}`}>
                      {field.label}
                    </label>
                    <div>
                      <input
                        id={`field-${field.path}`}
                        type={field.kind === "number" ? "number" : "text"}
                        step={field.path === "financial_analysis.number_of_months" ? "1" : "any"}
                        value={values[field.path]}
                        disabled={updating}
                        onChange={(event) => setValues((current) => ({ ...current, [field.path]: event.target.value }))}
                        className={`w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-slate-100 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS_RING}`}
                      />
                      {sources.length ? (
                        <ul className="mt-2 space-y-2">
                          {sources.map((source, index) => (
                            <li key={`${source.document}-${source.page}-${index}`} className="rounded border border-white/10 bg-black/20 px-2.5 py-2 text-xs text-slate-200">
                              <p className="font-medium text-sky-200">{source.document} · page {source.page}</p>
                              <blockquote className="mt-1">{source.excerpt}</blockquote>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1 text-xs text-amber-200">No matching source text; blank unless you enter a value from the PDF.</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {invalidFields.length > 0 && (
              <p role="alert" className="mt-3 text-sm text-rose-300">
                Enter a finite number or leave the field blank: {invalidFields.map((field) => field.label).join(", ")}.
              </p>
            )}
            {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
            <button
              type="button"
              onClick={applyEdits}
              disabled={updating || invalidFields.length > 0}
              className={`mt-4 rounded-lg bg-sky-700 px-4 py-2 text-sm font-medium text-white transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING}`}
            >
              {updating ? "Rebuilding evidence…" : "Apply edits and refresh calculations"}
            </button>
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => downloadReport(job)}
              disabled={updating}
              className={`rounded-lg bg-amber-700 px-3.5 py-1.5 text-sm font-medium text-white transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING}`}
            >
              Download evidence-backed report (.md)
            </button>
            <button
              type="button"
              onClick={onNewJob}
              className={`rounded-lg border border-white/10 px-3.5 py-1.5 text-sm text-slate-200 transition hover:bg-white/5 ${FOCUS_RING}`}
            >
              Process another PDF
            </button>
          </div>
          <p className="mt-3 text-xs text-slate-200">
            No threshold policy is configured, so no pass/fail comparison is made. This is not a credit decision.
          </p>
        </div>
      </section>
      {packet && <ReviewPanel key={packet.fingerprint} jobId={job.job_id} packet={packet} initialReview={job.review} />}
    </div>
  );
}
