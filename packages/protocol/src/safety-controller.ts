import type { PauseReason, SafetySnapshot } from "./messages.js";

export type SafetyEffect =
  | { type: "stateChanged"; snapshot: SafetySnapshot }
  | { type: "releaseInput" };

export class GrantSafetyController {
  readonly quietPeriodMs: number;
  private grantId: string | null = null;
  private participantId: string | null = null;
  private stopped = false;
  private reasons = new Set<PauseReason>();
  private lastLocalInputAt: number | null = null;
  private suppressLocalInputUntil = 0;

  constructor(quietPeriodMs = 3000) {
    this.quietPeriodMs = quietPeriodMs;
  }

  start(grantId: string, participantId: string): SafetyEffect[] {
    const replacing = this.grantId !== null;
    this.grantId = grantId;
    this.participantId = participantId;
    this.stopped = false;
    this.reasons.clear();
    this.lastLocalInputAt = null;
    this.suppressLocalInputUntil = 0;
    return [
      ...(replacing ? [{ type: "releaseInput" } as const] : []),
      { type: "stateChanged", snapshot: this.snapshot() }
    ];
  }

  onLocalInput(now: number): SafetyEffect[] {
    if (!this.grantId || this.stopped) return [];
    if (now <= this.suppressLocalInputUntil) return [];
    const wasPaused = this.reasons.size > 0;
    this.lastLocalInputAt = now;
    this.reasons.add("localOverride");
    return [
      ...(!wasPaused ? [{ type: "releaseInput" } as const] : []),
      { type: "stateChanged", snapshot: this.snapshot() } as const
    ];
  }

  pauseManual(): SafetyEffect[] {
    if (!this.grantId || this.stopped || this.reasons.has("manual")) return [];
    const wasPaused = this.reasons.size > 0;
    this.reasons.add("manual");
    return [
      ...(!wasPaused ? [{ type: "releaseInput" } as const] : []),
      { type: "stateChanged", snapshot: this.snapshot() } as const
    ];
  }

  resumeManual(now: number): SafetyEffect[] {
    if (!this.reasons.delete("manual")) return [];
    this.clearQuietLocalOverride(now);
    return [{ type: "stateChanged", snapshot: this.snapshot() }];
  }

  resumeExplicitly(): SafetyEffect[] {
    if (!this.grantId || this.stopped || this.reasons.size === 0) return [];
    this.reasons.clear();
    this.lastLocalInputAt = null;
    return [{ type: "stateChanged", snapshot: this.snapshot() }];
  }

  beginTrustedWindowAction(now: number, durationMs = 750): SafetyEffect[] {
    if (!this.grantId || this.stopped) return [];
    this.suppressLocalInputUntil = Math.max(
      this.suppressLocalInputUntil,
      now + durationMs
    );
    if (!this.reasons.delete("localOverride")) return [];
    this.lastLocalInputAt = null;
    return [{ type: "stateChanged", snapshot: this.snapshot() }];
  }

  tick(now: number): SafetyEffect[] {
    if (!this.clearQuietLocalOverride(now)) return [];
    return [{ type: "stateChanged", snapshot: this.snapshot() }];
  }

  stop(): SafetyEffect[] {
    if (!this.grantId || this.stopped) return [];
    this.stopped = true;
    this.reasons.clear();
    return [
      { type: "releaseInput" },
      { type: "stateChanged", snapshot: this.snapshot() }
    ];
  }

  reset(): void {
    this.grantId = null;
    this.participantId = null;
    this.stopped = false;
    this.reasons.clear();
    this.lastLocalInputAt = null;
    this.suppressLocalInputUntil = 0;
  }

  canInject(): boolean {
    return Boolean(this.grantId) && !this.stopped && this.reasons.size === 0;
  }

  snapshot(): SafetySnapshot {
    return {
      grantId: this.grantId,
      participantId: this.participantId,
      status: !this.grantId
        ? "idle"
        : this.stopped
          ? "stopped"
          : this.reasons.size > 0
            ? "paused"
            : "active",
      pauseReasons: [...this.reasons],
      lastLocalInputAt: this.lastLocalInputAt
    };
  }

  private clearQuietLocalOverride(now: number): boolean {
    if (
      this.reasons.has("localOverride") &&
      this.lastLocalInputAt !== null &&
      now - this.lastLocalInputAt >= this.quietPeriodMs
    ) {
      this.reasons.delete("localOverride");
      return true;
    }
    return false;
  }
}
