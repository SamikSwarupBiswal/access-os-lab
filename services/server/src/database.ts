import { MongoClient, type Collection, type Db } from "mongodb";
import { config } from "./config.js";
import type {
  AccessRequestDocument,
  AuditDocument,
  ClassSessionDocument,
  ControlGrantDocument,
  MagicTokenDocument,
  ParticipantDocument,
  ProfessorDocument,
  SignalDocument
} from "./models.js";

export interface Collections {
  professors: Collection<ProfessorDocument>;
  magicTokens: Collection<MagicTokenDocument>;
  sessions: Collection<ClassSessionDocument>;
  participants: Collection<ParticipantDocument>;
  requests: Collection<AccessRequestDocument>;
  grants: Collection<ControlGrantDocument>;
  signals: Collection<SignalDocument>;
  audits: Collection<AuditDocument>;
}

export const mongo = new MongoClient(config.MONGODB_URI, {
  maxPoolSize: 30,
  minPoolSize: 0,
  retryWrites: true
});

let database: Db;
export let collections: Collections;

export async function connectDatabase(): Promise<void> {
  await mongo.connect();
  database = mongo.db(config.MONGODB_DATABASE);
  collections = {
    professors: database.collection("professors"),
    magicTokens: database.collection("magic_tokens"),
    sessions: database.collection("class_sessions"),
    participants: database.collection("participants"),
    requests: database.collection("access_requests"),
    grants: database.collection("control_grants"),
    signals: database.collection("webrtc_signals"),
    audits: database.collection("audit_events")
  };
  await collections.professors.createIndex(
    { nameLower: 1 },
    {
      unique: true,
      partialFilterExpression: { nameLower: { $type: "string" } }
    }
  );
  const professorIndexes = await collections.professors.indexes();
  const legacyEmailIndex = professorIndexes.find((index) => index.name === "email_1");
  if (legacyEmailIndex && !legacyEmailIndex.sparse) {
    await collections.professors.dropIndex("email_1");
  }
  await Promise.all([
    collections.professors.createIndex({ email: 1 }, { unique: true, sparse: true }),
    collections.magicTokens.createIndex({ tokenHash: 1 }, { unique: true }),
    collections.magicTokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    collections.sessions.createIndex(
      { roomCode: 1 },
      { unique: true, partialFilterExpression: { status: "active" } }
    ),
    collections.sessions.createIndex({ professorId: 1, status: 1 }),
    collections.participants.createIndex({ sessionId: 1, userId: 1 }, { unique: true }),
    collections.participants.createIndex(
      { sessionId: 1, firstNameLower: 1 },
      { unique: true }
    ),
    collections.requests.createIndex({ sessionId: 1, requestedAt: -1 }),
    collections.requests.createIndex({ participantId: 1, requestedAt: -1 }),
    collections.grants.createIndex(
      { sessionId: 1 },
      { unique: true, partialFilterExpression: { live: true } }
    ),
    collections.signals.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    collections.audits.createIndex({ sessionId: 1, createdAt: -1 })
  ]);
}

export async function closeDatabase(): Promise<void> {
  await mongo.close();
}
