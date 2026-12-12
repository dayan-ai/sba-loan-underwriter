/*
 * Job-status polling policy (audit SBA-M5, client part), kept free of React
 * and timers so it can be unit-tested. useLoanJobFlow.ts owns the loop and
 * asks nextPollStep() what to do after every attempt.
 *
 *   - A normal poll waits POLL_INTERVAL_MS before the next one.
 *   - A transient failure (no network, timeout, 429, 5xx) is retried with
 *     exponential backoff capped at maxBackoffMs, instead of ending the
 *     screen on the first blip.
 *   - After maxConsecutiveFailures transient failures in a row, or once the
 *     job has been watched for maxDurationMs, polling stops and the UI shows
 *     a "stalled" state where the user can keep waiting or start over.
 */
import { ApiError, SessionExpiredError } from "./api";

export interface PollPolicy {
  intervalMs: number;
  maxBackoffMs: number;
  maxDurationMs: number;
  maxConsecutiveFailures: number;
}

export const DEFAULT_POLL_POLICY: Readonly<PollPolicy> = Object.freeze({
  intervalMs: 3_000,
  maxBackoffMs: 30_000,
  maxDurationMs: 15 * 60_000,
  maxConsecutiveFailures: 6,
});

export type StallReason = "time_limit" | "unreachable";

export type PollStep = { kind: "wait"; delayMs: number } | { kind: "stalled"; reason: StallReason };

export interface PollProgress {
  /** Transient failures since the last successful poll (0 after a success). */
  consecutiveFailures: number;
  /** Time since polling started for this job (or since the user chose to keep waiting). */
  elapsedMs: number;
}

/** Delay before the next attempt: the normal interval, doubled per consecutive failure, capped. */
export function backoffDelay(consecutiveFailures: number, policy: PollPolicy = DEFAULT_POLL_POLICY): number {
  if (consecutiveFailures <= 0) return policy.intervalMs;
  return Math.min(policy.intervalMs * 2 ** consecutiveFailures, policy.maxBackoffMs);
}

export function nextPollStep(progress: PollProgress, policy: PollPolicy = DEFAULT_POLL_POLICY): PollStep {
  if (progress.consecutiveFailures >= policy.maxConsecutiveFailures) return { kind: "stalled", reason: "unreachable" };
  if (progress.elapsedMs >= policy.maxDurationMs) return { kind: "stalled", reason: "time_limit" };
  return { kind: "wait", delayMs: backoffDelay(progress.consecutiveFailures, policy) };
}

const TRANSIENT_STATUSES = new Set([0, 408, 425, 429]);

/**
 * Worth retrying: the request never reached the server (NetworkError has
 * status 0), timed out, was rate limited, or hit a 5xx. A 401 is not
 * transient (the session is gone), nor is any other 4xx such as a 404 for a
 * job that does not exist.
 */
export function isTransientPollError(err: unknown): boolean {
  if (err instanceof SessionExpiredError) return false;
  if (!(err instanceof ApiError)) return false;
  return TRANSIENT_STATUSES.has(err.status) || err.status >= 500;
}
