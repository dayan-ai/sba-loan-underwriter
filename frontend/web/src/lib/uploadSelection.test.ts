import { describe, expect, it } from "vitest";
import { DEMO_BANNER_TEXT } from "../components/demo/DemoBanner";
import { canProcessUpload, uploadSelectionReducer, type UploadSelectionState } from "./uploadSelection";

function syntheticPdf(name: string): File {
  return new File(["synthetic"], name, { type: "application/pdf" });
}

describe("public-demo upload safety acknowledgment", () => {
  it("blocks extraction until the user acknowledges synthetic-only use", () => {
    const files = [syntheticPdf("test.pdf")];

    expect(canProcessUpload(files, false, true, false)).toBe(false);
    expect(canProcessUpload(files, false, true, true)).toBe(true);
    expect(canProcessUpload(files, true, true, true)).toBe(false);
    expect(canProcessUpload(files, false, false, false)).toBe(true);
  });

  it("clears the acknowledgment when files are added, removed, or reset", () => {
    const first = syntheticPdf("first.pdf");
    const second = syntheticPdf("second.pdf");
    const acknowledged: UploadSelectionState = {
      files: [first],
      syntheticOnlyAcknowledged: true,
    };

    expect(uploadSelectionReducer(acknowledged, { type: "add-files", files: [second] }))
      .toEqual({ files: [first, second], syntheticOnlyAcknowledged: false });
    expect(uploadSelectionReducer(acknowledged, { type: "remove-file", index: 0 }))
      .toEqual({ files: [], syntheticOnlyAcknowledged: false });
    expect(uploadSelectionReducer(acknowledged, { type: "reset" }))
      .toEqual({ files: [], syntheticOnlyAcknowledged: false });
    expect(uploadSelectionReducer(acknowledged, { type: "add-files", files: [] }))
      .toBe(acknowledged);
  });

  it("states that the public demo is local-only and the acknowledgment cannot detect sensitive data", () => {
    expect(DEMO_BANNER_TEXT).toMatch(/synthetic documents only/i);
    expect(DEMO_BANNER_TEXT).toMatch(/without AI, file upload, or backend/i);
    expect(DEMO_BANNER_TEXT).toMatch(/never use confidential borrower records/i);
    expect(DEMO_BANNER_TEXT).toMatch(/cannot detect sensitive content/i);
    expect(DEMO_BANNER_TEXT).not.toMatch(/AI processing is mocked/i);
  });
});
