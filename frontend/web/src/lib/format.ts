/*
 * Display formatting, ported verbatim (behavior, not styling) from
 * ../../public/app.js. These are for ON-SCREEN display only -- CSV/XLSX
 * export uses the raw numbers instead (see export.ts), matching the
 * original's own split.
 */
import type { JobGuarantor } from "./api";

export function fmtMoney(n: number | null | undefined): string {
  if (typeof n !== "number") return "—";
  return "$" + Math.round(n).toLocaleString("en-US");
}

export function fmtRatio(n: number | null | undefined): string {
  return typeof n === "number" ? n.toFixed(2) : "—";
}

export function fmtPercent(n: number | null | undefined): string {
  return typeof n === "number" ? n.toFixed(2) + "%" : "—";
}

export function guarantorSummaryText(guarantors: JobGuarantor[] | null | undefined): string {
  if (!Array.isArray(guarantors) || guarantors.length === 0) return "No guarantors on file.";
  return guarantors
    .map(
      (g, i) =>
        `${i + 1}. ${g.name || "Unknown"} — Net worth ${fmtMoney(g.net_worth)}, Liquidity ${fmtMoney(g.liquidity)}`,
    )
    .join("\n");
}
