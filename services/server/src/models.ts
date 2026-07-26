import type { ObjectId } from "mongodb";

export interface ProfessorDocument {
  _id: ObjectId;
  name: string;
  nameLower: string;
  email?: string;
  createdAt: Date;
  lastLoginAt: Date;
}

export interface MagicTokenDocument {
  _id: ObjectId;
  email: string;
  tokenHash: string;
  createdAt: Date;
  expiresAt: Date;
  usedAt: Date | null;
}

export interface ClassSessionDocument {
  _id: ObjectId;
  professorId: string;
  roomCode: string;
  status: "active" | "ended";
  activeControllerId: ObjectId | null;
  activeGrantId: ObjectId | null;
  controlState: "active" | "paused" | "revoked";
  pauseReason: "manual" | "local_override" | null;
  createdAt: Date;
  endedAt: Date | null;
}

export interface ParticipantDocument {
  _id: ObjectId;
  sessionId: ObjectId;
  userId: string;
  firstName: string;
  firstNameLower: string;
  connectedAt: Date;
  lastSeenAt: Date;
  disconnectedAt: Date | null;
  lastRequestAt: Date | null;
}

export interface AccessRequestDocument {
  _id: ObjectId;
  sessionId: ObjectId;
  participantId: ObjectId;
  status: "pending" | "allowed" | "denied" | "expired";
  requestedAt: Date;
  expiresAt: Date;
  decidedAt: Date | null;
  decidedBy: string | null;
}

export interface ControlGrantDocument {
  _id: ObjectId;
  sessionId: ObjectId;
  requestId: ObjectId;
  participantId: ObjectId;
  status: "active" | "paused" | "revoked";
  live: boolean;
  pauseReason: "manual" | "local_override" | null;
  issuedAt: Date;
  revokedAt: Date | null;
  revokeReason: string | null;
}

export interface SignalDocument {
  _id: ObjectId;
  sessionId: ObjectId;
  grantId: ObjectId;
  senderId: string;
  target: "host" | "student";
  payload: unknown;
  createdAt: Date;
  expiresAt: Date;
}

export interface AuditDocument {
  _id: ObjectId;
  sessionId: ObjectId;
  actorId: string | null;
  participantId: ObjectId | null;
  eventType: string;
  details: Record<string, unknown>;
  createdAt: Date;
}
