import { signalPayloadSchema } from "@access-os/protocol";
import type { Server as HttpServer } from "node:http";
import { ObjectId } from "mongodb";
import { Server, type Socket } from "socket.io";
import { verifyToken, type AccessClaims } from "./auth.js";
import { clientOrigins } from "./config.js";
import { parseControlRelay } from "./control-relay.js";
import { collections } from "./database.js";
import { serializeGrant, serializeSession } from "./serializers.js";

interface AuthorizedSocket extends Socket {
  data: {
    access: AccessClaims;
    subscribedSessionId?: string;
    controlEventTimes?: number[];
  };
}

export class RealtimeHub {
  readonly io: Server;

  constructor(httpServer: HttpServer) {
    this.io = new Server(httpServer, {
      cors: { origin: clientOrigins, credentials: false },
      transports: ["websocket", "polling"],
      pingInterval: 15_000,
      pingTimeout: 10_000
    });

    this.io.use((socket, next) => {
      const token = socket.handshake.auth.token;
      if (typeof token !== "string") {
        next(new Error("Authentication required"));
        return;
      }
      try {
        socket.data.access = verifyToken(token);
        next();
      } catch {
        next(new Error("Invalid or expired token"));
      }
    });

    this.io.on("connection", (plainSocket) => {
      const socket = plainSocket as AuthorizedSocket;
      const access = socket.data.access;

      if (access.role === "student" && access.participantId) {
        void socket.join(this.participantRoom(access.participantId));
        if (access.sessionId) void socket.join(this.sessionRoom(access.sessionId));
        void collections.participants.updateOne(
          { _id: new ObjectId(access.participantId), userId: access.sub },
          { $set: { lastSeenAt: new Date(), disconnectedAt: null } }
        );
      }

      socket.on("subscribe-session", async (sessionId: unknown, acknowledge?: (value: unknown) => void) => {
        if (access.role !== "professor" || typeof sessionId !== "string" || !ObjectId.isValid(sessionId)) {
          acknowledge?.({ ok: false });
          return;
        }
        const session = await collections.sessions.findOne({
          _id: new ObjectId(sessionId),
          professorId: access.sub,
          status: "active"
        });
        if (!session) {
          acknowledge?.({ ok: false });
          return;
        }
        socket.data.subscribedSessionId = sessionId;
        await socket.join(this.hostRoom(sessionId));
        await socket.join(this.sessionRoom(sessionId));
        acknowledge?.({ ok: true });
      });

      socket.on("signal", async (raw: unknown, acknowledge?: (value: unknown) => void) => {
        try {
          if (!raw || typeof raw !== "object") throw new Error("Invalid signal");
          const value = raw as Record<string, unknown>;
          if (
            typeof value.sessionId !== "string" ||
            typeof value.grantId !== "string" ||
            !ObjectId.isValid(value.sessionId) ||
            !ObjectId.isValid(value.grantId)
          ) throw new Error("Invalid signal envelope");
          const payload = signalPayloadSchema.parse(value.payload);
          const grant = await collections.grants.findOne({
            _id: new ObjectId(value.grantId),
            sessionId: new ObjectId(value.sessionId),
            live: true
          });
          if (!grant) throw new Error("Grant is no longer active");

          let targetRoom: string;
          let target: "host" | "student";
          if (access.role === "professor") {
            const session = await collections.sessions.findOne({
              _id: grant.sessionId,
              professorId: access.sub
            });
            if (!session) throw new Error("Not session owner");
            target = "student";
            targetRoom = this.participantRoom(grant.participantId.toHexString());
          } else {
            if (access.participantId !== grant.participantId.toHexString()) {
              throw new Error("Not active controller");
            }
            target = "host";
            targetRoom = this.hostRoom(grant.sessionId.toHexString());
          }

          const now = new Date();
          await collections.signals.insertOne({
            _id: new ObjectId(),
            sessionId: grant.sessionId,
            grantId: grant._id,
            senderId: access.sub,
            target,
            payload,
            createdAt: now,
            expiresAt: new Date(now.getTime() + 60_000)
          });
          this.io.to(targetRoom).emit("signal", {
            sessionId: value.sessionId,
            grantId: value.grantId,
            payload
          });
          acknowledge?.({ ok: true });
        } catch (error) {
          acknowledge?.({
            ok: false,
            error: error instanceof Error ? error.message : "Signal rejected"
          });
        }
      });

      socket.on("control.input", (raw: unknown) => {
        const relay = parseControlRelay(access, raw);
        if (!relay) return;

        const now = Date.now();
        const recent = (socket.data.controlEventTimes ?? []).filter(
          (timestamp) => now - timestamp < 1000
        );
        if (recent.length >= 180) return;
        recent.push(now);
        socket.data.controlEventTimes = recent;

        this.io.to(this.hostRoom(relay.sessionId)).emit("control.input", {
          channel: relay.channel,
          event: relay.event
        });
      });

      socket.on("disconnect", () => {
        void this.handleDisconnect(socket);
      });
    });
  }

  host(sessionId: string, event: string, value: unknown): void {
    this.io.to(this.hostRoom(sessionId)).emit(event, value);
  }

  participant(participantId: string, event: string, value: unknown): void {
    this.io.to(this.participantRoom(participantId)).emit(event, value);
  }

  session(sessionId: string, event: string, value: unknown): void {
    this.io.to(this.sessionRoom(sessionId)).emit(event, value);
  }

  private async handleDisconnect(socket: AuthorizedSocket): Promise<void> {
    const access = socket.data.access;
    if (access.role === "student" && access.participantId && ObjectId.isValid(access.participantId)) {
      const participantId = new ObjectId(access.participantId);
      await collections.participants.updateOne(
        { _id: participantId },
        { $set: { disconnectedAt: new Date(), lastSeenAt: new Date() } }
      );
      await this.revokeForDisconnect({ participantId }, "student_disconnected");
      return;
    }
    if (access.role === "professor" && socket.data.subscribedSessionId) {
      await this.revokeForDisconnect(
        { sessionId: new ObjectId(socket.data.subscribedSessionId) },
        "host_disconnected"
      );
    }
  }

  private async revokeForDisconnect(
    filter: { participantId?: ObjectId; sessionId?: ObjectId },
    reason: string
  ): Promise<void> {
    const now = new Date();
    const grant = await collections.grants.findOneAndUpdate(
      { ...filter, live: true },
      {
        $set: {
          live: false,
          status: "revoked",
          revokedAt: now,
          revokeReason: reason,
          pauseReason: null
        }
      },
      { returnDocument: "before" }
    );
    if (!grant) return;
    const session = await collections.sessions.findOneAndUpdate(
      { _id: grant.sessionId, activeGrantId: grant._id },
      {
        $set: {
          activeControllerId: null,
          activeGrantId: null,
          controlState: "revoked",
          pauseReason: null
        }
      },
      { returnDocument: "after" }
    );
    await collections.audits.insertOne({
      _id: new ObjectId(),
      sessionId: grant.sessionId,
      actorId: null,
      participantId: grant.participantId,
      eventType: "disconnect",
      details: { reason },
      createdAt: now
    });
    this.participant(grant.participantId.toHexString(), "grant.updated", {
      ...serializeGrant({ ...grant, live: false, status: "revoked", revokedAt: now, revokeReason: reason, pauseReason: null }),
      revokeReason: reason
    });
    if (session) {
      this.host(grant.sessionId.toHexString(), "session.updated", serializeSession(session));
      this.session(grant.sessionId.toHexString(), "session.updated", serializeSession(session));
    }
  }

  private hostRoom(sessionId: string): string {
    return `session:${sessionId}:host`;
  }

  private participantRoom(participantId: string): string {
    return `participant:${participantId}`;
  }

  private sessionRoom(sessionId: string): string {
    return `session:${sessionId}`;
  }
}
