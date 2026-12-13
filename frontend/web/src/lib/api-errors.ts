/*
 * Error types of the API client (lib/api.ts re-exports them; import from
 * there). Kept in their own module so the demo adapter (lib/demo/adapter.ts)
 * can throw the same classes without an import cycle through api.ts.
 */

/**
 * Thrown for any non-2xx response other than 401. Carries the server's own
 * `error` message and, where the backend supplies one (supabase/schema.sql's
 * loan_jobs.error_code, e.g. 'daily_limit_reached'), a stable machine-readable
 * `code` -- check `code`, never pattern-match `message`, the same lesson
 * the earlier UI's daily-limit detection learned the hard way.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/**
 * Every /api/* route responds 401 the same way for "not signed in" and "the
 * session cookie's refresh token is dead" (see withAuth in frontend/index.mjs) --
 * there is nothing more specific to distinguish, so this is the one error
 * type every caller should catch to send the user back to /login.
 */
export class SessionExpiredError extends ApiError {
  constructor() {
    super("Your session has expired. Please sign in again.", 401, null);
    this.name = "SessionExpiredError";
  }
}

/** The fetch itself failed (offline, DNS, CORS, etc.) -- never reached the server. */
export class NetworkError extends ApiError {
  constructor() {
    super("Could not reach the server. Check your connection and try again.", 0, null);
    this.name = "NetworkError";
  }
}
