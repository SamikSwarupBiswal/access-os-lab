import { randomUUID, timingSafeEqual } from "node:crypto";
import type { Server as HttpServer } from "node:http";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { ObjectId } from "mongodb";
import { z } from "zod";
import {
  createOpaqueToken,
  hashToken,
  requireAuth,
  requireRole,
  signProfessorToken,
  signStudentToken,
  type AuthenticatedRequest
} from "./auth.js";
import {
  clientOrigins,
  config,
  professorAllowlist,
  professorNameAllowlist
} from "./config.js";
import { collections, mongo } from "./database.js";
import { sendMagicLink } from "./mailer.js";
import { LoginAttemptLimiter } from "./login-limiter.js";
import type {
  AccessRequestDocument,
  ClassSessionDocument,
  ControlGrantDocument
} from "./models.js";
import {
  serializeGrant,
  serializeParticipant,
  serializeRequest,
  serializeSession
} from "./serializers.js";
import { RealtimeHub } from "./socket-hub.js";
import { makeRoomCode } from "./room-code.js";
import {
  cleanProfessorName,
  legacyProfessorName,
  professorNameKey
} from "./professor-name.js";

const REQUEST_WINDOW_MS = 60_000;
const loginLimiter = new LoginAttemptLimiter();

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function objectId(value: string): ObjectId {
  if (!ObjectId.isValid(value)) throw new HttpError(400, "Invalid ID");
  return new ObjectId(value);
}

function asyncRoute(
  handler: (request: AuthenticatedRequest, response: Response) => Promise<void>
) {
  return (request: AuthenticatedRequest, response: Response, next: NextFunction): void => {
    void handler(request, response).catch(next);
  };
}

function routeParam(value: string | string[]): string {
  return Array.isArray(value) ? (value[0] ?? "") : value;
}

async function ownedSession(sessionId: string, professorId: string) {
  const session = await collections.sessions.findOne({
    _id: objectId(sessionId),
    professorId
  });
  if (!session) throw new HttpError(404, "Class session not found");
  return session;
}

async function audit(
  sessionId: ObjectId,
  eventType: string,
  actorId: string | null,
  participantId: ObjectId | null,
  details: Record<string, unknown> = {}
): Promise<void> {
  await collections.audits.insertOne({
    _id: new ObjectId(),
    sessionId,
    actorId,
    participantId,
    eventType,
    details,
    createdAt: new Date()
  });
}

async function revokeCurrentGrant(
  session: ClassSessionDocument,
  reason: string
): Promise<ControlGrantDocument | null> {
  if (!session.activeGrantId) return null;
  const now = new Date();
  return collections.grants.findOneAndUpdate(
    { _id: session.activeGrantId, live: true },
    {
      $set: {
        live: false,
        status: "revoked",
        revokedAt: now,
        revokeReason: reason,
        pauseReason: null
      }
    },
    { returnDocument: "after" }
  );
}

export function createApplication(httpServer: HttpServer): {
  app: express.Express;
  hub: RealtimeHub;
} {
  const app = express();
  httpServer.on("request", app);
  const hub = new RealtimeHub(httpServer);

  app.disable("x-powered-by");
  if (config.NODE_ENV === "production") app.set("trust proxy", 1);
  app.use(helmet({ crossOriginResourcePolicy: false }));
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || clientOrigins.includes(origin)) callback(null, true);
        else callback(new HttpError(403, "Origin not allowed"));
      }
    })
  );
  app.use(express.json({ limit: "32kb" }));

  app.get("/health", (_request, response) => {
    response.json({ ok: true, service: "access-os-api" });
  });

  app.post(
    "/auth/access-code",
    asyncRoute(async (request, response) => {
      const body = z
        .object({
          name: z.string().trim().min(2).max(80),
          accessCode: z.string().min(1).max(128)
        })
        .parse(request.body);
      if (!config.PROFESSOR_ACCESS_CODE) {
        throw new HttpError(503, "Professor access-code sign-in is not configured");
      }
      const name = cleanProfessorName(body.name);
      const nameLower = professorNameKey(name);
      if (
        professorNameAllowlist.size > 0 &&
        !professorNameAllowlist.has(nameLower)
      ) {
        throw new HttpError(403, "This professor name is not approved to host classes");
      }
      const limiterKey = `${request.ip ?? "unknown"}:${nameLower}`;
      if (!loginLimiter.canAttempt(limiterKey)) {
        response
          .status(429)
          .set("Retry-After", String(Math.ceil(loginLimiter.retryAfterMs(limiterKey) / 1000)))
          .json({ error: "Too many failed attempts. Try again later." });
        return;
      }
      const expected = Buffer.from(config.PROFESSOR_ACCESS_CODE, "utf8");
      const supplied = Buffer.from(body.accessCode, "utf8");
      const valid =
        expected.length === supplied.length && timingSafeEqual(expected, supplied);
      if (!valid) {
        loginLimiter.recordFailure(limiterKey);
        throw new HttpError(401, "Professor name or access code is incorrect");
      }
      loginLimiter.clear(limiterKey);
      const now = new Date();
      let professor = await collections.professors.findOne({ nameLower });
      if (!professor) {
        const legacyProfessor = await collections.professors.findOne({
          nameLower: { $exists: false }
        });
        if (legacyProfessor) {
          professor = await collections.professors.findOneAndUpdate(
            { _id: legacyProfessor._id, nameLower: { $exists: false } },
            { $set: { name, nameLower, lastLoginAt: now } },
            { returnDocument: "after" }
          );
        }
      }
      professor ??= await collections.professors.findOneAndUpdate(
        { nameLower },
        {
          $set: { name, lastLoginAt: now },
          $setOnInsert: { _id: new ObjectId(), nameLower, createdAt: now }
        },
        { upsert: true, returnDocument: "after" }
      );
      if (!professor) throw new HttpError(500, "Could not create professor account");
      response.json({
        token: signProfessorToken(
          professor._id.toHexString(),
          professor.name,
          professor.email
        ),
        user: { id: professor._id.toHexString(), name: professor.name }
      });
    })
  );

  app.post(
    "/auth/magic-link",
    asyncRoute(async (request, response) => {
      const body = z.object({ email: z.string().email().max(254) }).parse(request.body);
      const email = body.email.trim().toLowerCase();
      if (professorAllowlist.size > 0 && !professorAllowlist.has(email)) {
        throw new HttpError(403, "This email is not approved to host classes");
      }
      const latest = await collections.magicTokens.findOne(
        { email },
        { sort: { createdAt: -1 } }
      );
      if (latest && Date.now() - latest.createdAt.getTime() < 60_000) {
        throw new HttpError(429, "Please wait 60 seconds before requesting another link");
      }

      const token = createOpaqueToken();
      const now = new Date();
      await collections.magicTokens.insertOne({
        _id: new ObjectId(),
        email,
        tokenHash: hashToken(token),
        createdAt: now,
        expiresAt: new Date(now.getTime() + 15 * 60_000),
        usedAt: null
      });
      const link = `${config.PUBLIC_API_URL.replace(/\/$/, "")}/auth/complete?token=${encodeURIComponent(token)}`;
      await sendMagicLink(email, link);
      response.status(202).json({
        accepted: true,
        ...(config.NODE_ENV === "development" ? { developmentLink: link } : {})
      });
    })
  );

  app.get("/auth/complete", (request, response) => {
    const token = typeof request.query.token === "string" ? request.query.token : "";
    if (!token) {
      response.status(400).send("Missing authentication token.");
      return;
    }
    const deepLink = `accessos://auth?token=${encodeURIComponent(token)}`;
    response
      .status(200)
      .type("html")
      .send(`<!doctype html><meta charset="utf-8"><title>Access OS sign in</title>
<style>body{font-family:system-ui;display:grid;place-items:center;min-height:100vh;background:#10131a;color:#fff}main{max-width:34rem;text-align:center}a{color:#71e6b4}</style>
<main><h1>Opening Access OS…</h1><p>If the professor app does not open, <a href="${deepLink}">click here</a>.</p></main>
<script>location.href=${JSON.stringify(deepLink)}</script>`);
  });

  app.post(
    "/auth/exchange",
    asyncRoute(async (request, response) => {
      const body = z.object({ token: z.string().min(20).max(200) }).parse(request.body);
      const now = new Date();
      const magic = await collections.magicTokens.findOneAndUpdate(
        {
          tokenHash: hashToken(body.token),
          usedAt: null,
          expiresAt: { $gt: now }
        },
        { $set: { usedAt: now } },
        { returnDocument: "after" }
      );
      if (!magic) throw new HttpError(401, "This sign-in link is invalid or expired");

      const professor = await collections.professors.findOneAndUpdate(
        { email: magic.email },
        {
          $set: {
            name: legacyProfessorName(magic.email),
            nameLower: professorNameKey(legacyProfessorName(magic.email)),
            lastLoginAt: now
          },
          $setOnInsert: {
            _id: new ObjectId(),
            email: magic.email,
            createdAt: now
          }
        },
        { upsert: true, returnDocument: "after" }
      );
      if (!professor) throw new HttpError(500, "Could not create professor account");
      response.json({
        token: signProfessorToken(
          professor._id.toHexString(),
          professor.name,
          professor.email
        ),
        user: {
          id: professor._id.toHexString(),
          name: professor.name,
          email: professor.email
        }
      });
    })
  );

  app.get(
    "/sessions/current",
    requireAuth,
    requireRole("professor"),
    asyncRoute(async (request, response) => {
      const session = await collections.sessions.findOne(
        { professorId: request.access!.sub, status: "active" },
        { sort: { createdAt: -1 } }
      );
      response.json({ session: session ? serializeSession(session) : null });
    })
  );

  app.post(
    "/sessions",
    requireAuth,
    requireRole("professor"),
    asyncRoute(async (request, response) => {
      const now = new Date();
      const existing = await collections.sessions.findOne({
        professorId: request.access!.sub,
        status: "active"
      });
      if (existing) {
        const oldGrant = await revokeCurrentGrant(existing, "session_replaced");
        await collections.sessions.updateOne(
          { _id: existing._id },
          {
            $set: {
              status: "ended",
              endedAt: now,
              activeControllerId: null,
              activeGrantId: null,
              controlState: "revoked",
              pauseReason: null
            }
          }
        );
        if (oldGrant) {
          hub.participant(
            oldGrant.participantId.toHexString(),
            "grant.updated",
            serializeGrant(oldGrant)
          );
        }
        hub.session(existing._id.toHexString(), "session.ended", {
          sessionId: existing._id.toHexString()
        });
      }

      let created: ClassSessionDocument | null = null;
      for (let attempt = 0; attempt < 8 && !created; attempt += 1) {
        const candidate: ClassSessionDocument = {
          _id: new ObjectId(),
          professorId: request.access!.sub,
          roomCode: makeRoomCode(),
          status: "active",
          activeControllerId: null,
          activeGrantId: null,
          controlState: "revoked",
          pauseReason: null,
          createdAt: now,
          endedAt: null
        };
        try {
          await collections.sessions.insertOne(candidate);
          created = candidate;
        } catch (error) {
          if (!(error instanceof Error) || !error.message.includes("E11000")) throw error;
        }
      }
      if (!created) throw new HttpError(503, "Could not allocate a room code");
      await audit(created._id, "session_created", request.access!.sub, null);
      response.status(201).json({ session: serializeSession(created) });
    })
  );

  app.post(
    "/sessions/join",
    asyncRoute(async (request, response) => {
      const body = z
        .object({
          roomCode: z.string().trim().min(4).max(10),
          firstName: z
            .string()
            .trim()
            .min(1)
            .max(40)
            .regex(/^[\p{L}\p{M}' -]+$/u, "Enter a valid first name")
        })
        .parse(request.body);
      const session = await collections.sessions.findOne({
        roomCode: body.roomCode.toUpperCase(),
        status: "active"
      });
      if (!session) throw new HttpError(404, "Room code is invalid or expired");

      const now = new Date();
      const participant = {
        _id: new ObjectId(),
        sessionId: session._id,
        userId: randomUUID(),
        firstName: body.firstName,
        firstNameLower: body.firstName.toLocaleLowerCase(),
        connectedAt: now,
        lastSeenAt: now,
        disconnectedAt: null,
        lastRequestAt: null
      };
      try {
        await collections.participants.insertOne(participant);
      } catch (error) {
        if (error instanceof Error && error.message.includes("E11000")) {
          throw new HttpError(409, "That first name is already in this room");
        }
        throw error;
      }
      const token = signStudentToken(
        participant.userId,
        session._id.toHexString(),
        participant._id.toHexString()
      );
      await audit(session._id, "participant_joined", participant.userId, participant._id);
      response.status(201).json({
        token,
        participant: serializeParticipant(participant),
        session: serializeSession(session),
        professorId: session.professorId
      });
    })
  );

  app.get(
    "/sessions/:sessionId/requests",
    requireAuth,
    requireRole("professor"),
    asyncRoute(async (request, response) => {
      const session = await ownedSession(routeParam(request.params.sessionId), request.access!.sub);
      const now = new Date();
      await collections.requests.updateMany(
        { sessionId: session._id, status: "pending", expiresAt: { $lte: now } },
        { $set: { status: "expired" } }
      );
      const requests = await collections.requests
        .find({ sessionId: session._id, status: "pending", expiresAt: { $gt: now } })
        .sort({ requestedAt: -1 })
        .toArray();
      const participantIds = requests.map((item) => item.participantId);
      const participants = participantIds.length
        ? await collections.participants.find({ _id: { $in: participantIds } }).toArray()
        : [];
      const participantMap = new Map(
        participants.map((participant) => [participant._id.toHexString(), participant])
      );
      response.json({
        requests: requests.map((item) =>
          serializeRequest(item, participantMap.get(item.participantId.toHexString()))
        )
      });
    })
  );

  app.post(
    "/sessions/:sessionId/requests",
    requireAuth,
    requireRole("student"),
    asyncRoute(async (request, response) => {
      if (
        request.access!.sessionId !== request.params.sessionId ||
        !request.access!.participantId
      ) throw new HttpError(403, "Not a participant in this room");
      const sessionId = objectId(request.params.sessionId);
      const participantId = objectId(request.access!.participantId);
      const session = await collections.sessions.findOne({ _id: sessionId, status: "active" });
      if (!session) throw new HttpError(410, "This class has ended");

      const now = new Date();
      const threshold = new Date(now.getTime() - REQUEST_WINDOW_MS);
      const claimed = await collections.participants.findOneAndUpdate(
        {
          _id: participantId,
          sessionId,
          userId: request.access!.sub,
          $or: [{ lastRequestAt: null }, { lastRequestAt: { $lte: threshold } }]
        },
        { $set: { lastRequestAt: now, lastSeenAt: now } },
        { returnDocument: "after" }
      );
      if (!claimed) {
        const participant = await collections.participants.findOne({ _id: participantId });
        if (!participant) throw new HttpError(404, "Participant not found");
        const retryAfterMs = Math.max(
          0,
          REQUEST_WINDOW_MS - (now.getTime() - (participant.lastRequestAt?.getTime() ?? 0))
        );
        response.json({
          accepted: false,
          requestId: null,
          retryAfterMs,
          expiresAt: participant.lastRequestAt
            ? new Date(participant.lastRequestAt.getTime() + REQUEST_WINDOW_MS).toISOString()
            : now.toISOString()
        });
        return;
      }

      const accessRequest: AccessRequestDocument = {
        _id: new ObjectId(),
        sessionId,
        participantId,
        status: "pending",
        requestedAt: now,
        expiresAt: new Date(now.getTime() + REQUEST_WINDOW_MS),
        decidedAt: null,
        decidedBy: null
      };
      await collections.requests.insertOne(accessRequest);
      await audit(sessionId, "access_requested", request.access!.sub, participantId, {
        requestId: accessRequest._id.toHexString()
      });
      const serialized = serializeRequest(accessRequest, claimed);
      hub.host(sessionId.toHexString(), "request.created", serialized);
      response.status(201).json({
        accepted: true,
        requestId: accessRequest._id.toHexString(),
        retryAfterMs: REQUEST_WINDOW_MS,
        expiresAt: accessRequest.expiresAt.toISOString()
      });
    })
  );

  app.post(
    "/requests/:requestId/decision",
    requireAuth,
    requireRole("professor"),
    asyncRoute(async (request, response) => {
      const body = z.object({ decision: z.enum(["allow", "deny"]) }).parse(request.body);
      const requestId = objectId(routeParam(request.params.requestId));
      const dbSession = mongo.startSession();
      let decidedRequest: AccessRequestDocument | null = null;
      let newGrant: ControlGrantDocument | null = null;
      let oldGrant: ControlGrantDocument | null = null;
      let participantName = "Student";
      let participantUserId = "";

      try {
        await dbSession.withTransaction(async () => {
          const item = await collections.requests.findOne({ _id: requestId }, { session: dbSession });
          if (!item) throw new HttpError(404, "Request not found");
          const session = await collections.sessions.findOne(
            { _id: item.sessionId, professorId: request.access!.sub, status: "active" },
            { session: dbSession }
          );
          if (!session) throw new HttpError(403, "Not the owner of this active session");
          if (item.status !== "pending") throw new HttpError(409, "Request was already decided");
          const now = new Date();
          if (item.expiresAt <= now) {
            await collections.requests.updateOne(
              { _id: item._id },
              { $set: { status: "expired" } },
              { session: dbSession }
            );
            throw new HttpError(410, "Request has expired");
          }
          const participant = await collections.participants.findOne(
            { _id: item.participantId },
            { session: dbSession }
          );
          if (!participant) throw new HttpError(404, "Participant not found");
          participantName = participant.firstName;
          participantUserId = participant.userId;

          await collections.requests.updateOne(
            { _id: item._id, status: "pending" },
            {
              $set: {
                status: body.decision === "allow" ? "allowed" : "denied",
                decidedAt: now,
                decidedBy: request.access!.sub
              }
            },
            { session: dbSession }
          );
          decidedRequest = {
            ...item,
            status: body.decision === "allow" ? "allowed" : "denied",
            decidedAt: now,
            decidedBy: request.access!.sub
          };

          if (body.decision === "allow") {
            if (session.activeGrantId) {
              oldGrant = await collections.grants.findOneAndUpdate(
                { _id: session.activeGrantId, live: true },
                {
                  $set: {
                    live: false,
                    status: "revoked",
                    revokedAt: now,
                    revokeReason: "controller_replaced",
                    pauseReason: null
                  }
                },
                { session: dbSession, returnDocument: "after" }
              );
            }
            newGrant = {
              _id: new ObjectId(),
              sessionId: item.sessionId,
              requestId: item._id,
              participantId: item.participantId,
              status: "active",
              live: true,
              pauseReason: null,
              issuedAt: now,
              revokedAt: null,
              revokeReason: null
            };
            await collections.grants.insertOne(newGrant, { session: dbSession });
            await collections.sessions.updateOne(
              { _id: session._id },
              {
                $set: {
                  activeControllerId: item.participantId,
                  activeGrantId: newGrant._id,
                  controlState: "active",
                  pauseReason: null
                }
              },
              { session: dbSession }
            );
          }
        });
      } finally {
        await dbSession.endSession();
      }

      const finalRequest = decidedRequest as AccessRequestDocument | null;
      const finalOldGrant = oldGrant as ControlGrantDocument | null;
      const finalNewGrant = newGrant as ControlGrantDocument | null;
      if (!finalRequest) throw new HttpError(500, "Decision did not complete");
      const sessionId = finalRequest.sessionId.toHexString();
      hub.host(sessionId, "request.updated", serializeRequest(finalRequest));
      hub.participant(
        finalRequest.participantId.toHexString(),
        "request.updated",
        serializeRequest(finalRequest)
      );
      if (finalOldGrant) {
        hub.participant(
          finalOldGrant.participantId.toHexString(),
          "grant.updated",
          serializeGrant(finalOldGrant)
        );
      }
      if (finalNewGrant) {
        const serialized = {
          ...serializeGrant(finalNewGrant),
          firstName: participantName,
          userId: participantUserId
        };
        hub.participant(finalNewGrant.participantId.toHexString(), "grant.updated", serialized);
        hub.host(sessionId, "grant.updated", serialized);
        const updatedSession = await collections.sessions.findOne({
          _id: finalNewGrant.sessionId
        });
        if (updatedSession) {
          hub.session(sessionId, "session.updated", serializeSession(updatedSession));
        }
        await audit(finalNewGrant.sessionId, "access_allowed", request.access!.sub, finalNewGrant.participantId, {
          requestId: requestId.toHexString(),
          grantId: finalNewGrant._id.toHexString()
        });
        response.json({ request: serializeRequest(finalRequest), grant: serialized });
      } else {
        await audit(finalRequest.sessionId, "access_denied", request.access!.sub, finalRequest.participantId, {
          requestId: requestId.toHexString()
        });
        response.json({ request: serializeRequest(finalRequest), grant: null });
      }
    })
  );

  app.post(
    "/sessions/:sessionId/grant-state",
    requireAuth,
    requireRole("professor"),
    asyncRoute(async (request, response) => {
      const body = z
        .object({
          action: z.enum(["pause", "resume", "stop"]),
          reason: z.string().max(80).optional()
        })
        .parse(request.body);
      const session = await ownedSession(routeParam(request.params.sessionId), request.access!.sub);
      if (!session.activeGrantId || !session.activeControllerId) {
        throw new HttpError(409, "There is no active controller");
      }
      const now = new Date();
      const isStop = body.action === "stop";
      const status = body.action === "pause" ? "paused" : body.action === "resume" ? "active" : "revoked";
      const pauseReason =
        body.action === "pause"
          ? body.reason === "local_override"
            ? "local_override"
            : "manual"
          : null;
      const grant = await collections.grants.findOneAndUpdate(
        { _id: session.activeGrantId, live: true },
        {
          $set: {
            status,
            pauseReason,
            ...(isStop
              ? {
                  live: false,
                  revokedAt: now,
                  revokeReason: body.reason ?? "professor_stopped"
                }
              : {})
          }
        },
        { returnDocument: "after" }
      );
      if (!grant) throw new HttpError(409, "Grant is no longer active");
      const updatedSession = await collections.sessions.findOneAndUpdate(
        { _id: session._id },
        {
          $set: {
            controlState: status,
            pauseReason,
            ...(isStop ? { activeControllerId: null, activeGrantId: null } : {})
          }
        },
        { returnDocument: "after" }
      );
      await audit(
        session._id,
        body.action === "stop" ? "access_stopped" : `access_${body.action}d`,
        request.access!.sub,
        grant.participantId,
        { reason: body.reason ?? null }
      );
      const serializedGrant = {
        ...serializeGrant(grant),
        revokeReason: grant.revokeReason
      };
      hub.participant(grant.participantId.toHexString(), "grant.updated", serializedGrant);
      hub.host(session._id.toHexString(), "grant.updated", serializedGrant);
      if (updatedSession) {
        hub.session(
          session._id.toHexString(),
          "session.updated",
          serializeSession(updatedSession)
        );
      }
      response.json({
        grant: serializedGrant,
        session: updatedSession ? serializeSession(updatedSession) : null
      });
    })
  );

  app.post(
    "/sessions/:sessionId/end",
    requireAuth,
    requireRole("professor"),
    asyncRoute(async (request, response) => {
      const session = await ownedSession(routeParam(request.params.sessionId), request.access!.sub);
      if (session.status === "ended") {
        response.json({ ended: true });
        return;
      }
      const now = new Date();
      const grant = await revokeCurrentGrant(session, "session_ended");
      await collections.sessions.updateOne(
        { _id: session._id },
        {
          $set: {
            status: "ended",
            endedAt: now,
            activeControllerId: null,
            activeGrantId: null,
            controlState: "revoked",
            pauseReason: null
          }
        }
      );
      await audit(session._id, "session_ended", request.access!.sub, null);
      if (grant) {
        hub.participant(grant.participantId.toHexString(), "grant.updated", serializeGrant(grant));
      }
      hub.session(session._id.toHexString(), "session.ended", {
        sessionId: session._id.toHexString()
      });
      response.json({ ended: true });
    })
  );

  app.use((_request: Request, response: Response) => {
    response.status(404).json({ error: "Route not found" });
  });

  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    if (error instanceof z.ZodError) {
      response.status(400).json({
        error: error.issues[0]?.message ?? "Invalid request"
      });
      return;
    }
    const status = error instanceof HttpError ? error.status : 500;
    if (status >= 500) console.error(error);
    response.status(status).json({
      error: error instanceof Error ? error.message : "Unexpected server error"
    });
  });

  return { app, hub };
}
