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

async function caseFiles(caseName: string, names: string[]): Promise<File[]> {
  return Promise.all(names.map(async (name) => {
    const bytes = await readFile(new URL(`../../../../synthetic/out/${caseName}/${name}`, import.meta.url));
    return new File([bytes], name, { type: "application/pdf" });
  }));
}

async function groundTruth(caseName: string) {
  const text = await readFile(new URL(`../../../../synthetic/out/${caseName}/ground-truth.json`, import.meta.url), "utf8");
  return JSON.parse(text);
}

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

describe("two distinct synthetic cases against ground truth (independent recomputation)", () => {
  it("cypress-ridge: every parsed field and derived metric matches ground truth", async () => {
    const truth = await groundTruth("cypress-ridge");
    const draft = await extractDocuments(await syntheticFiles(), () => undefined);
    const job = await buildDocumentJob(draft, "verify-cypress", "2026-12-01T10:00:00Z");
    const f = draft.memo.financial_analysis as Record<string, number>;
    // Recomputed here from the parsed components, not by the shared evidence engine.
    const ebitda = f.net_income + f.depreciation + f.interest_expense + f.amortization + f.other_income_expenses;
    const annualDebtService = f.monthly_debt_payment_total * 12;
    const ltv = (draft.memo.loan_summary.loan_amount_requested! / Math.min(
      draft.memo.collateral.purchase_price!, draft.memo.collateral.appraised_value!)) * 100;

    expect(draft.memo.loan_summary.borrower_legal_name).toBe(truth.loan_summary.borrower_legal_name);
    expect(ebitda).toBe(truth.financial_analysis.ebitda_before_distributions);
    expect(annualDebtService).toBe(truth.financial_analysis.annual_debt_service);
    expect(round4(ebitda / annualDebtService)).toBe(truth.financial_analysis.dscr_before_distributions);
    expect(round4((ebitda - f.distributions) / annualDebtService)).toBe(truth.financial_analysis.dscr);
    expect(round4(ltv)).toBe(truth.collateral.ltv_pct);
    expect(job.result).toMatchObject({
      dscr: truth.financial_analysis.dscr,
      dscr_before_distributions: truth.financial_analysis.dscr_before_distributions,
      ltv_pct: truth.collateral.ltv_pct,
    });
  });

  it("trailhead-projection: labelled facts match; projected figures stay blank instead of being treated as history", async () => {
    const truth = await groundTruth("trailhead-projection");
    const draft = await extractDocuments(await caseFiles("trailhead-projection", [
      "loan-request-summary.pdf",
      "3-year-income-projection.pdf",
      "no-activity-letter.pdf",
    ]), () => undefined);
    const job = await buildDocumentJob(draft, "verify-trailhead", "2026-12-01T10:00:00Z");
    const { loan_amount_requested: loan } = draft.memo.loan_summary;
    const { purchase_price: price, appraised_value: appraised } = draft.memo.collateral;

    expect(draft.memo.loan_summary.borrower_legal_name).toBe(truth.loan_summary.borrower_legal_name);
    expect([loan, price, appraised]).toEqual([
      truth.loan_summary.loan_amount_requested,
      truth.collateral.purchase_price,
      truth.collateral.appraised_value,
    ]);
    expect(round4((loan! / Math.min(price!, appraised!)) * 100)).toBe(truth.collateral.ltv_pct);
    expect(job.result).toMatchObject({ ltv_pct: truth.collateral.ltv_pct, dscr: null });
    expect(draft.memo.financial_analysis.net_income).toBeNull();
    expect(job.review_packet?.review_requirements.required_acknowledgements)
      .toContain("field:financial_analysis.net_income");
  });
});

function linesPdf(name: string, texts: string[]): File {
  return textPdf(name, texts.map((text, index) => ({ text, x: 50, y: 740 - index * 20 })));
}

describe("label, unit and amount regressions", () => {
  it("accepts labelled borrower names and ignores applicant headings", async () => {
    const draft = await extractDocuments([
      linesPdf("headings.pdf", [
        "APPLICANT SUMMARY",
        "Applicant legal name",
        "Applicant Information",
        "Applicant representations",
        "Applicant certification and signature",
        "Applicant Address: 123 Example Street",
        "Applicant legal name: Alpha Dental, PLLC",
      ]),
      linesPdf("table.pdf", ["Applicant Alpha Dental PLLC", "Borrower legal name: Alpha Dental, PLLC"]),
    ], () => undefined);

    expect(draft.memo.loan_summary.borrower_legal_name).toBe("Alpha Dental, PLLC");
    expect(draft.sourceEvidence["loan_summary.borrower_legal_name"].map((source) => source.document))
      .toEqual(["headings.pdf", "table.pdf", "table.pdf"]);
    expect(draft.warnings.some((warning) => /Borrower legal name: conflicting/.test(warning))).toBe(false);
  });

  it("leaves genuinely conflicting borrower names blank with every source cited", async () => {
    const draft = await extractDocuments([
      linesPdf("conflict.pdf", ["Applicant: Alpha Dental, PLLC", "Applicant legal name: Beta Outfitters, LLC"]),
    ], () => undefined);

    expect(draft.memo.loan_summary.borrower_legal_name).toBeNull();
    expect(draft.sourceEvidence["loan_summary.borrower_legal_name"]).toHaveLength(2);
    expect(draft.warnings).toContain(
      "Borrower legal name: conflicting values in the latest available source text; left blank for human review.",
    );
  });

  it("scales supported currency suffixes instead of truncating them", async () => {
    const draft = await extractDocuments([
      linesPdf("suffixes.pdf", [
        "Amount requested $1.5k",
        "Total revenue $2.84 million",
        "Contract purchase price $1.6MM",
        "Appraised value 1,675 thousand",
        "Total monthly debt service $4.2K",
      ]),
    ], () => undefined);

    expect(draft.memo.loan_summary.loan_amount_requested).toBe(1_500);
    expect(draft.memo.financial_analysis.total_revenue).toBe(2_840_000);
    expect(draft.memo.collateral).toMatchObject({ purchase_price: 1_600_000, appraised_value: 1_675_000 });
    expect(draft.memo.financial_analysis.monthly_debt_payment_total).toBe(4_200);
  });

  it("refuses ambiguous units, percentages, foreign currency and scaled statements", async () => {
    const draft = await extractDocuments([
      linesPdf("ambiguous.pdf", [
        "Amount requested $1.2M",
        "Net income 18%",
        "Appraised value EUR 800,000",
        "Contract purchase price 12e3",
        "Total monthly debt service 1,23,456",
      ]),
      linesPdf("thousands.pdf", ["Income statement (in thousands)", "Total revenue 2,840"]),
    ], () => undefined);

    expect(draft.memo.loan_summary.loan_amount_requested).toBeNull();
    expect(draft.memo.financial_analysis).toMatchObject({
      net_income: null,
      total_revenue: null,
      monthly_debt_payment_total: null,
    });
    expect(draft.memo.collateral).toMatchObject({ appraised_value: null, purchase_price: null });
    const joined = draft.warnings.join("\n");
    expect(joined).toMatch(/loan_amount_requested: .*ambiguous unit "M"/);
    expect(joined).toMatch(/net_income: .*percentage/);
    expect(joined).toMatch(/appraised_value: .*currency/);
    expect(joined).toMatch(/purchase_price: .*unrecognized number format/);
    expect(joined).toMatch(/monthly_debt_payment_total: .*unrecognized number format/);
    expect(joined).toMatch(/total_revenue: .*stated in thousands/);
  });

  it("keeps bare financial amounts that look like years and still ignores year and date context", async () => {
    const draft = await extractDocuments([
      linesPdf("amounts.pdf", [
        "Total monthly debt service 2050",
        "Depreciation 1999",
        "Total revenue $2,840,000 for FY2025",
        "Appraised value $1,675,000 (11/2025)",
        "Interest expense (15,000)",
        "Net income 2025 525,000",
      ]),
    ], () => undefined);

    expect(draft.memo.financial_analysis).toMatchObject({
      monthly_debt_payment_total: 2_050,
      depreciation: 1_999,
      total_revenue: 2_840_000,
      interest_expense: -15_000,
      net_income: 525_000,
    });
    expect(draft.memo.collateral.appraised_value).toBe(1_675_000);
    expect(draft.warnings.join("\n")).toMatch(/monthly_debt_payment_total: "2050" was read as a dollar amount, not a year/);
  });

  it("leaves labels without a readable amount blank instead of inferring a value", async () => {
    const draft = await extractDocuments([
      linesPdf("missing.pdf", [
        "Applicant: Gamma Supply, Inc.",
        "Amount requested N/A",
        "Total revenue",
        "Net income --",
        "Total monthly debt service 3,000",
      ]),
    ], () => undefined);

    expect(draft.memo.loan_summary).toEqual({ borrower_legal_name: "Gamma Supply, Inc.", loan_amount_requested: null });
    expect(draft.memo.financial_analysis).toMatchObject({ total_revenue: null, net_income: null, monthly_debt_payment_total: 3_000 });
    const job = await buildDocumentJob(draft, "local-missing", "2026-12-01T10:00:00Z");
    expect(job.review_packet?.evidence.find((item) => item.id === "financial_analysis.total_revenue"))
      .toMatchObject({ value: null, provenance: "missing" });
    expect(job.review_packet?.review_requirements.required_acknowledgements)
      .toContain("field:financial_analysis.total_revenue");
  });
});
