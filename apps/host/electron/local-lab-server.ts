import {
  controlEventSchema,
  evaluateRequestWindow,
  signalPayloadSchema,
  type ApiAccessRequest,
  type ApiGrant,
  type ApiParticipant,
  type ApiSession,
  type SignalPayload
} from "@access-os/protocol";
import express, {
  type NextFunction,
  type Request,
  type Response
} from "express";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import {
  networkInterfaces,
  type NetworkInterfaceInfo
} from "node:os";
import { join } from "node:path";
import { stat } from "node:fs/promises";
import { Server as SocketServer, type Socket } from "socket.io";

const DEFAULT_PORT = 8787;
const REQUEST_WINDOW_MS = 60_000;
const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

type NetworkMap = NodeJS.Dict<NetworkInterfaceInfo[]>;

interface AccessClaims {
  role: "professor" | "student";
  sub: string;
  sessionId?: string;
  participantId?: string;
}

interface LocalParticipant extends ApiParticipant {
  sessionId: string;
  firstNameLower: string;
  lastRequestAt: number | null;
}

interface LocalRequest extends ApiAccessRequest {
  firstName: string;
  userId: string;
}

interface LocalGrant extends ApiGrant {
  firstName: string;
  userId: string;
  requestId: string;
  live: boolean;
  revokeReason: string | null;
}

interface LocalSession extends ApiSession {
  professorId: string;
}

interface AuthorizedSocket extends Socket {
  data: {
    access: AccessClaims;
    subscribedSessionId?: string;
    controlEventTimes?: number[];
  };
}

export interface LocalLabInfo {
  apiBaseUrl: string;
  studentUrl: string;
  professorToken: string;
  professor: {
    id: string;
    name: string;
  };
  networkAddress: string;
  port: number;
}

export interface LocalLabStartOptions {
  professorName: string;
  address?: string;
  port?: number;
}

class LocalHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function isPrivateIpv4(address: string): boolean {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value))) {
    return false;
  }
  return (
    octets[0] === 10 ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168)
  );
}

export function selectLanAddress(
  interfaces: NetworkMap = networkInterfaces()
): string | null {
  const candidates: Array<{ address: string; score: number }> = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (
        entry.internal ||
        entry.family !== "IPv4" ||
        !isPrivateIpv4(entry.address)
      ) {
        continue;
      }
      let score = 0;
      if (/\b(ethernet|wired|lan)\b/i.test(name)) score += 100;
      if (entry.address.startsWith("192.168.")) score += 20;
      if (entry.address.startsWith("10.")) score += 10;
      if (/\b(wi-?fi|wireless|wlan)\b/i.test(name)) score -= 10;
      if (
        /\b(virtual|vmware|virtualbox|hyper-v|wsl|vpn|tailscale|zerotier|docker)\b/i.test(
          name
        )
      ) {
        score -= 200;
      }
      candidates.push({ address: entry.address, score });
    }
  }
  candidates.sort(
    (left, right) =>
      right.score - left.score || left.address.localeCompare(right.address)
  );
  return candidates[0]?.address ?? null;
}

function makeRoomCode(length = 6): string {
  let value = "";
  for (let index = 0; index < length; index += 1) {
    value += ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)];
  }
  return value;
}

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void> | void
) {
  return (request: Request, response: Response, next: NextFunction): void => {
    Promise.resolve(handler(request, response)).catch(next);
  };
}

function routeParam(value: string | string[] | undefined): string {
  if (typeof value !== "string") throw new LocalHttpError(400, "Invalid route");
  return value;
}

function cleanName(value: unknown, maximum: number): string {
  if (typeof value !== "string") throw new LocalHttpError(400, "Name is required");
  const cleaned = value.trim().replace(/\s+/g, " ");
  if (cleaned.length < 2 || cleaned.length > maximum) {
    throw new LocalHttpError(400, `Name must be between 2 and ${maximum} characters`);
  }
  return cleaned;
}

function makeToken(): string {
  return randomBytes(32).toString("base64url");
}

function requestHostname(host: string | undefined): string {
  if (!host) return "";
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return "";
  }
}

export class LocalLabServer {
  private httpServer: HttpServer | null = null;
  private io: SocketServer | null = null;
  private info: LocalLabInfo | null = null;
  private readonly tokens = new Map<string, AccessClaims>();
  private readonly sessions = new Map<string, LocalSession>();
  private readonly participants = new Map<string, LocalParticipant>();
  private readonly requests = new Map<string, LocalRequest>();
  private readonly grants = new Map<string, LocalGrant>();

  constructor(private readonly studentRoot: string) {}

  status(): LocalLabInfo | null {
    return this.info ? { ...this.info, professor: { ...this.info.professor } } : null;
  }

  async start(options: LocalLabStartOptions): Promise<LocalLabInfo> {
    if (this.info) return this.status()!;

    const professorName = cleanName(options.professorName, 80);
    const address = options.address ?? selectLanAddress();
    if (!address) {
      throw new Error(
        "No private Ethernet address was found. Connect this computer to the lab network and try again."
      );
    }
    await stat(join(this.studentRoot, "index.html")).catch(() => {
      throw new Error(
        "The bundled student website is missing. Reinstall Access OS Professor with Local Lab support."
      );
    });

    const professor = { id: randomUUID(), name: professorName };
    const professorToken = makeToken();
    this.tokens.set(professorToken, { role: "professor", sub: professor.id });

    const allowedHostnames = new Set([address, "127.0.0.1", "localhost"]);
    const application = express();
    const httpServer = createServer(application);
    const io = new SocketServer(httpServer, {
      path: "/api/socket.io",
      cors: { origin: true, credentials: false },
      transports: ["websocket", "polling"],
      pingInterval: 15_000,
      pingTimeout: 10_000,
      allowRequest: (request, callback) => {
        callback(null, allowedHostnames.has(requestHostname(request.headers.host)));
      }
    });
    this.configureHttp(application, allowedHostnames);
    this.configureRealtime(io);

    const requestedPort = options.port ?? DEFAULT_PORT;
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        httpServer.off("listening", onListening);
        reject(error);
      };
      const onListening = (): void => {
        httpServer.off("error", onError);
        resolve();
      };
      httpServer.once("error", onError);
      httpServer.once("listening", onListening);
      httpServer.listen(requestedPort, "0.0.0.0");
    }).catch((reason: unknown) => {
      this.tokens.clear();
      io.close();
      const code =
        reason && typeof reason === "object" && "code" in reason
          ? String((reason as { code?: unknown }).code)
          : "";
      if (code === "EADDRINUSE") {
        throw new Error(
          `Local Lab port ${requestedPort} is already in use. Close the other application and try again.`
        );
      }
      throw reason;
    });

    const listening = httpServer.address();
    if (!listening || typeof listening === "string") {
      io.close();
      throw new Error("Local Lab could not determine its Ethernet address.");
    }
    const studentUrl = `http://${address}:${listening.port}`;
    this.httpServer = httpServer;
    this.io = io;
    this.info = {
      apiBaseUrl: `http://127.0.0.1:${listening.port}/api`,
      studentUrl,
      professorToken,
      professor,
      networkAddress: address,
      port: listening.port
    };
    return this.status()!;
  }

  async stop(): Promise<void> {
    const io = this.io;
    const server = this.httpServer;
    this.info = null;
    this.io = null;
    this.httpServer = null;
    this.tokens.clear();
    this.sessions.clear();
    this.participants.clear();
    this.requests.clear();
    this.grants.clear();
    if (io) {
      await new Promise<void>((resolve) => io.close(() => resolve()));
    } else if (server?.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  private configureHttp(
    application: express.Express,
    allowedHostnames: ReadonlySet<string>
  ): void {
    application.disable("x-powered-by");
    application.use((request, response, next) => {
      if (!allowedHostnames.has(request.hostname)) {
        response.status(421).json({ error: "Unexpected Local Lab host" });
        return;
      }
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("X-Frame-Options", "DENY");
      if (!request.path.startsWith("/api/")) {
        response.setHeader(
          "Content-Security-Policy",
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss: stun:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'"
        );
      }
      next();
    });
    application.use(express.json({ limit: "32kb" }));

    application.get("/api/health", (_request, response) => {
      response.json({ ok: true, service: "access-os-local-lab" });
    });

    application.get(
      "/api/sessions/current",
      this.authorized("professor", (request, response, access) => {
        const session =
          [...this.sessions.values()]
            .filter(
              (item) =>
                item.professorId === access.sub && item.status === "active"
            )
            .sort((left, right) =>
              right.createdAt.localeCompare(left.createdAt)
            )[0] ?? null;
        response.json({ session });
      })
    );

    application.post(
      "/api/sessions",
      this.authorized("professor", (_request, response, access) => {
        for (const session of this.sessions.values()) {
          if (session.professorId === access.sub && session.status === "active") {
            this.endSession(session, "session_replaced");
          }
        }
        const now = new Date().toISOString();
        const session: LocalSession = {
          id: randomUUID(),
          professorId: access.sub,
          roomCode: this.uniqueRoomCode(),
          status: "active",
          controlState: "revoked",
          pauseReason: null,
          activeControllerId: null,
          activeGrantId: null,
          createdAt: now,
          endedAt: null
        };
        this.sessions.set(session.id, session);
        response.status(201).json({ session });
      })
    );

    application.post(
      "/api/sessions/join",
      asyncRoute((request, response) => {
        const body = request.body as Record<string, unknown>;
        const roomCode =
          typeof body.roomCode === "string"
            ? body.roomCode.trim().toUpperCase()
            : "";
        const firstName = cleanName(body.firstName, 40);
        if (!/^[\p{L}\p{M}' -]+$/u.test(firstName)) {
          throw new LocalHttpError(400, "Enter a valid first name");
        }
        const session = [...this.sessions.values()].find(
          (item) =>
            item.status === "active" && item.roomCode === roomCode
        );
        if (!session) {
          throw new LocalHttpError(404, "Room code is invalid or expired");
        }
        const duplicate = [...this.participants.values()].some(
          (item) =>
            item.sessionId === session.id &&
            item.firstNameLower === firstName.toLocaleLowerCase()
        );
        if (duplicate) {
          throw new LocalHttpError(409, "That first name is already in this room");
        }
        const participant: LocalParticipant = {
          id: randomUUID(),
          sessionId: session.id,
          userId: randomUUID(),
          firstName,
          firstNameLower: firstName.toLocaleLowerCase(),
          lastRequestAt: null
        };
        const studentToken = makeToken();
        this.participants.set(participant.id, participant);
        this.tokens.set(studentToken, {
          role: "student",
          sub: participant.userId,
          sessionId: session.id,
          participantId: participant.id
        });
        const apiParticipant: ApiParticipant = {
          id: participant.id,
          userId: participant.userId,
          firstName: participant.firstName
        };
        response.status(201).json({
          token: studentToken,
          participant: apiParticipant,
          session,
          professorId: session.professorId
        });
      })
    );

    application.get(
      "/api/sessions/:sessionId/requests",
      this.authorized("professor", (request, response, access) => {
        const session = this.ownedSession(
          routeParam(request.params.sessionId),
          access.sub
        );
        const now = Date.now();
        const requests = [...this.requests.values()]
          .filter((item) => {
            if (
              item.sessionId === session.id &&
              item.status === "pending" &&
              new Date(item.expiresAt).getTime() <= now
            ) {
              item.status = "expired";
            }
            return (
              item.sessionId === session.id &&
              item.status === "pending" &&
              new Date(item.expiresAt).getTime() > now
            );
          })
          .sort((left, right) =>
            right.requestedAt.localeCompare(left.requestedAt)
          );
        response.json({ requests });
      })
    );

    application.post(
      "/api/sessions/:sessionId/requests",
      this.authorized("student", (request, response, access) => {
        const sessionId = routeParam(request.params.sessionId);
        if (
          access.sessionId !== sessionId ||
          !access.participantId
        ) {
          throw new LocalHttpError(403, "Not a participant in this room");
        }
        const session = this.sessions.get(sessionId);
        if (!session || session.status !== "active") {
          throw new LocalHttpError(410, "This class has ended");
        }
        const participant = this.participants.get(access.participantId);
        if (!participant || participant.userId !== access.sub) {
          throw new LocalHttpError(404, "Participant not found");
        }
        const now = Date.now();
        const window = evaluateRequestWindow(
          now,
          participant.lastRequestAt,
          REQUEST_WINDOW_MS
        );
        if (!window.allowed) {
          response.json({
            accepted: false,
            requestId: null,
            retryAfterMs: window.retryAfterMs,
            expiresAt: new Date(window.expiresAt ?? now).toISOString()
          });
          return;
        }
        participant.lastRequestAt = now;
        const accessRequest: LocalRequest = {
          id: randomUUID(),
          sessionId,
          participantId: participant.id,
          firstName: participant.firstName,
          userId: participant.userId,
          status: "pending",
          requestedAt: new Date(now).toISOString(),
          expiresAt: new Date(now + REQUEST_WINDOW_MS).toISOString()
        };
        this.requests.set(accessRequest.id, accessRequest);
        this.emitHost(sessionId, "request.created", accessRequest);
        response.status(201).json({
          accepted: true,
          requestId: accessRequest.id,
          retryAfterMs: REQUEST_WINDOW_MS,
          expiresAt: accessRequest.expiresAt
        });
      })
    );

    application.post(
      "/api/requests/:requestId/decision",
      this.authorized("professor", (request, response, access) => {
        const requestId = routeParam(request.params.requestId);
        const accessRequest = this.requests.get(requestId);
        if (!accessRequest) throw new LocalHttpError(404, "Request not found");
        const session = this.ownedSession(accessRequest.sessionId, access.sub);
        if (accessRequest.status !== "pending") {
          throw new LocalHttpError(409, "Request was already decided");
        }
        if (new Date(accessRequest.expiresAt).getTime() <= Date.now()) {
          accessRequest.status = "expired";
          throw new LocalHttpError(410, "Request has expired");
        }
        const decision = (request.body as { decision?: unknown }).decision;
        if (decision !== "allow" && decision !== "deny") {
          throw new LocalHttpError(400, "Decision must be allow or deny");
        }
        accessRequest.status = decision === "allow" ? "allowed" : "denied";
        this.emitParticipant(
          accessRequest.participantId,
          "request.updated",
          accessRequest
        );
        this.emitHost(session.id, "request.updated", accessRequest);

        if (decision === "deny") {
          response.json({ request: accessRequest, grant: null });
          return;
        }

        if (session.activeGrantId) {
          this.revokeGrant(session.activeGrantId, "controller_replaced");
        }
        const now = new Date().toISOString();
        const grant: LocalGrant = {
          id: randomUUID(),
          requestId: accessRequest.id,
          sessionId: session.id,
          participantId: accessRequest.participantId,
          firstName: accessRequest.firstName,
          userId: accessRequest.userId,
          status: "active",
          pauseReason: null,
          issuedAt: now,
          revokedAt: null,
          live: true,
          revokeReason: null
        };
        this.grants.set(grant.id, grant);
        session.activeControllerId = grant.participantId;
        session.activeGrantId = grant.id;
        session.controlState = "active";
        session.pauseReason = null;
        this.emitParticipant(grant.participantId, "grant.updated", grant);
        this.emitHost(session.id, "grant.updated", grant);
        this.emitSession(session.id, "session.updated", session);
        response.json({ request: accessRequest, grant });
      })
    );

    application.post(
      "/api/sessions/:sessionId/grant-state",
      this.authorized("professor", (request, response, access) => {
        const session = this.ownedSession(
          routeParam(request.params.sessionId),
          access.sub
        );
        const action = (request.body as { action?: unknown }).action;
        const reason = (request.body as { reason?: unknown }).reason;
        if (action !== "pause" && action !== "resume" && action !== "stop") {
          throw new LocalHttpError(400, "Invalid grant action");
        }
        if (!session.activeGrantId) {
          throw new LocalHttpError(409, "There is no active controller");
        }
        const grant = this.grants.get(session.activeGrantId);
        if (!grant?.live) {
          throw new LocalHttpError(409, "Grant is no longer active");
        }
        if (action === "stop") {
          this.revokeGrant(
            grant.id,
            typeof reason === "string" ? reason : "professor_stopped"
          );
        } else {
          const pauseReason =
            action === "pause"
              ? reason === "local_override"
                ? "local_override"
                : "manual"
              : null;
          grant.status = action === "pause" ? "paused" : "active";
          grant.pauseReason = pauseReason;
          session.controlState = grant.status;
          session.pauseReason = pauseReason;
          this.emitParticipant(grant.participantId, "grant.updated", grant);
          this.emitHost(session.id, "grant.updated", grant);
          this.emitSession(session.id, "session.updated", session);
        }
        response.json({ grant, session });
      })
    );

    application.post(
      "/api/sessions/:sessionId/end",
      this.authorized("professor", (request, response, access) => {
        const session = this.ownedSession(
          routeParam(request.params.sessionId),
          access.sub,
          false
        );
        if (session.status !== "ended") this.endSession(session, "session_ended");
        response.json({ ended: true });
      })
    );

    application.use(
      "/",
      express.static(this.studentRoot, {
        index: "index.html",
        maxAge: "1h",
        immutable: false
      })
    );
    application.use((request, response, next) => {
      if (request.method !== "GET" || request.path.startsWith("/api/")) {
        next();
        return;
      }
      response.setHeader("Cache-Control", "no-store");
      response.sendFile(join(this.studentRoot, "index.html"));
    });
    application.use((_request, response) => {
      response.status(404).json({ error: "Route not found" });
    });
    application.use(
      (
        error: unknown,
        _request: Request,
        response: Response,
        _next: NextFunction
      ) => {
        const status = error instanceof LocalHttpError ? error.status : 500;
        if (status >= 500) console.error("Local Lab server error:", error);
        response.status(status).json({
          error:
            error instanceof Error ? error.message : "Unexpected local server error"
        });
      }
    );
  }

  private configureRealtime(io: SocketServer): void {
    io.use((socket, next) => {
      const token = socket.handshake.auth.token;
      const access = typeof token === "string" ? this.tokens.get(token) : null;
      if (!access) {
        next(new Error("Authentication required"));
        return;
      }
      socket.data.access = access;
      next();
    });

    io.on("connection", (plainSocket) => {
      const socket = plainSocket as AuthorizedSocket;
      const access = socket.data.access;
      if (access.role === "student" && access.participantId) {
        void socket.join(this.participantRoom(access.participantId));
        if (access.sessionId) void socket.join(this.sessionRoom(access.sessionId));
      }

      socket.on(
        "subscribe-session",
        (sessionId: unknown, acknowledge?: (value: unknown) => void) => {
          const session =
            typeof sessionId === "string" ? this.sessions.get(sessionId) : null;
          if (
            access.role !== "professor" ||
            !session ||
            session.professorId !== access.sub ||
            session.status !== "active"
          ) {
            acknowledge?.({ ok: false });
            return;
          }
          socket.data.subscribedSessionId = session.id;
          void socket.join(this.hostRoom(session.id));
          void socket.join(this.sessionRoom(session.id));
          acknowledge?.({ ok: true });
        }
      );

      socket.on(
        "signal",
        (raw: unknown, acknowledge?: (value: unknown) => void) => {
          try {
            if (!raw || typeof raw !== "object") throw new Error("Invalid signal");
            const value = raw as Record<string, unknown>;
            if (
              typeof value.sessionId !== "string" ||
              typeof value.grantId !== "string"
            ) {
              throw new Error("Invalid signal envelope");
            }
            const payload: SignalPayload = signalPayloadSchema.parse(value.payload);
            const grant = this.grants.get(value.grantId);
            if (
              !grant?.live ||
              grant.sessionId !== value.sessionId
            ) {
              throw new Error("Grant is no longer active");
            }
            if (access.role === "professor") {
              const session = this.sessions.get(grant.sessionId);
              if (session?.professorId !== access.sub) {
                throw new Error("Not session owner");
              }
              this.emitParticipant(grant.participantId, "signal", {
                sessionId: grant.sessionId,
                grantId: grant.id,
                payload
              });
            } else {
              if (access.participantId !== grant.participantId) {
                throw new Error("Not active controller");
              }
              this.emitHost(grant.sessionId, "signal", {
                sessionId: grant.sessionId,
                grantId: grant.id,
                payload
              });
            }
            acknowledge?.({ ok: true });
          } catch (error) {
            acknowledge?.({
              ok: false,
              error: error instanceof Error ? error.message : "Signal rejected"
            });
          }
        }
      );

      socket.on("control.input", (raw: unknown) => {
        if (
          access.role !== "student" ||
          !access.sessionId ||
          !access.participantId ||
          !raw ||
          typeof raw !== "object"
        ) {
          return;
        }
        const value = raw as Record<string, unknown>;
        if (value.channel !== "control" && value.channel !== "pointer") return;
        const parsed = controlEventSchema.safeParse(value.event);
        if (!parsed.success) return;
        const event = parsed.data;
        const session = this.sessions.get(access.sessionId);
        const grant = session?.activeGrantId
          ? this.grants.get(session.activeGrantId)
          : null;
        if (
          !grant?.live ||
          grant.id !== event.grantId ||
          event.participantId !== access.participantId ||
          (value.channel === "pointer") !== (event.type === "pointer")
        ) {
          return;
        }
        const now = Date.now();
        const recent = (socket.data.controlEventTimes ?? []).filter(
          (timestamp) => now - timestamp < 1000
        );
        if (recent.length >= 180) return;
        recent.push(now);
        socket.data.controlEventTimes = recent;
        this.emitHost(access.sessionId, "control.input", {
          channel: value.channel,
          event
        });
      });

      socket.on("disconnect", () => {
        if (access.role === "student" && access.participantId) {
          const session = access.sessionId
            ? this.sessions.get(access.sessionId)
            : null;
          if (session?.activeControllerId === access.participantId && session.activeGrantId) {
            this.revokeGrant(session.activeGrantId, "student_disconnected");
          }
        } else if (
          access.role === "professor" &&
          socket.data.subscribedSessionId
        ) {
          const session = this.sessions.get(socket.data.subscribedSessionId);
          if (session?.activeGrantId) {
            this.revokeGrant(session.activeGrantId, "host_disconnected");
          }
        }
      });
    });
  }

  private authorized(
    role: AccessClaims["role"],
    handler: (
      request: Request,
      response: Response,
      access: AccessClaims
    ) => Promise<void> | void
  ) {
    return asyncRoute(async (request, response) => {
      const header = request.headers.authorization;
      if (!header?.startsWith("Bearer ")) {
        throw new LocalHttpError(401, "Authentication required");
      }
      const access = this.tokens.get(header.slice(7));
      if (!access) {
        throw new LocalHttpError(401, "Session expired or invalid");
      }
      if (access.role !== role) {
        throw new LocalHttpError(403, `${role} access required`);
      }
      await handler(request, response, access);
    });
  }

  private ownedSession(
    sessionId: string,
    professorId: string,
    requireActive = true
  ): LocalSession {
    const session = this.sessions.get(sessionId);
    if (
      !session ||
      session.professorId !== professorId ||
      (requireActive && session.status !== "active")
    ) {
      throw new LocalHttpError(404, "Active classroom session not found");
    }
    return session;
  }

  private uniqueRoomCode(): string {
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const candidate = makeRoomCode();
      if (
        ![...this.sessions.values()].some(
          (session) =>
            session.status === "active" && session.roomCode === candidate
        )
      ) {
        return candidate;
      }
    }
    throw new LocalHttpError(503, "Could not allocate a room code");
  }

  private revokeGrant(grantId: string, reason: string): void {
    const grant = this.grants.get(grantId);
    if (!grant?.live) return;
    grant.live = false;
    grant.status = "revoked";
    grant.pauseReason = null;
    grant.revokedAt = new Date().toISOString();
    grant.revokeReason = reason;
    const session = this.sessions.get(grant.sessionId);
    if (session?.activeGrantId === grant.id) {
      session.activeControllerId = null;
      session.activeGrantId = null;
      session.controlState = "revoked";
      session.pauseReason = null;
      this.emitSession(session.id, "session.updated", session);
    }
    this.emitParticipant(grant.participantId, "grant.updated", grant);
    this.emitHost(grant.sessionId, "grant.updated", grant);
  }

  private endSession(session: LocalSession, reason: string): void {
    if (session.activeGrantId) this.revokeGrant(session.activeGrantId, reason);
    session.status = "ended";
    session.endedAt = new Date().toISOString();
    session.activeControllerId = null;
    session.activeGrantId = null;
    session.controlState = "revoked";
    session.pauseReason = null;
    this.emitSession(session.id, "session.ended", { sessionId: session.id });
  }

  private emitHost(sessionId: string, event: string, value: unknown): void {
    this.io?.to(this.hostRoom(sessionId)).emit(event, value);
  }

  private emitParticipant(
    participantId: string,
    event: string,
    value: unknown
  ): void {
    this.io?.to(this.participantRoom(participantId)).emit(event, value);
  }

  private emitSession(sessionId: string, event: string, value: unknown): void {
    this.io?.to(this.sessionRoom(sessionId)).emit(event, value);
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
