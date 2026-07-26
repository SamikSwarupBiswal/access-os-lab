import type { SignalPayload } from "./messages.js";

export const defaultRtcConfiguration: RTCConfiguration = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  bundlePolicy: "max-bundle"
};

const pendingCandidates = new WeakMap<
  RTCPeerConnection,
  RTCIceCandidateInit[]
>();
const signalQueues = new WeakMap<RTCPeerConnection, Promise<void>>();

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

async function flushPendingCandidates(peer: RTCPeerConnection): Promise<void> {
  const queued = pendingCandidates.get(peer) ?? [];
  pendingCandidates.delete(peer);
  for (const candidate of queued) {
    await peer.addIceCandidate(candidate);
  }
}

async function applySignalInOrder(
  peer: RTCPeerConnection,
  signal: SignalPayload
): Promise<RTCSessionDescriptionInit | null> {
  if (signal.kind === "ice") {
    if (!peer.remoteDescription) {
      const queued = pendingCandidates.get(peer) ?? [];
      queued.push(signal.candidate);
      pendingCandidates.set(peer, queued);
      return null;
    }
    await peer.addIceCandidate(signal.candidate);
    return null;
  }
  if (signal.kind === "offer") {
    await peer.setRemoteDescription({ type: "offer", sdp: signal.sdp });
    await flushPendingCandidates(peer);
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    return answer;
  }
  await peer.setRemoteDescription({ type: "answer", sdp: signal.sdp });
  await flushPendingCandidates(peer);
  return null;
}

export function applySignal(
  peer: RTCPeerConnection,
  signal: SignalPayload
): Promise<RTCSessionDescriptionInit | null> {
  const previous = signalQueues.get(peer) ?? Promise.resolve();
  let result: RTCSessionDescriptionInit | null = null;
  const operation = previous
    .catch(() => undefined)
    .then(async () => {
      result = await applySignalInOrder(peer, signal);
    });
  signalQueues.set(peer, operation.then(() => undefined, () => undefined));
  return operation.then(() => result);
}
