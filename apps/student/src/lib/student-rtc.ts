import {
  applySignal,
  candidateToSignal,
  defaultRtcConfiguration,
  type ControlEvent,
  type SignalPayload
} from "@access-os/protocol";

interface StudentRtcOptions {
  grantId: string;
  participantId: string;
  sendSignal: (payload: SignalPayload) => Promise<void>;
  sendRelay: (
    channel: "control" | "pointer",
    event: ControlEvent
  ) => void;
  onConnectionState: (state: RTCPeerConnectionState) => void;
}

type WithoutEnvelope<T> = T extends ControlEvent
  ? Omit<T, "grantId" | "participantId" | "sequence" | "sentAt">
  : never;
type OutboundControlEvent = WithoutEnvelope<ControlEvent>;

export class StudentRtc {
  private readonly peer = new RTCPeerConnection(defaultRtcConfiguration);
  private reliable: RTCDataChannel | null = null;
  private pointer: RTCDataChannel | null = null;
  private sequence = 0;
  private heartbeat: number | null = null;
  private queuedDx = 0;
  private queuedDy = 0;
  private frame: number | null = null;

  constructor(private readonly options: StudentRtcOptions) {
    this.peer.onicecandidate = (event) => {
      if (event.candidate) void options.sendSignal(candidateToSignal(event.candidate));
    };
    this.peer.onconnectionstatechange = () => {
      options.onConnectionState(this.peer.connectionState);
      if (this.peer.connectionState === "connected") this.startHeartbeat();
    };
    this.peer.ondatachannel = (event) => {
      if (event.channel.label === "control") this.reliable = event.channel;
      if (event.channel.label === "pointer") this.pointer = event.channel;
    };
    this.startHeartbeat();
  }

  get grantId(): string {
    return this.options.grantId;
  }

  async receiveSignal(signal: SignalPayload): Promise<void> {
    const answer = await applySignal(this.peer, signal);
    if (answer?.type === "answer" && answer.sdp) {
      await this.options.sendSignal({ kind: "answer", sdp: answer.sdp });
    }
  }

  sendReliable(event: OutboundControlEvent): void {
    const payload = {
      ...event,
      grantId: this.options.grantId,
      participantId: this.options.participantId,
      sequence: this.sequence++,
      sentAt: Date.now()
    } as ControlEvent;
    if (this.reliable?.readyState === "open") {
      this.reliable.send(JSON.stringify(payload));
    } else {
      this.options.sendRelay("control", payload);
    }
  }

  queuePointer(dx: number, dy: number): void {
    this.queuedDx += dx;
    this.queuedDy += dy;
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      const payload: ControlEvent = {
        type: "pointer",
        grantId: this.options.grantId,
        participantId: this.options.participantId,
        sequence: this.sequence++,
        sentAt: Date.now(),
        dx: Math.max(-4096, Math.min(4096, this.queuedDx)),
        dy: Math.max(-4096, Math.min(4096, this.queuedDy))
      };
      this.queuedDx = 0;
      this.queuedDy = 0;
      if (this.pointer?.readyState === "open") {
        this.pointer.send(JSON.stringify(payload));
      } else {
        this.options.sendRelay("pointer", payload);
      }
    });
  }

  releaseAll(): void {
    this.sendReliable({ type: "releaseAll" });
  }

  close(): void {
    this.releaseAll();
    if (this.heartbeat !== null) window.clearInterval(this.heartbeat);
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.reliable?.close();
    this.pointer?.close();
    this.peer.close();
  }

  private startHeartbeat(): void {
    if (this.heartbeat !== null) return;
    this.heartbeat = window.setInterval(
      () => this.sendReliable({ type: "heartbeat" }),
      1000
    );
  }
}
