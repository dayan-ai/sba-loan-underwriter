import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDocumentJob, extractDocuments } from "./documentProcessing";

const fixtureNames = [
  "loan-request-summary.pdf",
  "business-financials-2023-2025.pdf",
  "2025-form-1120s-cypress-ridge.pdf",
];

async function syntheticFiles(): Promise<File[]> {
  return Promise.all(fixtureNames.map(async (name) => {
    const bytes = await readFile(new URL(`../../../../synthetic/out/cypress-ridge/${name}`, import.meta.url));
    return new File([bytes], name, { type: "application/pdf" });
  }));
}

function textPdf(name: string, lines: { text: string; x: number; y: number }[]): File {
  const escapePdfString = (value: string) => value.replace(/[\\()]/g, "\\$&");
  const stream = [
    "BT",
    "/F1 12 Tf",
    ...lines.map(({ text, x, y }) => `1 0 0 1 ${x} ${y} Tm (${escapePdfString(text)}) Tj`),
    "ET",
  ].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${new TextEncoder().encode(stream).length} >>\nstream\n${stream}\nendstream`,
  ];
  let contents = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(new TextEncoder().encode(contents).length);
    contents += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = new TextEncoder().encode(contents).length;
  contents += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  contents += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  contents += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new File([new TextEncoder().encode(contents)], name, { type: "application/pdf" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("browser-side PDF processing", () => {
  it("extracts labelled values with page evidence and recomputes from the existing financial engine", async () => {
    const fetchSpy = vi.fn();
    const xhrSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("XMLHttpRequest", xhrSpy);

    const draft = await extractDocuments(await syntheticFiles(), () => undefined);
    expect(draft.memo.loan_summary.borrower_legal_name).toBe("Cypress Ridge Dental, PLLC");
    expect(draft.memo.loan_summary.loan_amount_requested).toBe(1_160_000);
    expect(draft.memo.financial_analysis).toMatchObject({
      total_revenue: 2_840_000,
      net_income: 525_000,
      depreciation: 96_000,
      interest_expense: 34_000,
      amortization: 0,
      other_income_expenses: -15_000,
      distributions: 180_000,
      monthly_debt_payment_total: 40_000,
      number_of_months: null,
    });
    expect(draft.memo.collateral).toMatchObject({ purchase_price: 1_600_000, appraised_value: 1_675_000 });
    expect(draft.sourceEvidence["collateral.appraised_value"][0]).toMatchObject({
      document: "loan-request-summary.pdf",
      page: 1,
    });
    expect(draft.sourceEvidence["collateral.appraised_value"][0].excerpt).toContain("11/2025");

    const job = await buildDocumentJob(draft, "local-test", "2026-12-01T10:00:00Z");
    expect(job.result).toMatchObject({
      dscr: 0.9583,
      dscr_before_distributions: 1.3333,
      ltv_pct: 72.5,
      dscr_meets_minimum: null,
    });
    expect(job.review_packet?.automated_credit_decision).toBeNull();
    expect(job.review_packet?.review_requirements.required_acknowledgements.length).toBeGreaterThan(0);
    expect(job.review_packet?.evidence.find((item) => item.id === "financial_analysis.net_income")).toMatchObject({
      value: 525_000,
      provenance: "parsed",
    });
    expect(job.review_packet?.evidence.find((item) => item.id === "financial_analysis.net_income")?.source_references)
      .toEqual(expect.arrayContaining([
        { document: "business-financials-2023-2025.pdf", page: 1, excerpt: "Net income 398,000 477,000 525,000" },
      ]));
    expect(job.review_packet?.evidence.find((item) => item.id === "financial_analysis.ebitda_before_distributions"))
      .toMatchObject({ provenance: "computed", edited: false, value: 640_000 });
    expect(job.review_packet?.evidence.find((item) => item.id === "financial_analysis.dscr"))
      .toMatchObject({ provenance: "computed", edited: false, value: 0.9583 });
    expect(job.review_packet?.evidence.find((item) => item.id === "collateral.appraised_value")?.value).toBe(1_675_000);
    expect(job.review_packet?.threshold_observations.every((item) => !/above|below|equal to/i.test(item.observation))).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
  });

  it("rejects a renamed non-PDF and does not fall back to a canned case", async () => {
    const counterfeit = new File(["not a PDF"], "loan-request-summary.pdf", { type: "application/pdf" });
    await expect(extractDocuments([counterfeit], () => undefined)).rejects.toThrow(/valid PDF file/);
  });

  it("disambiguates duplicate PDF filenames in source references", async () => {
    const [file] = await syntheticFiles();
    const draft = await extractDocuments([file, file], () => undefined);
    expect(draft.memo.extraction_meta.source_documents).toEqual([
      "loan-request-summary.pdf (1)",
      "loan-request-summary.pdf (2)",
    ]);
    expect(draft.sourceEvidence["loan_summary.borrower_legal_name"].map((source) => source.document)).toEqual([
      "loan-request-summary.pdf (1)",
      "loan-request-summary.pdf (2)",
    ]);
  });

  it("maps newest-first year columns, excludes trailing years, and rejects date ranges as month counts", async () => {
    const file = textPdf("newest-first.pdf", [
      { text: "Applicant legal name: Synthetic Borrower LLC", x: 50, y: 700 },
      { text: "Applicant Address: 123 Example Street", x: 50, y: 680 },
      { text: "FY2025", x: 250, y: 650 },
      { text: "FY2024", x: 350, y: 650 },
      { text: "FY2023", x: 450, y: 650 },
      { text: "Total revenue", x: 50, y: 620 },
      { text: "2,840,000", x: 250, y: 620 },
      { text: "2,655,000", x: 350, y: 620 },
      { text: "2,410,000", x: 450, y: 620 },
      { text: "Total revenue $2,840,000 for 2025", x: 50, y: 600 },
      { text: "Net income", x: 50, y: 580 },
      { text: "525,000", x: 250, y: 580 },
      { text: "477,000", x: 350, y: 580 },
      { text: "398,000", x: 450, y: 580 },
      { text: "Total monthly debt service 10,000", x: 50, y: 560 },
      { text: "Period covered 01/01/2025 - 12/31/2025", x: 50, y: 540 },
    ]);

    const draft = await extractDocuments([file], () => undefined);
    expect(draft.memo.loan_summary.borrower_legal_name).toBe("Synthetic Borrower LLC");
    expect(draft.memo.financial_analysis).toMatchObject({
      total_revenue: 2_840_000,
      net_income: 525_000,
      monthly_debt_payment_total: 10_000,
      number_of_months: null,
    });
    expect(draft.sourceEvidence["financial_analysis.total_revenue"]).toHaveLength(2);
    expect(draft.warnings).toContain(
      "financial_analysis.number_of_months: period text was not a simple month count; left blank for human review.",
    );
  });
});
