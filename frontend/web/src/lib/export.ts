/*
 * CSV / XLSX export, built client-side from the job JSON already on the page
 * (no re-fetch, no backend export route). The column set mirrors
 * buildSheetRow() in n8n/lib/drafting-core.js, so a downloaded row matches
 * the master sheet.
 *
 * Numeric columns are written as RAW numbers, not the display strings from
 * format.ts, so a spreadsheet can compute with them. Only "Guarantor Summary"
 * reuses the formatted on-screen text.
 *
 * Formula injection (audit SBA-M2): borrower names and the narrative come from
 * untrusted borrower documents via the model. A text cell that a spreadsheet
 * would read as a formula (=, +, -, @, tab, CR first) is prefixed with an
 * apostrophe, the OWASP "CSV injection" mitigation. Numbers are never
 * touched, so a negative figure stays a number.
 */
import type { JobStatusResponse } from "./api";
import { guarantorSummaryText } from "./format";
import { buildXlsx } from "./xlsx";

export type ExportCell = string | number;
export type ExportRow = Record<string, ExportCell>;

const FORMULA_TRIGGERS = new Set(["=", "+", "-", "@", "\t", "\r"]);
// Zero-width space/non-joiner/joiner, word joiner, BOM: invisible, so they
// must not be able to hide a trigger character from this check.
const LEADING_ZERO_WIDTH = /^[​-‍⁠﻿]+/;

/**
 * True when a spreadsheet could interpret the text as a formula. NFKC folds
 * look-alikes such as the full-width "＝" (U+FF1D) or small "﹢" (U+FE62) to
 * their ASCII forms first.
 */
export function looksLikeFormula(value: string): boolean {
  const first = value.normalize("NFKC").replace(LEADING_ZERO_WIDTH, "").charAt(0);
  return FORMULA_TRIGGERS.has(first);
}

/** Prefixes a formula-like string with "'" so it is stored and shown as text. */
export function neutralizeFormula(value: string): string {
  return looksLikeFormula(value) ? "'" + value : value;
}

/** Strings are neutralised; numbers pass through unchanged (still numbers). */
export function safeCell(value: ExportCell): ExportCell {
  return typeof value === "string" ? neutralizeFormula(value) : value;
}

export function exportRow(job: JobStatusResponse): ExportRow {
  const r = job.result;
  const num = (n: number | null | undefined): ExportCell => (typeof n === "number" && Number.isFinite(n) ? n : "");
  return {
    "Job ID": job.job_id || "",
    "Processed At": job.processed_at || "",
    Borrower: r?.borrower || "",
    "Loan Amount": num(r?.loan_amount),
    DSCR: num(r?.dscr),
    "DSCR (Before Distributions)": num(r?.dscr_before_distributions),
    "LTV %": num(r?.ltv_pct),
    "Guarantor Summary": guarantorSummaryText(r?.guarantors),
    "Narrative Summary": r?.narrative_summary || "",
  };
}

function csvField(value: ExportCell): string {
  const s = String(safeCell(value));
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** Header line plus one data line, CRLF-terminated (RFC 4180). */
export function buildCsv(row: ExportRow): string {
  const headers = Object.keys(row);
  return headers.map(csvField).join(",") + "\r\n" + headers.map((h) => csvField(row[h])).join(",") + "\r\n";
}

/** Header row plus one data row, every cell passed through safeCell(). */
export function buildXlsxForRow(row: ExportRow): Blob {
  const headers = Object.keys(row).map((h) => neutralizeFormula(h));
  return buildXlsx(headers, [Object.values(row).map(safeCell)]);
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

export function exportJobAsCsv(job: JobStatusResponse): void {
  const csv = buildCsv(exportRow(job));
  downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), (job.job_id || "loan") + ".csv");
}

export function exportJobAsXlsx(job: JobStatusResponse): void {
  downloadBlob(buildXlsxForRow(exportRow(job)), (job.job_id || "loan") + ".xlsx");
}
