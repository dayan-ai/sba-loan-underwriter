/*
 * Shown on every page of the public demo build (app/layout.tsx), above
 * everything else, so no visitor can mistake the demo for the real service.
 */
export const DEMO_BANNER_TEXT =
  "PUBLIC DEMO — Synthetic documents only. PDF text is processed in this browser without AI, file upload, or backend. Never use confidential borrower records. The acknowledgment cannot detect sensitive content.";

export function DemoBanner() {
  return (
    <p
      role="note"
      className="sticky top-0 z-20 border-b border-fuchsia-300/30 bg-fuchsia-950/90 px-4 py-2 text-center text-xs font-medium text-fuchsia-100 backdrop-blur-md"
    >
      {DEMO_BANNER_TEXT}
    </p>
  );
}
