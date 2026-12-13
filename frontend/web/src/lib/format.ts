/*
 * Display formatting for ON-SCREEN use only. The CSV/XLSX export writes the
 * raw numbers instead (see export.ts), so a spreadsheet gets values it can
 * compute with rather than strings like "$1,160,000".
 *
 * Every helper returns "—" for anything that is not a finite number (null,
 * undefined, NaN, ±Infinity), so a missing figure never renders as "NaN".
 */
import type { EvidenceItem, JobGuarantor } from "./api";

export const MISSING = "—";

function isFiniteNumber(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/** Whole dollars, sign in front of the currency symbol: -1250.4 -> "-$1,250". */
export function fmtMoney(n: number | null | undefined): string {
  if (!isFiniteNumber(n)) return MISSING;
  const rounded = Math.round(n);
  // `rounded < 0` is false for -0, so -0.4 renders as "$0", not "-$0".
  return (rounded < 0 ? "-$" : "$") + Math.abs(rounded).toLocaleString("en-US");
}

export function fmtRatio(n: number | null | undefined, digits = 2): string {
  return isFiniteNumber(n) ? n.toFixed(digits) : MISSING;
}

export function fmtPercent(n: number | null | undefined): string {
  return isFiniteNumber(n) ? n.toFixed(2) + "%" : MISSING;
}

/** Evidence-ledger value: ratios get 4 decimals there so small recomputation differences stay visible. */
export function fmtEvidenceValue(v: number | null | undefined, unit: EvidenceItem["unit"]): string {
  if (!isFiniteNumber(v)) return MISSING;
  if (unit === "usd") return fmtMoney(v);
  if (unit === "ratio") return fmtRatio(v, 4);
  if (unit === "percent") return fmtPercent(v);
  return String(v);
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
