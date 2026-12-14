/*
 * In-memory stand-in for the /api/* contract, used ONLY by the public demo
 * build (lib/demo/mode.ts; docs/DEMO.md). lib/api.ts routes every call here
 * when DEMO_MODE is on, so the real components run unchanged.
 *
 * The public build accepts PDFs and performs extraction/calculation locally
 * before keeping only the parsed draft in memory.
 *
 * What it does NOT do, by design:
 *   - make any request (no fetch, no XHR, no other origin);
 *   - upload or retain PDF bytes;
 *   - call an AI model or substitute a predefined synthetic case;
 *   - store anything: sign-in, jobs and recorded reviews live in this
 *     module's memory and vanish on reload or "Restart demo".
 */
import { ApiError, NetworkError, SessionExpiredError } from "../api-errors";
import type {
  CreateJobResponse,
  JobStatusResponse,
  Me,
  ReviewPacket,
  ReviewState,
  ReviewSubmission,
  UploadTicketResponse,
} from "../api";

export const DEMO_ME: Readonly<Me> = Object.freeze({
  email: "Demo visitor (no account)",
  organization: Object.freeze({ id: "public-demo", name: "Public demo · synthetic data" }),
});

interface LocalDocumentJob {
  kind: "document";
  response: JobStatusResponse;
  reviewFingerprint: string | null;
}

interface DemoState {
  signedOut: boolean;
  seq: number;
  jobs: ReadonlyMap<string, LocalDocumentJob>;
  reviews: ReadonlyMap<string, ReviewState>;
}

const INITIAL_STATE: DemoState = { signedOut: false, seq: 0, jobs: new Map(), reviews: new Map() };
let state: DemoState = INITIAL_STATE;

const withEntry = <V>(map: ReadonlyMap<string, V>, key: string, value: V): ReadonlyMap<string, V> =>
  new Map(map).set(key, value);

// --- auth (no credentials: the demo has no accounts) --------------------------

export async function login(): Promise<Me> {
  state = { ...state, signedOut: false };
  return DEMO_ME;
}

/** "Restart demo": forget every job and recorded review. */
export async function logout(): Promise<{ ok: true }> {
  state = { ...INITIAL_STATE, signedOut: true };
  return { ok: true };
}

export async function me(): Promise<Me> {
  if (state.signedOut) throw new SessionExpiredError();
  return DEMO_ME;
}

// --- jobs ----------------------------------------------------------------------

export async function createUploadTickets(): Promise<UploadTicketResponse> {
  throw new ApiError("Public-demo PDFs are processed locally in the browser; uploaded files are not accepted.", 403);
}

/** Keep actual uploaded PDF contents out of the adapter; it stores only the parsed draft in memory. */
export async function createDocumentJob(response: JobStatusResponse): Promise<CreateJobResponse> {
  if (state.signedOut) throw new SessionExpiredError();
  if (!response.document_draft || !response.review_packet || response.status !== "done") {
    throw new ApiError("A completed browser-processed draft is required.", 400);
  }
  const seq = state.seq + 1;
  const jobId = `demo-doc-${seq}`;
  const localResponse = structuredClone({ ...response, job_id: jobId, review: null });
  state = {
    ...state,
    seq,
    jobs: withEntry(state.jobs, jobId, { kind: "document", response: localResponse, reviewFingerprint: null }),
  };
  return { job_id: jobId };
}

export async function updateDocumentJob(jobId: string, response: JobStatusResponse): Promise<void> {
  const current = state.jobs.get(jobId);
  if (current?.kind !== "document" || !response.document_draft || !response.review_packet) {
    throw new ApiError("The browser-processed draft is no longer available.", 404);
  }
  state = {
    ...state,
    jobs: withEntry(state.jobs, jobId, {
      kind: "document",
      response: structuredClone({ ...response, job_id: jobId }),
      reviewFingerprint: current.reviewFingerprint,
    }),
  };
}

export async function getJob(jobId: string, options?: { signal?: AbortSignal }): Promise<JobStatusResponse> {
  // Mirrors fetch: an aborted request rejects (useLoanJobFlow then ignores it).
  if (options?.signal?.aborted) throw new NetworkError();
  const job = state.jobs.get(jobId);
  if (!job) throw new ApiError("Job not found.", 404);
  const response = structuredClone(job.response);
  const review = structuredClone(state.reviews.get(jobId) ?? null);
  if (review && response.review_packet) {
    review.stale = job.reviewFingerprint !== response.review_packet.fingerprint;
  }
  return { ...response, review };
}

// --- review (simulated: kept in memory only) -----------------------------------

const MIN_NOTES_FOR_CHANGES = 10;
const MAX_REVIEW_NOTES = 4000;
const OUTCOMES = new Set(["draft_accepted", "changes_requested", "draft_rejected"]);

/**
 * The rules of review/index.mjs validateReviewSubmission(), mirrored for the
 * simulated recording (the real server re-validates everything; a parity
 * test keeps the two in step). Returns the error messages, empty when valid.
 */
export function validateDemoReview(packet: ReviewPacket, s: ReviewSubmission): string[] {
  const errors: string[] = [];
  if (!OUTCOMES.has(s.outcome)) errors.push("outcome must be one of: draft_accepted, changes_requested, draft_rejected.");
  const known = new Set(packet.flags.map((f) => f.id));
  const unknown = s.acknowledged_flags.filter((a) => !known.has(a));
  if (unknown.length) errors.push("Unknown flag id(s): " + unknown.slice(0, 5).join(", ") + ". Reload the draft.");
  const notes = s.notes.trim();
  if (notes.length > MAX_REVIEW_NOTES) errors.push(`notes must be at most ${MAX_REVIEW_NOTES} characters.`);
  if (s.packet_fingerprint !== packet.fingerprint) errors.push("The draft changed since you opened it. Reload it and review again.");
  if (s.outcome === "draft_accepted") {
    if (!packet.review_requirements.can_accept_draft) {
      errors.push("This draft has blocking issues and cannot be accepted; request changes or reject it.");
    }
    const acks = new Set(s.acknowledged_flags);
    const missing = packet.review_requirements.required_acknowledgements.filter((id) => !acks.has(id));
    if (missing.length) errors.push(`${missing.length} flag(s) still need your acknowledgement before the draft can be accepted.`);
    if (s.attestation !== true) {
      errors.push("Confirm the attestation: you checked the flagged items against the source documents and understand this draft is not a credit decision.");
    }
  } else if (OUTCOMES.has(s.outcome) && notes.length < MIN_NOTES_FOR_CHANGES) {
    errors.push("Explain what needs to change (at least " + MIN_NOTES_FOR_CHANGES + " characters).");
  }
  return errors;
}

export async function submitReview(jobId: string, submission: ReviewSubmission): Promise<{ review: ReviewState }> {
  const job = state.jobs.get(jobId);
  const packet = job?.response.review_packet;
  if (!job || !packet) throw new ApiError("Job not found.", 404);
  const errors = validateDemoReview(packet, submission);
  if (errors.length) throw new ApiError(errors[0], 400);

  const review: ReviewState = {
    outcome: submission.outcome,
    notes: submission.notes.trim() || null,
    acknowledged_flags: submission.acknowledged_flags.filter((id, i, all) => all.indexOf(id) === i).sort(),
    reviewed_at: new Date().toISOString(),
    reviewed_by_you: true,
    stale: false,
  };
  state = {
    ...state,
    reviews: withEntry(state.reviews, jobId, review),
    jobs: withEntry(state.jobs, jobId, { ...job, reviewFingerprint: packet.fingerprint }),
  };
  return { review: structuredClone(review) };
}
