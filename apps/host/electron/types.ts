export interface OverlayRequest {
  id: string;
  firstName: string;
  expiresAt: string;
}

export interface OverlayState {
  controllerName: string | null;
  controlStatus: "active" | "paused" | "connecting" | "stopped";
  pauseReason: "manual" | "localOverride" | null;
  requests: OverlayRequest[];
}

export type OverlayCommand =
  | { type: "allow"; requestId: string }
  | { type: "deny"; requestId: string }
  | { type: "dismiss"; requestId: string }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "stop" };
