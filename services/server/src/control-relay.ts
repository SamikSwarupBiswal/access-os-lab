import {
  controlEventSchema,
  type ControlEvent
} from "@access-os/protocol";
import type { AccessClaims } from "./auth.js";

export interface ControlRelay {
  sessionId: string;
  channel: "control" | "pointer";
  event: ControlEvent;
}

export function parseControlRelay(
  access: AccessClaims,
  raw: unknown
): ControlRelay | null {
  if (access.role !== "student" || !access.sessionId || !access.participantId) {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (value.channel !== "control" && value.channel !== "pointer") return null;
  const parsed = controlEventSchema.safeParse(value.event);
  if (!parsed.success) return null;
  const event = parsed.data;
  if (event.participantId !== access.participantId) return null;
  if ((value.channel === "pointer") !== (event.type === "pointer")) return null;
  return {
    sessionId: access.sessionId,
    channel: value.channel,
    event
  };
}
