import { describe, expect, it } from "vitest";
import type { JobStatusResponse } from "./api";
import { buildCsv, buildXlsxForRow, exportRow, looksLikeFormula, neutralizeFormula, safeCell } from "./export";

function job(overrides: Partial<JobStatusResponse["result"] & object> = {}): JobStatusResponse {
  return {
    review_packet: null,
    review: null,
    review_error: null,
    job_id: "job-123",
    status: "done",
    error_message: null,
    error_code: null,
    output_sheet_url: null,
    output_doc_url: null,
    output_doc_pdf_url: null,
    processed_at: "2026-12-01T10:00:00Z",
    result: {
      borrower: "Cypress Ridge Dental LLC",
      loan_amount: 1_160_000,
      dscr: 1.42,
      dscr_before_distributions: 1.61,
      dscr_meets_minimum: true,
      ltv_pct: 78.5,
      narrative_summary: "Stable cash flow.",
      guarantors: [],
      ...overrides,
    },
  };
}

async function sheetXml(blob: Blob): Promise<string> {
  // Entries are stored uncompressed, so the sheet XML is readable in place.
  const text = new TextDecoder().decode(await blob.arrayBuffer());
  const start = text.indexOf("<worksheet");
  const end = text.indexOf("</worksheet>");
  expect(start).toBeGreaterThan(-1);
  return text.slice(start, end + "</worksheet>".length);
}

describe("neutralizeFormula", () => {
  it.each([
    ["=", "=HYPERLINK(\"http://x\",\"click\")"],
    ["+", "+1+1"],
    ["-", "-2+3"],
    ["@", "@SUM(A1:A2)"],
    ["tab", "\t=1+1"],
    ["CR", "\r=1+1"],
  ])("prefixes a string starting with %s", (_name, input) => {
    expect(neutralizeFormula(input)).toBe("'" + input);
  });

  it("catches full-width and small look-alikes after NFKC normalisation", () => {
    expect(neutralizeFormula("＝1+1")).toBe("'＝1+1"); // U+FF1D
    expect(neutralizeFormula("﹢1")).toBe("'﹢1"); // U+FE62
    expect(neutralizeFormula("＠cmd")).toBe("'＠cmd"); // U+FF20
  });

  it("looks through leading zero-width characters and a BOM", () => {
    expect(neutralizeFormula("​=1+1")).toBe("'​=1+1");
    expect(neutralizeFormula("‍⁠﻿-1")).toBe("'‍⁠﻿-1");
  });

  it("leaves ordinary text, empty strings and inner triggers alone", () => {
    for (const s of ["Cypress Ridge Dental LLC", "", "Net worth = $1", "1. Jane — Net worth -$5,000", " =1"]) {
      expect(neutralizeFormula(s)).toBe(s);
      expect(looksLikeFormula(s)).toBe(false);
    }
  });
});

describe("safeCell", () => {
  it("keeps numbers numeric, including negatives and zero", () => {
    for (const n of [-1250.5, -0.01, 0, 1_160_000]) {
      const out = safeCell(n);
      expect(typeof out).toBe("number");
      expect(out).toBe(n);
    }
  });

  it("neutralises strings that only look like negative numbers", () => {
    expect(safeCell("-5")).toBe("'-5");
  });
});

describe("exportRow", () => {
  it("writes raw numbers and blanks for missing figures", () => {
    const row = exportRow(job({ loan_amount: null, dscr: -0.35 }));
    expect(row["Loan Amount"]).toBe("");
    expect(row.DSCR).toBe(-0.35);
    expect(row["LTV %"]).toBe(78.5);
    expect(row["Guarantor Summary"]).toBe("No guarantors on file.");
  });

  it("copes with a job that has no result", () => {
    const row = exportRow({ ...job(), result: null });
    expect(row.Borrower).toBe("");
    expect(row.DSCR).toBe("");
  });
});

describe("buildCsv", () => {
  it("neutralises a formula-like borrower name and keeps negative numbers numeric", () => {
    const csv = buildCsv(exportRow(job({ borrower: "=cmd|' /C calc'!A0", dscr: -1.25 })));
    const [, data] = csv.split("\r\n");
    expect(data.startsWith("job-123,2026-12-01T10:00:00Z,'=cmd|' /C calc'!A0,1160000,-1.25,")).toBe(true);
  });

  it("quotes after neutralising, so a prefixed cell containing a comma stays one field", () => {
    const csv = buildCsv({ A: "=SUM(A1,A2)", B: 'say "hi"', C: "line1\rline2" });
    expect(csv.split("\r\n")[1]).toBe('"\'=SUM(A1,A2)","say ""hi""","line1\rline2"');
  });
});

describe("buildXlsxForRow", () => {
  it("stores strings as inline text (never formulas) and numbers as numeric cells", async () => {
    const xml = await sheetXml(buildXlsxForRow({ Borrower: "=1+1", Amount: -1250.5, Note: "+ok" }));
    expect(xml).not.toContain("<f>");
    expect(xml).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">\'=1+1</t></is></c>');
    expect(xml).toContain('<c r="B2"><v>-1250.5</v></c>');
    expect(xml).toContain("<t xml:space=\"preserve\">'+ok</t>");
  });

  it("escapes markup and drops characters XML 1.0 forbids", async () => {
    const xml = await sheetXml(buildXlsxForRow({ Note: "a<b>&c\u0001\u000B\uD800d 😀" }));
    expect(xml).toContain("<t xml:space=\"preserve\">a&lt;b&gt;&amp;cd 😀</t>");
  });
});
