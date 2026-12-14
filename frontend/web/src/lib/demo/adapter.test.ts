import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobStatusResponse, ReviewPacket, ReviewSubmission } from "../api";

async function loadApi(demo: boolean) {
  vi.stubEnv("NEXT_PUBLIC_DEMO_MODE", demo ? "1" : "");
  vi.resetModules();
  return import("../api");
}

let fetchSpy: ReturnType<typeof vi.fn>;
let xhrSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchSpy = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
  xhrSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("XMLHttpRequest", xhrSpy);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function packet(fingerprint: string, requiresAcknowledgement = true): ReviewPacket {
  const flag = {
    id: "field:financial_analysis.net_income",
    severity: "warning" as const,
    category: "field_review",
    message: "Verify net income against the cited source.",
    requires_acknowledgement: requiresAcknowledgement,
  };
  return {
    packet_version: 1,
    status: "draft_pending_human_review",
    automated_credit_decision: null,
    notice: "Draft for qualified human review only.",
    source_documents: ["synthetic-statements.pdf"],
    evidence: [],
    threshold_observations: [],
    uncertainty: { level: "high", score: 8, reasons: ["Fields need verification"], note: "Heuristic only." },
    flags: [flag],
    review_requirements: {
      required_acknowledgements: requiresAcknowledgement ? [flag.id] : [],
      blockers: [],
      can_accept_draft: true,
      allowed_outcomes: ["draft_accepted", "changes_requested", "draft_rejected"],
    },
    fingerprint,
  };
}

function localJob(fingerprint = "packet-1"): JobStatusResponse {
  return {
    review_packet: packet(fingerprint),
    review: null,
    review_error: null,
    job_id: "pending",
    status: "done",
    error_message: null,
    error_code: null,
    output_sheet_url: null,
    output_doc_url: null,
    output_doc_pdf_url: null,
    processed_at: "2026-12-01T10:00:00Z",
    result: null,
    document_draft: {
      memo: {
        loan_type: "sba_7a_real_estate",
        extraction_meta: { source_documents: ["synthetic-statements.pdf"], extraction_date: "2026-12-01T10:00:00Z", overall_confidence: "low", fields_needing_review: [] },
        loan_summary: { borrower_legal_name: null, loan_amount_requested: null },
        financial_analysis: {},
        collateral: { purchase_price: null, appraised_value: null, ltv_pct: null, max_ltv_allowed_pct: null },
        guarantors: [],
        narrative_support: { regarding_summary: "", strengths: [], weaknesses: [] },
      },
      sourceEvidence: {},
      originalValues: {},
      warnings: [],
    },
  };
}

function submission(job: JobStatusResponse, overrides: Partial<ReviewSubmission> = {}): ReviewSubmission {
  return {
    outcome: "changes_requested",
    acknowledged_flags: [],
    notes: "Verify debt service against the schedule.",
    attestation: false,
    packet_fingerprint: job.review_packet!.fingerprint,
    ...overrides,
  };
}

describe("public browser-local document flow", () => {
  it("stores parsed drafts and reviews only in memory without network requests or preset fallbacks", async () => {
    const api = await loadApi(true);
    expect((await api.me()).organization.name).toMatch(/demo/i);
    await expect(api.createUploadTickets([{ filename: "x.pdf", size: 1 }])).rejects.toMatchObject({ status: 403 });
    await expect(api.createJob("cypress-ridge")).rejects.toMatchObject({ status: 403 });

    const { job_id } = await api.createDocumentJob(localJob());
    let job = await api.getJob(job_id);
    expect(job).toMatchObject({ job_id, status: "done", document_draft: { memo: { loan_type: "sba_7a_real_estate" } } });
    expect(job.review_packet?.automated_credit_decision).toBeNull();

    await expect(api.submitReview(job_id, submission(job, { outcome: "draft_accepted", notes: "", attestation: true })))
      .rejects.toThrow(/acknowledgement/);
    const { review } = await api.submitReview(job_id, submission(job));
    expect(review).toMatchObject({ outcome: "changes_requested", reviewed_by_you: true, stale: false });

    await api.updateDocumentJob(job_id, localJob("packet-2"));
    job = await api.getJob(job_id);
    expect(job.review?.stale).toBe(true);

    await api.logout();
    await expect(api.me()).rejects.toBeInstanceOf(api.SessionExpiredError);
    await expect(api.createDocumentJob(localJob())).rejects.toBeInstanceOf(api.SessionExpiredError);
    await api.login("", "");
    await expect(api.getJob(job_id)).rejects.toMatchObject({ status: 404 });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
  });

  it("accepts only after every acknowledgement and the human attestation", async () => {
    const api = await loadApi(true);
    const job = localJob();
    const { job_id } = await api.createDocumentJob(job);
    await expect(api.submitReview(job_id, submission(job, {
      outcome: "draft_accepted",
      acknowledged_flags: [],
      attestation: true,
      notes: "",
    }))).rejects.toThrow(/acknowledgement/);

    await expect(api.submitReview(job_id, submission(job, {
      outcome: "draft_accepted",
      acknowledged_flags: job.review_packet!.review_requirements.required_acknowledgements,
      attestation: true,
      notes: "",
    }))).resolves.toMatchObject({ review: { outcome: "draft_accepted" } });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps a normal build on the real same-origin API client", async () => {
    const realApi = await loadApi(false);
    await realApi.me();
    expect(fetchSpy).toHaveBeenCalledWith("/api/me", expect.objectContaining({ credentials: "same-origin" }));
  });
});
