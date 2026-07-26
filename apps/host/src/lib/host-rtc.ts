import {
  applySignal,
  candidateToSignal,
  defaultRtcConfiguration,
  type SignalPayload
} from "@access-os/protocol";

interface HostRtcOptions {
  sendSignal: (payload: SignalPayload) => Promise<void>;
  onMessage: (channel: "control" | "pointer", value: string) => void;
  onDisconnected: () => void;
  onState: (state: RTCPeerConnectionState) => void;
}

export class HostRtc {
  private readonly peer = new RTCPeerConnection(defaultRtcConfiguration);
  private readonly control = this.peer.createDataChannel("control", { ordered: true });
  private readonly pointer = this.peer.createDataChannel("pointer", {
    ordered: false,
    maxRetransmits: 0
  });
  private lastHeartbeatAt = Date.now();
  private watchdog: number | null = null;

  constructor(private readonly options: HostRtcOptions) {
    this.control.onmessage = (event) => {
      this.lastHeartbeatAt = Date.now();
      options.onMessage("control", String(event.data));
    };
    this.pointer.onmessage = (event) => options.onMessage("pointer", String(event.data));
    this.peer.onicecandidate = (event) => {
      if (event.candidate) void options.sendSignal(candidateToSignal(event.candidate));
    };
    this.peer.onconnectionstatechange = () => {
      options.onState(this.peer.connectionState);
      if (this.peer.connectionState === "connected") this.startWatchdog();
      if (["failed", "disconnected", "closed"].includes(this.peer.connectionState)) {
        options.onDisconnected();
      }
    };
  }

  async createOffer(): Promise<void> {
    const offer = await this.peer.createOffer();
    await this.peer.setLocalDescription(offer);
    if (offer.sdp) await this.options.sendSignal({ kind: "offer", sdp: offer.sdp });
  }

  async receiveSignal(signal: SignalPayload): Promise<void> {
    await applySignal(this.peer, signal);
  }

  close(): void {
    if (this.watchdog !== null) window.clearInterval(this.watchdog);
    this.control.close();
    this.pointer.close();
    this.peer.close();
  }

  private startWatchdog(): void {
    if (this.watchdog !== null) return;
    this.lastHeartbeatAt = Date.now();
    this.watchdog = window.setInterval(() => {
      if (Date.now() - this.lastHeartbeatAt > 2000) this.options.onDisconnected();
    }, 250);
  }
}
