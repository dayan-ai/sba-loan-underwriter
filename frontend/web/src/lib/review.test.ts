import { describe, expect, it } from "vitest";
import { integrityDisplay, isUnchangedSinceSave, reviewFormKey, type ReviewFormState } from "./review";

describe("integrityDisplay", () => {
  it("shows a model-stated, non-recomputable figure as a caution (audit SBA-H2)", () => {
    expect(integrityDisplay("stated_not_recomputable")).toEqual({
      text: "stated by the model — not recomputable from the documents",
      tone: "caution",
    });
  });

  it("keeps the existing mismatch and consistent renderings", () => {
    expect(integrityDisplay("mismatch")?.tone).toBe("danger");
    expect(integrityDisplay("consistent")?.tone).toBe("ok");
  });

  it("shows unknown values verbatim instead of hiding them", () => {
    expect(integrityDisplay("some_future_state")).toEqual({ text: "some_future_state", tone: "neutral" });
  });

  it("renders nothing for absent or blank values", () => {
    expect(integrityDisplay(undefined)).toBeNull();
    expect(integrityDisplay(null)).toBeNull();
    expect(integrityDisplay("  ")).toBeNull();
  });
});

describe("isUnchangedSinceSave (audit SBA-L7)", () => {
  const saved: ReviewFormState = {
    outcome: "draft_accepted",
    notes: "Checked against the tax returns.",
    attestation: true,
    acknowledgedFlags: new Set(["flag:a", "flag:b"]),
  };
  const savedKey = reviewFormKey(saved);

  it("is false before anything has been recorded", () => {
    expect(isUnchangedSinceSave(saved, null)).toBe(false);
  });

  it("is true for the same form, regardless of acknowledgement order", () => {
    expect(isUnchangedSinceSave({ ...saved, acknowledgedFlags: ["flag:b", "flag:a"] }, savedKey)).toBe(true);
  });

  it("is false once any reviewer input changes", () => {
    expect(isUnchangedSinceSave({ ...saved, outcome: "changes_requested" }, savedKey)).toBe(false);
    expect(isUnchangedSinceSave({ ...saved, notes: saved.notes + " " }, savedKey)).toBe(false);
    expect(isUnchangedSinceSave({ ...saved, attestation: false }, savedKey)).toBe(false);
    expect(isUnchangedSinceSave({ ...saved, acknowledgedFlags: ["flag:a"] }, savedKey)).toBe(false);
  });
});
