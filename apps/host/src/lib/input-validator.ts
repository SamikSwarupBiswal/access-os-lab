import { controlEventSchema, type ControlEvent } from "@access-os/protocol";

export class InputValidator {
  private readonly lastSequence = new Map<string, number>();
  private readonly rateWindows = new Map<string, number[]>();

  validate(
    channel: "control" | "pointer",
    raw: string,
    grantId: string,
    participantId: string,
    now = Date.now()
  ): ControlEvent | null {
    if (raw.length > 2048) return null;
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw);
    } catch {
      return null;
    }
    const parsed = controlEventSchema.safeParse(decoded);
    if (!parsed.success) return null;
    const event = parsed.data;
    if (event.grantId !== grantId || event.participantId !== participantId) return null;
    if (Math.abs(now - event.sentAt) > 5000) return null;
    const last = this.lastSequence.get(channel) ?? -1;
    if (event.sequence <= last) return null;
    this.lastSequence.set(channel, event.sequence);

    const limit = channel === "pointer" ? 120 : 250;
    const recent = (this.rateWindows.get(channel) ?? []).filter((time) => now - time < 1000);
    if (recent.length >= limit) return null;
    recent.push(now);
    this.rateWindows.set(channel, recent);
    return event;
  }
}
