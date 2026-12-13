/*
 * Pure helpers for the human-review panel (ReviewPanel.tsx), separated so
 * they can be unit-tested without rendering React.
 */
import type { EvidenceIntegrity, ReviewOutcome } from "./api";

export type IntegrityTone = "danger" | "ok" | "caution" | "neutral";

export interface IntegrityDisplay {
  text: string;
  tone: IntegrityTone;
}

const KNOWN_INTEGRITY: Record<string, IntegrityDisplay> = {
  mismatch: { text: "recomputation mismatch", tone: "danger" },
  consistent: { text: "recomputed ✓", tone: "ok" },
  // Audit SBA-H2: a figure the model stated that code could not recompute
  // (e.g. annual debt service without monthly payments). It must be visible.
  stated_not_recomputable: { text: "stated by the model — not recomputable from the documents", tone: "caution" },
  not_computable: { text: "not computable from the documents", tone: "neutral" },
  missing_stored_value: { text: "no stored value to check", tone: "neutral" },
};

/**
 * How the evidence ledger shows an item's integrity check. Unknown non-empty
 * values (a newer backend) are shown verbatim rather than hidden; only an
 * absent or blank value renders nothing.
 */
export function integrityDisplay(integrity: EvidenceIntegrity | null | undefined): IntegrityDisplay | null {
  if (typeof integrity !== "string" || integrity.trim() === "") return null;
  return KNOWN_INTEGRITY[integrity] ?? { text: integrity, tone: "neutral" };
}

export interface ReviewFormState {
  outcome: ReviewOutcome;
  notes: string;
  attestation: boolean;
  acknowledgedFlags: Iterable<string>;
}

/**
 * A stable key for everything a reviewer can change. Acknowledgements are
 * sorted so ticking boxes in a different order is still the same form.
 */
export function reviewFormKey(state: ReviewFormState): string {
  return JSON.stringify([state.outcome, state.notes, state.attestation, [...state.acknowledgedFlags].sort()]);
}

/**
 * Audit SBA-L7: reviews are append-only, so re-submitting an unchanged form
 * would only add a duplicate row. True when the form is identical to the one
 * last recorded successfully in this session.
 */
export function isUnchangedSinceSave(current: ReviewFormState, lastSavedKey: string | null): boolean {
  return lastSavedKey !== null && reviewFormKey(current) === lastSavedKey;
}
