import type { JobStatusResponse } from "./api";
import { renderReviewMarkdown } from "../../../../review/report.mjs";

export const DOCUMENT_REPORT_FILENAME = "underwriting-review-report.md";

function escapeMarkdown(value: string): string {
  return value.replace(/[\\`*_{}\[\]()#+.!<>|]/g, "\\$&").replace(/\r?\n/g, " ");
}

/**
 * The evidence-backed Markdown report the browser demo downloads. Shared with
 * scripts/release-samples.mts so the published sample report is exactly what
 * the UI produces for the same draft.
 */
export function documentReportMarkdown(job: JobStatusResponse): string | null {
  if (!job.review_packet || !job.document_draft) return null;
  const warningNote = [
    "**Processing:** PDF text was parsed in this browser using explicit field labels. No AI, OCR, backend, or external document service was used.",
    "**Use restriction:** Synthetic documents only. Do not use this public deployment for confidential borrower records.",
    job.document_draft.warnings.length
      ? `**Processing warnings:**\n${job.document_draft.warnings.map((warning) => `- ${escapeMarkdown(warning)}`).join("\n")}`
      : "",
  ].filter(Boolean).join("\n\n");
  return renderReviewMarkdown(job.review_packet, {
    title: "Evidence-backed underwriting draft",
    memo: job.document_draft.memo,
    provenanceNote: warningNote,
    borrowerReferences: job.document_draft.sourceEvidence["loan_summary.borrower_legal_name"] ?? [],
  });
}
