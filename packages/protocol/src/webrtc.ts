import type { SignalPayload } from "./messages.js";

export const defaultRtcConfiguration: RTCConfiguration = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  bundlePolicy: "max-bundle"
};

export function candidateToSignal(candidate: RTCIceCandidate): SignalPayload {
  const value = candidate.toJSON();
  return {
    kind: "ice",
    candidate: {
      candidate: value.candidate ?? "",
      sdpMid: value.sdpMid ?? null,
      sdpMLineIndex: value.sdpMLineIndex ?? null,
      usernameFragment: value.usernameFragment ?? null
    }
  };
}

export async function applySignal(
  peer: RTCPeerConnection,
  signal: SignalPayload
): Promise<RTCSessionDescriptionInit | null> {
  if (signal.kind === "ice") {
    await peer.addIceCandidate(signal.candidate);
    return null;
  }
  if (signal.kind === "offer") {
    await peer.setRemoteDescription({ type: "offer", sdp: signal.sdp });
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    return answer;
  }
  await peer.setRemoteDescription({ type: "answer", sdp: signal.sdp });
  return null;
}
