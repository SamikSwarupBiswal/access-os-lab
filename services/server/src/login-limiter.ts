export class LoginAttemptLimiter {
  private readonly attempts = new Map<string, number[]>();

  constructor(
    private readonly maximumAttempts = 5,
    private readonly windowMs = 15 * 60_000
  ) {}

  canAttempt(key: string, now = Date.now()): boolean {
    return this.recent(key, now).length < this.maximumAttempts;
  }

  recordFailure(key: string, now = Date.now()): void {
    const recent = this.recent(key, now);
    recent.push(now);
    this.attempts.set(key, recent);
  }

  clear(key: string): void {
    this.attempts.delete(key);
  }

  retryAfterMs(key: string, now = Date.now()): number {
    const recent = this.recent(key, now);
    if (recent.length < this.maximumAttempts) return 0;
    return Math.max(0, this.windowMs - (now - recent[0]));
  }

  private recent(key: string, now: number): number[] {
    const recent = (this.attempts.get(key) ?? []).filter(
      (timestamp) => now - timestamp < this.windowMs
    );
    if (recent.length > 0) this.attempts.set(key, recent);
    else this.attempts.delete(key);
    return recent;
  }
}
