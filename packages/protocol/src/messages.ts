import { z } from "zod";

export const entityIdSchema = z.string().regex(
  /^(?:[0-9a-f]{24}|[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i,
  "Invalid entity ID"
);

export const controlEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("pointer"),
    grantId: entityIdSchema,
    participantId: entityIdSchema,
    sequence: z.number().int().nonnegative(),
    sentAt: z.number().int().positive(),
    dx: z.number().finite().min(-4096).max(4096),
    dy: z.number().finite().min(-4096).max(4096)
  }),
  z.object({
    type: z.literal("mouseButton"),
    grantId: entityIdSchema,
    participantId: entityIdSchema,
    sequence: z.number().int().nonnegative(),
    sentAt: z.number().int().positive(),
    button: z.enum(["left", "right", "middle"]),
    action: z.enum(["down", "up"])
  }),
  z.object({
    type: z.literal("wheel"),
    grantId: entityIdSchema,
    participantId: entityIdSchema,
    sequence: z.number().int().nonnegative(),
    sentAt: z.number().int().positive(),
    deltaX: z.number().finite().min(-4096).max(4096),
    deltaY: z.number().finite().min(-4096).max(4096)
  }),
  z.object({
    type: z.literal("key"),
    grantId: entityIdSchema,
    participantId: entityIdSchema,
    sequence: z.number().int().nonnegative(),
    sentAt: z.number().int().positive(),
    code: z.string().min(1).max(48),
    key: z.string().max(16),
    action: z.enum(["down", "up"]),
    repeat: z.boolean()
  }),
  z.object({
    type: z.literal("releaseAll"),
    grantId: entityIdSchema,
    participantId: entityIdSchema,
    sequence: z.number().int().nonnegative(),
    sentAt: z.number().int().positive()
  }),
  z.object({
    type: z.literal("heartbeat"),
    grantId: entityIdSchema,
    participantId: entityIdSchema,
    sequence: z.number().int().nonnegative(),
    sentAt: z.number().int().positive()
  })
]);

export type ControlEvent = z.infer<typeof controlEventSchema>;

export const signalPayloadSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("offer"), sdp: z.string().min(1) }),
  z.object({ kind: z.literal("answer"), sdp: z.string().min(1) }),
  z.object({
    kind: z.literal("ice"),
    candidate: z.object({
      candidate: z.string(),
      sdpMid: z.string().nullable(),
      sdpMLineIndex: z.number().int().nullable(),
      usernameFragment: z.string().nullable().optional()
    })
  })
]);

export type SignalPayload = z.infer<typeof signalPayloadSchema>;

export type PauseReason = "manual" | "localOverride";
export type GrantStatus = "idle" | "active" | "paused" | "stopped";

export interface SafetySnapshot {
  grantId: string | null;
  participantId: string | null;
  status: GrantStatus;
  pauseReasons: PauseReason[];
  lastLocalInputAt: number | null;
}
