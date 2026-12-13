/*
 * Typed client for the API's /api/* contract. The handler is
 * frontend/index.mjs, hosted by the Express server in
 * frontend/server/server.mjs; this file mirrors its responses and changes
 * nothing about them.
 *
 * Hard rule (do not relax this while adding features): every request goes to
 * a same-origin, relative `/api/...` path with `credentials: 'same-origin'`,
 * and nothing here ever touches a Supabase token, `@supabase/supabase-js`,
 * or `localStorage`. Auth is entirely HttpOnly/Secure/SameSite=Strict cookies
 * the API sets and reads -- this file (and everything built on it) never
 * sees, stores, or forwards a token. That's the whole point of the existing
 * design (see the header comment in frontend/index.mjs); a client-side
 * Supabase SDK would silently reintroduce the XSS-exposed-token risk that
 * design was built to avoid.
 *
 * In dev, `/api/*` reaches the local API via next.config.ts's rewrite proxy
 * (still same-origin from the browser's point of view). In production, nginx
 * serves the static export and proxies `/api/*` to the API container
 * (nginx.conf; Caddy terminates TLS in front of it in deploy/oracle). Either
 * way this file does not need to know where `/api` actually is.
 *
 * Public demo build only (`npm run build:demo`, NEXT_PUBLIC_DEMO_MODE=1; see
 * docs/DEMO.md): API-shaped calls are answered in memory by
 * lib/demo/adapter.ts. PDF bytes are parsed locally before a draft is stored;
 * no file upload, API request, or precomputed result is used. A normal build
 * (`npm run build`) never takes those branches.
 */

// --- error shapes (lib/api-errors.ts) ---------------------------------------

import { ApiError, NetworkError, SessionExpiredError } from "./api-errors";
import { DEMO_MODE } from "./demo/mode";
import * as demo from "./demo/adapter";

export { ApiError, NetworkError, SessionExpiredError };

// --- shared response shapes (mirrors frontend/index.mjs) ----------------------

export interface Organization {
  id: string;
  name: string | null;
}

export interface Me {
  email: string | null;
  organization: Organization;
}

export interface UploadManifestFile {
  filename: string;
  size: number;
}

export interface UploadTicketResponse {
  ticket: string;
  uploads: { filename: string; url: string }[];
}

export interface CreateJobResponse {
  job_id: string;
}

export type JobStatus = "uploaded" | "extracting" | "drafting" | "done" | "error";

export interface JobGuarantor {
  name: string | null;
  net_worth: number | null;
  liquidity: number | null;
}

export interface JobResult {
  borrower: string | null;
  loan_amount: number | null;
  dscr: number | null;
  dscr_before_distributions: number | null;
  dscr_meets_minimum: boolean | null;
  ltv_pct: number | null;
  narrative_summary: string | null;
  guarantors: JobGuarantor[];
}

/** loan_jobs.error_code (supabase/schema.sql) -- currently the only value n8n
 * writes is the daily-cost-cap one; anything else (or null) is an
 * unclassified pipeline failure that only error_message describes. Widen
 * this union, don't switch back to matching error_message, if more codes
 * are ever added. */
export type JobErrorCode = "daily_limit_reached" | (string & {});
export const DAILY_LIMIT_ERROR_CODE: JobErrorCode = "daily_limit_reached";

// --- human review (mirrors review/index.mjs; see docs/RESPONSIBLE_USE.md) ------

export type Provenance = "extracted" | "parsed" | "edited" | "computed" | "configured" | "missing";
export type FlagSeverity = "blocker" | "warning" | "info";
export type ReviewOutcome = "draft_accepted" | "changes_requested" | "draft_rejected";

export interface SourceReference {
  document: string;
  page: number;
  excerpt: string;
}

export interface DocumentMemo {
  loan_type: "sba_7a_real_estate";
  extraction_meta: {
    source_documents: string[];
    extraction_date: string;
    overall_confidence: "low";
    fields_needing_review: string[];
  };
  loan_summary: {
    borrower_legal_name: string | null;
    loan_amount_requested: number | null;
  };
  financial_analysis: Record<string, number | null>;
  collateral: {
    purchase_price: number | null;
    appraised_value: number | null;
    ltv_pct: number | null;
    max_ltv_allowed_pct: null;
  };
  guarantors: [];
  narrative_support: {
    regarding_summary: string;
    strengths: string[];
    weaknesses: string[];
  };
}

export interface BrowserDocumentDraft {
  memo: DocumentMemo;
  sourceEvidence: Record<string, SourceReference[]>;
  originalValues: Record<string, string | number | null>;
  warnings: string[];
}

/**
 * review/evidence.mjs integrityOf(). `stated_not_recomputable` means the model
 * stated the figure but code could not recompute it from the documents.
 * Tolerant of values a newer backend may add (the UI shows them verbatim).
 */
export type EvidenceIntegrity =
  | "consistent"
  | "mismatch"
  | "not_computable"
  | "stated_not_recomputable"
  | "missing_stored_value"
  | (string & {});

export interface EvidenceItem {
  id: string;
  label: string;
  unit: "usd" | "ratio" | "percent" | "count" | "score";
  value: number | null;
  provenance: Provenance;
  formula?: string;
  integrity?: EvidenceIntegrity;
  recomputed_value?: number | null;
  threshold_status?: string;
  edited?: boolean;
  original_value?: string | number | null;
  source_references?: SourceReference[];
  needs_review: boolean;
  review_reasons: string[];
}

export interface ReviewFlag {
  id: string;
  severity: FlagSeverity;
  category: string;
  message: string;
  requires_acknowledgement: boolean;
}

export interface ReviewPacket {
  packet_version: number;
  status: "draft_pending_human_review";
  /** Always null: this system never makes a credit decision. */
  automated_credit_decision: null;
  notice: string;
  source_documents: string[];
  evidence: EvidenceItem[];
  threshold_observations: { metric: string; observation: string }[];
  uncertainty: { level: "low" | "medium" | "high"; score: number; reasons: string[]; note: string };
  flags: ReviewFlag[];
  review_requirements: {
    required_acknowledgements: string[];
    blockers: string[];
    can_accept_draft: boolean;
    allowed_outcomes: ReviewOutcome[];
  };
  fingerprint: string;
}

export interface ReviewState {
  outcome: ReviewOutcome;
  notes: string | null;
  acknowledged_flags: string[];
  reviewed_at: string | null;
  reviewed_by_you: boolean | null;
  /** The draft changed after this review was recorded. */
  stale: boolean;
}

export interface ReviewSubmission {
  outcome: ReviewOutcome;
  acknowledged_flags: string[];
  notes: string;
  attestation: boolean;
  packet_fingerprint: string;
}

export interface JobStatusResponse {
  review_packet: ReviewPacket | null;
  review: ReviewState | null;
  review_error: string | null;
  job_id: string;
  status: JobStatus;
  error_message: string | null;
  error_code: JobErrorCode | null;
  output_sheet_url: string | null;
  output_doc_url: string | null;
  /** Relative path (e.g. "/api/jobs/<id>/pdf"), not a fetch target -- point an <a href> at it. */
  output_doc_pdf_url: string | null;
  processed_at: string;
  result: JobResult | null;
  /** Present only for browser-processed public-demo documents; never sent to the API. */
  document_draft?: BrowserDocumentDraft;
}

// --- the request primitive ---------------------------------------------------

interface RequestOptions extends RequestInit {
  /**
   * Whether a 401 from this route means "the session cookie is missing or
   * expired" (SessionExpiredError) -- true for every route this app calls
   * EXCEPT /api/login. /api/login's own 401 means "wrong email or password"
   * (frontend/index.mjs's handleLogin returns it directly, never through withAuth,
   * for a plain login failure) -- a real, distinct case, not a session that
   * ever existed to expire. Conflating the two was a real bug caught live
   * while verifying the auth flow (2026-09-22): every wrong-password attempt
   * silently showed "Your session has expired" instead of the server's own
   * "Incorrect email or password." -- so treat this per-call, never assume.
   */
  sessionAware?: boolean;
}

async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const { sessionAware = true, ...fetchInit } = init ?? {};
  let res: Response;
  try {
    res = await fetch(path, {
      ...fetchInit,
      // Non-negotiable (see file header): never widen this to 'include' for a
      // cross-origin case instead of fixing the origin/routing, and never add
      // an Authorization header here -- there is no token in this process to put in one.
      credentials: "same-origin",
      headers: {
        ...(fetchInit.body ? { "content-type": "application/json" } : {}),
        ...fetchInit.headers,
      },
    });
  } catch {
    throw new NetworkError();
  }

  if (sessionAware && res.status === 401) throw new SessionExpiredError();

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // A route that doesn't return JSON on this status (e.g. the PDF route,
    // never called through this helper) -- fall through with data left null.
  }

  if (!res.ok) {
    const body = (data ?? {}) as { error?: string; error_code?: string };
    throw new ApiError(
      body.error || `Request failed (HTTP ${res.status}).`,
      res.status,
      body.error_code ?? null,
    );
  }

  return data as T;
}

const postJson = <T>(path: string, body: unknown, options?: Pick<RequestOptions, "sessionAware">) =>
  request<T>(path, { method: "POST", body: JSON.stringify(body), ...options });

// --- auth ---------------------------------------------------------------------

export function login(email: string, password: string): Promise<Me> {
  if (DEMO_MODE) return demo.login();
  // sessionAware: false -- see RequestOptions.sessionAware above. A wrong
  // password must surface as an ordinary ApiError with the server's own
  // message, not SessionExpiredError.
  return postJson<Me>("/api/login", { email, password }, { sessionAware: false });
}

export function logout(): Promise<{ ok: true }> {
  if (DEMO_MODE) return demo.logout();
  return postJson<{ ok: true }>("/api/logout", {});
}

/** Throws SessionExpiredError when there is no valid session -- callers decide what that means for their screen. */
export function me(): Promise<Me> {
  if (DEMO_MODE) return demo.me();
  return request<Me>("/api/me", { method: "GET" });
}

// --- uploads / jobs -------------------------------------------------------

export function createUploadTickets(files: UploadManifestFile[]): Promise<UploadTicketResponse> {
  if (DEMO_MODE) return demo.createUploadTickets();
  return postJson<UploadTicketResponse>("/api/uploads", { files });
}

/** The public demo does not accept a server upload ticket or replay a preset job. */
export async function createJob(ticket: string): Promise<CreateJobResponse> {
  if (DEMO_MODE) {
    throw new ApiError("The public demo creates jobs only from actual synthetic PDFs processed in this browser.", 403);
  }
  return postJson<CreateJobResponse>("/api/jobs", { ticket });
}

/** Stores a text-extracted synthetic-document draft in the public demo's memory only. */
export function createDocumentJob(job: JobStatusResponse): Promise<CreateJobResponse> {
  if (!DEMO_MODE) throw new Error("Browser document drafts are available only in the public synthetic-data demo.");
  return demo.createDocumentJob(job);
}

/** Replaces an unsubmitted public-demo draft without uploading it or calling the API. */
export function updateDocumentJob(jobId: string, job: JobStatusResponse): Promise<void> {
  if (!DEMO_MODE) throw new Error("Browser document drafts are available only in the public synthetic-data demo.");
  return demo.updateDocumentJob(jobId, job);
}

/** `signal` lets the poller abandon an in-flight request when the screen unmounts. */
export function getJob(jobId: string, options?: { signal?: AbortSignal }): Promise<JobStatusResponse> {
  if (DEMO_MODE) return demo.getJob(jobId, options);
  return request<JobStatusResponse>(`/api/jobs/${encodeURIComponent(jobId)}`, { method: "GET", signal: options?.signal });
}

/** Records a human review of the DRAFT (never a credit decision). The server re-validates everything. */
export function submitReview(jobId: string, submission: ReviewSubmission): Promise<{ review: ReviewState }> {
  if (DEMO_MODE) return demo.submitReview(jobId, submission);
  return postJson<{ review: ReviewState }>(`/api/jobs/${encodeURIComponent(jobId)}/review`, submission);
}
