import type {
  AccessRequestDocument,
  ClassSessionDocument,
  ControlGrantDocument,
  ParticipantDocument
} from "./models.js";

export function serializeSession(session: ClassSessionDocument) {
  return {
    id: session._id.toHexString(),
    roomCode: session.roomCode,
    status: session.status,
    controlState: session.controlState,
    pauseReason: session.pauseReason,
    activeControllerId: session.activeControllerId?.toHexString() ?? null,
    activeGrantId: session.activeGrantId?.toHexString() ?? null,
    createdAt: session.createdAt.toISOString(),
    endedAt: session.endedAt?.toISOString() ?? null
  };
}

export function serializeParticipant(participant: ParticipantDocument) {
  return {
    id: participant._id.toHexString(),
    userId: participant.userId,
    firstName: participant.firstName
  };
}

export function serializeRequest(
  request: AccessRequestDocument,
  participant?: ParticipantDocument | null
) {
  return {
    id: request._id.toHexString(),
    sessionId: request.sessionId.toHexString(),
    participantId: request.participantId.toHexString(),
    firstName: participant?.firstName,
    userId: participant?.userId,
    status: request.status,
    requestedAt: request.requestedAt.toISOString(),
    expiresAt: request.expiresAt.toISOString()
  };
}

export function serializeGrant(
  grant: ControlGrantDocument,
  participant?: ParticipantDocument | null
) {
  return {
    id: grant._id.toHexString(),
    sessionId: grant.sessionId.toHexString(),
    participantId: grant.participantId.toHexString(),
    firstName: participant?.firstName,
    userId: participant?.userId,
    status: grant.status,
    pauseReason: grant.pauseReason,
    issuedAt: grant.issuedAt.toISOString(),
    revokedAt: grant.revokedAt?.toISOString() ?? null
  };
}
