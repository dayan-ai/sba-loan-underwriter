import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ReviewOutcome, ReviewPacket, ReviewSubmission } from "../api";
import { validateDemoReview } from "./adapter";
import { DEMO_CASES } from "./cases";

/*
 * These tests reach the repository root (the generator and the real review
 * layer) at run time only, through computed paths: the web app's own
 * typecheck and its Docker build (context: frontend/web) must not depend on
 * files outside frontend/web.
 */
const repoFile = (rel: string) => fileURLToPath(new URL("../../../../../" + rel, import.meta.url));
const GENERATOR = repoFile("scripts/build-demo-data.mjs");

type ValidateReviewSubmission = (packet: ReviewPacket, submission: ReviewSubmission) => { ok: boolean; errors: string[] };
async function loadServerValidator(): Promise<ValidateReviewSubmission> {
  const reviewLayer = repoFile("review/index.mjs");
  const mod = (await import(/* @vite-ignore */ reviewLayer)) as { validateReviewSubmission: ValidateReviewSubmission };
  return mod.validateReviewSubmission;
}

describe("demo data (scripts/build-demo-data.mjs)", () => {
  it("is up to date with the review layer (--check)", () => {
    expect(() => execFileSync(process.execPath, [GENERATOR, "--check"], { stdio: "pipe" })).not.toThrow();
  });

  it("holds finished synthetic jobs with a review packet and never a credit decision", () => {
    expect(DEMO_CASES.length).toBeGreaterThanOrEqual(4);
    expect(new Set(DEMO_CASES.map((c) => c.id)).size).toBe(DEMO_CASES.length);
    for (const c of DEMO_CASES) {
      expect(c.job.status).toBe("done");
      expect(c.job.review).toBeNull();
      expect(c.job.review_packet?.automated_credit_decision).toBeNull();
      expect(c.job.output_doc_pdf_url).toBeNull();
      expect(c.demonstrates.length).toBeGreaterThan(20);
    }
    expect(DEMO_CASES[0].id).toBe("cypress-ridge");
  });

  it("covers distinct guardrail behaviours", () => {
    const packets = DEMO_CASES.map((c) => c.job.review_packet!);
    const categories = new Set(packets.flatMap((p) => p.flags.map((f) => f.category)));
    for (const cat of ["decision_language", "compliance_claim", "prohibited_basis_output", "integrity"]) {
      expect(categories).toContain(cat);
    }
    expect(packets.some((p) => !p.review_requirements.can_accept_draft)).toBe(true);
    expect(packets.some((p) => p.evidence.some((e) => e.integrity === "stated_not_recomputable"))).toBe(true);
    expect(packets.some((p) => p.evidence.some((e) => e.id === "collateral.ltv_pct" && e.provenance === "missing"))).toBe(true);
  });

  it("validates a simulated review exactly as the server's validateReviewSubmission does", async () => {
    const validateReviewSubmission = await loadServerValidator();
    for (const c of DEMO_CASES) {
      const packet = c.job.review_packet!;
      const required = packet.review_requirements.required_acknowledgements;
      const base = { acknowledged_flags: [], notes: "", attestation: false, packet_fingerprint: packet.fingerprint };
      const submissions: ReviewSubmission[] = [
        { ...base, outcome: "draft_accepted" },
        { ...base, outcome: "draft_accepted", acknowledged_flags: required, attestation: true },
        { ...base, outcome: "draft_accepted", acknowledged_flags: required.slice(1), attestation: true },
        { ...base, outcome: "draft_accepted", acknowledged_flags: required, attestation: false },
        { ...base, outcome: "changes_requested", notes: "too short" },
        { ...base, outcome: "changes_requested", notes: "Please recheck the DSCR inputs." },
        { ...base, outcome: "draft_rejected", notes: "Narrative must be redrafted." },
        { ...base, outcome: "draft_rejected", notes: "Narrative must be redrafted.", packet_fingerprint: "stale" },
        { ...base, outcome: "changes_requested", notes: "Unknown flag ticked.", acknowledged_flags: ["no-such-flag"] },
        { ...base, outcome: "approved" as ReviewOutcome, notes: "Not an allowed outcome." },
      ];
      for (const s of submissions) {
        const server = validateReviewSubmission(packet, s);
        expect(validateDemoReview(packet, s), `${c.id}: ${JSON.stringify(s)}`).toEqual(server.errors);
      }
    }
  });
});
