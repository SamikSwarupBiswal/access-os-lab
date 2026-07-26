import { describe, expect, it } from "vitest";
import { makeRoomCode, ROOM_ALPHABET } from "./room-code.js";

describe("room codes", () => {
  it("uses six unambiguous uppercase characters", () => {
    for (let index = 0; index < 100; index += 1) {
      const code = makeRoomCode();
      expect(code).toHaveLength(6);
      expect([...code].every((character) => ROOM_ALPHABET.includes(character))).toBe(true);
    }
  });

  it("does not produce a fixed code", () => {
    expect(new Set(Array.from({ length: 20 }, () => makeRoomCode())).size).toBeGreaterThan(1);
  });
});
