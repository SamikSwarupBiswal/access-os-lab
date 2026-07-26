import { describe, expect, it } from "vitest";
import { LoginAttemptLimiter } from "./login-limiter.js";

describe("LoginAttemptLimiter", () => {
  it("blocks after the configured number of failures", () => {
    const limiter = new LoginAttemptLimiter(3, 1_000);
    limiter.recordFailure("professor", 0);
    limiter.recordFailure("professor", 1);
    limiter.recordFailure("professor", 2);
    expect(limiter.canAttempt("professor", 3)).toBe(false);
    expect(limiter.retryAfterMs("professor", 3)).toBe(997);
  });

  it("allows attempts after the window and clears successful logins", () => {
    const limiter = new LoginAttemptLimiter(1, 1_000);
    limiter.recordFailure("professor", 0);
    expect(limiter.canAttempt("professor", 999)).toBe(false);
    expect(limiter.canAttempt("professor", 1_000)).toBe(true);
    limiter.recordFailure("professor", 1_001);
    limiter.clear("professor");
    expect(limiter.canAttempt("professor", 1_002)).toBe(true);
  });
});
