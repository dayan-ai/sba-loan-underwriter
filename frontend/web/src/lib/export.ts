/*
 * CSV / XLSX export, ported verbatim (behavior, not styling) from
 * ../../public/app.js. Client-side, from the same JSON already on the page --
 * no re-fetch, no backend export route. Mirrors buildSheetRow()'s column set
 * in n8n/lib/drafting-core.js so a downloaded row matches the master sheet.
 *
 * Deliberately RAW numbers, not the display-formatted strings from format.ts
 * (Loan Amount/DSCR/DSCR before/LTV %) -- a spreadsheet should get a real
 * number to compute with, not the string "$1,160,000". Only Guarantor
 * Summary reuses the same formatted text a human reads on screen, same as
 * the original.
 */
import type { JobStatusResponse } from "./api";
import { guarantorSummaryText } from "./format";
import { buildXlsx } from "./xlsx";

type ExportRow = Record<string, string | number>;

function exportRow(job: JobStatusResponse): ExportRow {
  const r = job.result;
  return {
    "Job ID": job.job_id || "",
    "Processed At": job.processed_at || "",
    Borrower: r?.borrower || "",
    "Loan Amount": typeof r?.loan_amount === "number" ? r.loan_amount : "",
    DSCR: typeof r?.dscr === "number" ? r.dscr : "",
    "DSCR (Before Distributions)": typeof r?.dscr_before_distributions === "number" ? r.dscr_before_distributions : "",
    "LTV %": typeof r?.ltv_pct === "number" ? r.ltv_pct : "",
    "Guarantor Summary": guarantorSummaryText(r?.guarantors),
    "Narrative Summary": r?.narrative_summary || "",
  };
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function csvEscape(value: unknown): string {
  const s = String(value);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function exportJobAsCsv(job: JobStatusResponse): void {
  const row = exportRow(job);
  const headers = Object.keys(row);
  const csv = headers.map(csvEscape).join(",") + "\r\n" + headers.map((h) => csvEscape(row[h])).join(",") + "\r\n";
  downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), (row["Job ID"] || "loan") + ".csv");
}

export function exportJobAsXlsx(job: JobStatusResponse): void {
  const row = exportRow(job);
  downloadBlob(buildXlsx(Object.keys(row), [Object.values(row)]), (row["Job ID"] || "loan") + ".xlsx");
}
