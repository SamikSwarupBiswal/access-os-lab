import type { SignalPayload } from "./messages.js";

export interface ApiSession {
  id: string;
  roomCode: string;
  status: "active" | "ended";
  controlState: "active" | "paused" | "revoked";
  pauseReason: "manual" | "local_override" | null;
  activeControllerId: string | null;
  activeGrantId: string | null;
  createdAt: string;
  endedAt: string | null;
}

export interface ApiParticipant {
  id: string;
  userId: string;
  firstName: string;
}

export interface ApiAccessRequest {
  id: string;
  sessionId: string;
  participantId: string;
  firstName?: string;
  userId?: string;
  status: "pending" | "allowed" | "denied" | "expired";
  requestedAt: string;
  expiresAt: string;
}

export interface ApiGrant {
  id: string;
  sessionId: string;
  participantId: string;
  firstName?: string;
  userId?: string;
  status: "active" | "paused" | "revoked";
  pauseReason: "manual" | "local_override" | null;
  issuedAt: string;
  revokedAt: string | null;
}

export interface SignalEnvelope {
  sessionId: string;
  grantId: string;
  payload: SignalPayload;
}
