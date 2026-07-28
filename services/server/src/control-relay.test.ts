import { describe, expect, it } from "vitest";
import type { AccessClaims } from "./auth.js";
import { parseControlRelay } from "./control-relay.js";

const sessionId = "00000000-0000-4000-8000-000000000001";
const participantId = "00000000-0000-4000-8000-000000000002";
const grantId = "00000000-0000-4000-8000-000000000003";

const student: AccessClaims = {
  sub: "00000000-0000-4000-8000-000000000004",
  role: "student",
  sessionId,
  participantId
};

function pointer(overrides: Record<string, unknown> = {}) {
  return {
    channel: "pointer",
    event: {
      type: "pointer",
      grantId,
      participantId,
      sequence: 1,
      sentAt: Date.now(),
      dx: 2,
      dy: -1,
      ...overrides
    }
  };
}

describe("parseControlRelay", () => {
  it("accepts an authenticated student's matching control event", () => {
    expect(parseControlRelay(student, pointer())).toMatchObject({
      sessionId,
      channel: "pointer",
      event: { grantId, participantId, type: "pointer" }
    });
  });

  it("rejects events forged for another participant", () => {
    expect(
      parseControlRelay(
        student,
        pointer({ participantId: "00000000-0000-4000-8000-000000000099" })
      )
    ).toBeNull();
  });

  it("rejects a pointer event sent over the reliable control channel", () => {
    expect(
      parseControlRelay(student, { ...pointer(), channel: "control" })
    ).toBeNull();
  });
});
