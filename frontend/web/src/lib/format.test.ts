import { describe, expect, it } from "vitest";
import { fmtEvidenceValue, fmtMoney, fmtPercent, fmtRatio, guarantorSummaryText } from "./format";

describe("fmtMoney", () => {
  it("renders a dash for anything that is not a finite number", () => {
    for (const v of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(fmtMoney(v)).toBe("—");
    }
  });

  it("puts the sign before the currency symbol and rounds to whole dollars", () => {
    expect(fmtMoney(-1250.4)).toBe("-$1,250");
    expect(fmtMoney(-1250.6)).toBe("-$1,251");
    expect(fmtMoney(1250.5)).toBe("$1,251");
  });

  it("does not show negative zero", () => {
    expect(fmtMoney(-0.4)).toBe("$0");
    expect(fmtMoney(-0)).toBe("$0");
  });

  it("groups large values", () => {
    expect(fmtMoney(1_234_567_890_123)).toBe("$1,234,567,890,123");
  });
});

describe("fmtRatio / fmtPercent", () => {
  it("formats with fixed decimals, including negatives", () => {
    expect(fmtRatio(1.005)).toBe("1.00"); // binary floating point: 1.005 is just below 1.005
    expect(fmtRatio(-0.456)).toBe("-0.46");
    expect(fmtRatio(1.23456, 4)).toBe("1.2346");
    expect(fmtPercent(78.456)).toBe("78.46%");
  });

  it("renders a dash for missing or non-finite values", () => {
    expect(fmtRatio(null)).toBe("—");
    expect(fmtRatio(Number.POSITIVE_INFINITY)).toBe("—");
    expect(fmtPercent(undefined)).toBe("—");
    expect(fmtPercent(Number.NaN)).toBe("—");
  });
});

describe("fmtEvidenceValue", () => {
  it("formats by unit", () => {
    expect(fmtEvidenceValue(-200000, "usd")).toBe("-$200,000");
    expect(fmtEvidenceValue(2.3, "ratio")).toBe("2.3000");
    expect(fmtEvidenceValue(78.5, "percent")).toBe("78.50%");
    expect(fmtEvidenceValue(3, "count")).toBe("3");
    expect(fmtEvidenceValue(null, "usd")).toBe("—");
  });
});

describe("guarantorSummaryText", () => {
  it("handles missing and empty lists", () => {
    expect(guarantorSummaryText(null)).toBe("No guarantors on file.");
    expect(guarantorSummaryText(undefined)).toBe("No guarantors on file.");
    expect(guarantorSummaryText([])).toBe("No guarantors on file.");
  });

  it("numbers guarantors and fills in unknown names and figures", () => {
    expect(
      guarantorSummaryText([
        { name: "Dana Ortiz", net_worth: 2_500_000, liquidity: -1200 },
        { name: null, net_worth: null, liquidity: 50_000 },
      ]),
    ).toBe("1. Dana Ortiz — Net worth $2,500,000, Liquidity -$1,200\n2. Unknown — Net worth —, Liquidity $50,000");
  });
});
