import { describe, expect, it } from "vitest";
import { InputValidator } from "./input-validator";

const grantId = "00000000-0000-4000-8000-000000000001";
const participantId = "00000000-0000-4000-8000-000000000002";

function pointer(sequence: number, overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    type: "pointer",
    grantId,
    participantId,
    sequence,
    sentAt: 10_000,
    dx: 2,
    dy: -2,
    ...overrides
  });
}

describe("InputValidator", () => {
  it("accepts a valid controller event", () => {
    const validator = new InputValidator();
    expect(validator.validate("pointer", pointer(1), grantId, participantId, 10_100)?.type)
      .toBe("pointer");
  });

  it("rejects stale, replayed, and forged events", () => {
    const validator = new InputValidator();
    expect(validator.validate("pointer", pointer(1), grantId, participantId, 20_000)).toBeNull();
    expect(validator.validate("pointer", pointer(2, { grantId: crypto.randomUUID() }), grantId, participantId, 10_100)).toBeNull();
    expect(validator.validate("pointer", pointer(3), grantId, participantId, 10_100)).not.toBeNull();
    expect(validator.validate("pointer", pointer(3), grantId, participantId, 10_101)).toBeNull();
  });
});
