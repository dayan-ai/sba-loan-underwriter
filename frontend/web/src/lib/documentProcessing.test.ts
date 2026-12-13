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
});
