import { describe, expect, it } from "vitest";
import { ApiError, NetworkError, SessionExpiredError } from "./api";
import { DEFAULT_POLL_POLICY, backoffDelay, isTransientPollError, nextPollStep, type PollPolicy } from "./polling";

const policy: PollPolicy = { intervalMs: 3000, maxBackoffMs: 30000, maxDurationMs: 15 * 60_000, maxConsecutiveFailures: 6 };

describe("backoffDelay", () => {
  it("uses the normal interval after a success", () => {
    expect(backoffDelay(0, policy)).toBe(3000);
  });

  it("doubles per consecutive failure and caps at maxBackoffMs", () => {
    expect([1, 2, 3, 4, 5, 10].map((n) => backoffDelay(n, policy))).toEqual([6000, 12000, 24000, 30000, 30000, 30000]);
  });
});

describe("nextPollStep", () => {
  it("keeps polling at the normal interval while the job is in progress", () => {
    expect(nextPollStep({ consecutiveFailures: 0, elapsedMs: 60_000 }, policy)).toEqual({ kind: "wait", delayMs: 3000 });
  });

  it("backs off on transient failures below the limit", () => {
    expect(nextPollStep({ consecutiveFailures: 2, elapsedMs: 10_000 }, policy)).toEqual({ kind: "wait", delayMs: 12000 });
  });

  it("stops as unreachable after too many consecutive failures", () => {
    expect(nextPollStep({ consecutiveFailures: 6, elapsedMs: 10_000 }, policy)).toEqual({ kind: "stalled", reason: "unreachable" });
  });

  it("stops at the overall time limit even when every poll succeeds", () => {
    expect(nextPollStep({ consecutiveFailures: 0, elapsedMs: 15 * 60_000 - 1 }, policy).kind).toBe("wait");
    expect(nextPollStep({ consecutiveFailures: 0, elapsedMs: 15 * 60_000 }, policy)).toEqual({ kind: "stalled", reason: "time_limit" });
  });

  it("gives up on an unreachable server well before the time limit (default policy)", () => {
    let elapsed = 0;
    let failures = 0;
    let step = nextPollStep({ consecutiveFailures: failures, elapsedMs: elapsed });
    while (step.kind === "wait") {
      elapsed += step.delayMs;
      failures += 1;
      step = nextPollStep({ consecutiveFailures: failures, elapsedMs: elapsed });
    }
    expect(step).toEqual({ kind: "stalled", reason: "unreachable" });
    expect(failures).toBe(DEFAULT_POLL_POLICY.maxConsecutiveFailures);
    expect(elapsed).toBeLessThan(2 * 60_000);
  });
});

describe("isTransientPollError", () => {
  it("retries network failures, timeouts, rate limits and server errors", () => {
    expect(isTransientPollError(new NetworkError())).toBe(true);
    for (const status of [408, 429, 500, 502, 503, 504]) {
      expect(isTransientPollError(new ApiError("x", status))).toBe(true);
    }
  });

  it("does not retry an expired session, client errors or unknown errors", () => {
    expect(isTransientPollError(new SessionExpiredError())).toBe(false);
    for (const status of [400, 403, 404]) {
      expect(isTransientPollError(new ApiError("x", status))).toBe(false);
    }
    expect(isTransientPollError(new TypeError("boom"))).toBe(false);
    expect(isTransientPollError("offline")).toBe(false);
  });
});
