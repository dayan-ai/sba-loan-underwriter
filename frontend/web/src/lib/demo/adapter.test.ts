import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobStatusResponse, ReviewSubmission } from "../api";

/*
 * The demo switch is read when lib/api.ts loads, so each test sets the env,
 * resets the module registry and imports the client fresh (which also gives
 * the adapter fresh in-memory state).
 */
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

describe("demo adapter (public demo build)", () => {
  it("runs the whole flow from memory and never makes a network request", async () => {
    const api = await loadApi(true);

    // Signed in from the start; no credentials involved.
    expect((await api.me()).organization.name).toMatch(/demo/i);
    await expect(api.createUploadTickets([{ filename: "x.pdf", size: 1 }])).rejects.toMatchObject({ status: 403 });

    const { job_id } = await api.createJob("cypress-ridge");
    const statuses: string[] = [];
    let job: JobStatusResponse;
    do {
      job = await api.getJob(job_id);
      statuses.push(job.status);
      if (job.status !== "done") expect(job.review_packet).toBeNull();
    } while (job.status !== "done" && statuses.length < 10);
    expect(statuses).toEqual(["extracting", "drafting", "done"]);
    expect(job.review_packet?.automated_credit_decision).toBeNull();
    expect(job.result?.borrower).toMatch(/Cypress Ridge/);
    expect(job.output_sheet_url ?? job.output_doc_url ?? job.output_doc_pdf_url).toBeNull();

    // Accepting without acknowledgements or attestation is refused, as on the server.
    await expect(api.submitReview(job_id, submission(job, { outcome: "draft_accepted", notes: "" }))).rejects.toBeInstanceOf(
      api.ApiError,
    );
    const { review } = await api.submitReview(job_id, submission(job));
    expect(review).toMatchObject({ outcome: "changes_requested", reviewed_by_you: true, stale: false });
    expect((await api.getJob(job_id)).review?.outcome).toBe("changes_requested");

    // "Restart demo" forgets everything; signing in again needs no password.
    await api.logout();
    await expect(api.me()).rejects.toBeInstanceOf(api.SessionExpiredError);
    await api.login("", "");
    await expect(api.getJob(job_id)).rejects.toMatchObject({ status: 404 });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
  });

  it("accepts a draft only with every acknowledgement and the attestation, and never one with blockers", async () => {
    const api = await loadApi(true);
    const { DEMO_CASES } = await import("./cases");
    for (const c of DEMO_CASES) {
      const { job_id } = await api.createJob(c.id);
      let job = await api.getJob(job_id);
      while (job.status !== "done") job = await api.getJob(job_id);
      const accept = submission(job, {
        outcome: "draft_accepted",
        acknowledged_flags: job.review_packet!.review_requirements.required_acknowledgements,
        attestation: true,
        notes: "",
      });
      if (job.review_packet!.review_requirements.can_accept_draft) {
        await expect(api.submitReview(job_id, accept)).resolves.toMatchObject({ review: { outcome: "draft_accepted" } });
      } else {
        await expect(api.submitReview(job_id, accept)).rejects.toThrow(/cannot be accepted/);
      }
      await expect(api.submitReview(job_id, submission(job, { packet_fingerprint: "stale" }))).rejects.toThrow(/changed/);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects unknown cases and leaves a normal build on the real /api client", async () => {
    const demoApi = await loadApi(true);
    await expect(demoApi.createJob("not-a-case")).rejects.toMatchObject({ status: 404 });
    expect(fetchSpy).not.toHaveBeenCalled();

    const realApi = await loadApi(false);
    await realApi.me();
    expect(fetchSpy).toHaveBeenCalledWith("/api/me", expect.objectContaining({ credentials: "same-origin" }));
  });
});
