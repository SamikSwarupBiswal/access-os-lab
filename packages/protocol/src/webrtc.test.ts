import { describe, expect, it } from "vitest";
import { applySignal } from "./webrtc.js";

class FakePeer {
  remoteDescription: RTCSessionDescriptionInit | null = null;
  readonly calls: string[] = [];

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.remoteDescription) {
      throw new Error("The remote description was null");
    }
    this.calls.push(`ice:${candidate.candidate}`);
  }

  async setRemoteDescription(
    description: RTCSessionDescriptionInit
  ): Promise<void> {
    this.calls.push(`remote:${description.type}`);
    this.remoteDescription = description;
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    this.calls.push("create-answer");
    return { type: "answer", sdp: "generated-answer" };
  }

  async setLocalDescription(
    description: RTCSessionDescriptionInit
  ): Promise<void> {
    this.calls.push(`local:${description.type}`);
  }
}

const candidate = {
  kind: "ice" as const,
  candidate: {
    candidate: "candidate-1",
    sdpMid: "0",
    sdpMLineIndex: 0,
    usernameFragment: null
  }
};

describe("WebRTC signal ordering", () => {
  it("queues an ICE candidate that arrives before an offer", async () => {
    const peer = new FakePeer();

    await Promise.all([
      applySignal(peer as unknown as RTCPeerConnection, candidate),
      applySignal(peer as unknown as RTCPeerConnection, {
        kind: "offer",
        sdp: "remote-offer"
      })
    ]);

    expect(peer.calls).toEqual([
      "remote:offer",
      "ice:candidate-1",
      "create-answer",
      "local:answer"
    ]);
  });

  it("queues an ICE candidate that arrives before an answer", async () => {
    const peer = new FakePeer();

    await applySignal(peer as unknown as RTCPeerConnection, candidate);
    await applySignal(peer as unknown as RTCPeerConnection, {
      kind: "answer",
      sdp: "remote-answer"
    });

    expect(peer.calls).toEqual(["remote:answer", "ice:candidate-1"]);
  });

  it("applies later ICE candidates immediately", async () => {
    const peer = new FakePeer();
    peer.remoteDescription = { type: "answer", sdp: "ready" };

    await applySignal(peer as unknown as RTCPeerConnection, candidate);

    expect(peer.calls).toEqual(["ice:candidate-1"]);
  });
});
