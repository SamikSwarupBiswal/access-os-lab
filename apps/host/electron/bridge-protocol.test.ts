import { describe, expect, it } from "vitest";
import { parseBridgeMessage } from "./bridge-protocol.js";

describe("input bridge protocol", () => {
  it("accepts the local-input event emitted while closing the window", () => {
    expect(
      parseBridgeMessage(
        '{"type":"localInput","device":"mouse","at":178548625}'
      )
    ).toEqual({
      type: "localInput",
      device: "mouse",
      at: 178548625
    });
  });

  it("rejects malformed bridge output without treating it as an event", () => {
    expect(() => parseBridgeMessage('{"type":"localInput","device":"touch"}')).toThrow(
      "Bridge message does not match the protocol"
    );
  });
});
