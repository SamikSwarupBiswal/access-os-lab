import {
  signalPayloadSchema,
  type ApiAccessRequest,
  type ApiGrant,
  type ApiParticipant,
  type ApiSession,
  type ControlEvent,
  type SignalEnvelope
} from "@access-os/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  apiFetch,
  configurationError,
  realtimeBaseUrl,
  realtimePath,
  realtimeTransports
} from "../lib/api";
import { StudentRtc } from "../lib/student-rtc";

export type StudentStatus =
  | "joining"
  | "ready"
  | "waiting"
  | "cooldown"
  | "denied"
  | "connecting"
  | "granted"
  | "paused"
  | "disconnected"
  | "stopped";

interface JoinedRoom {
  sessionId: string;
  participantId: string;
  professorId: string;
  roomCode: string;
}

interface JoinResponse {
  token: string;
  participant: ApiParticipant;
  session: ApiSession;
  professorId: string;
}

export function useClassroom() {
  const [room, setRoom] = useState<JoinedRoom | null>(null);
  const [status, setStatus] = useState<StudentStatus>(
    configurationError ? "joining" : "ready"
  );
  const [error, setError] = useState<string | null>(configurationError);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const [grant, setGrant] = useState<ApiGrant | null>(null);
  const [controlState, setControlState] = useState<"active" | "paused" | "revoked">(
    "revoked"
  );
  const socket = useRef<Socket | null>(null);
  const token = useRef<string | null>(null);
  const roomRef = useRef<JoinedRoom | null>(null);
  const rtc = useRef<StudentRtc | null>(null);
  const pendingSignals = useRef<SignalEnvelope[]>([]);
  const controlStateRef = useRef(controlState);
  const grantRef = useRef<ApiGrant | null>(null);

  useEffect(() => {
    roomRef.current = room;
  }, [room]);
  useEffect(() => {
    controlStateRef.current = controlState;
  }, [controlState]);
  useEffect(() => {
    grantRef.current = grant;
  }, [grant]);

  const reportError = useCallback((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : String(reason));
  }, []);

  const attachRtc = useCallback(
    (activeGrant: ApiGrant) => {
      const joined = roomRef.current;
      if (!joined || rtc.current?.grantId === activeGrant.id) return;
      rtc.current?.close();
      const peer = new StudentRtc({
        grantId: activeGrant.id,
        participantId: joined.participantId,
        sendSignal: async (payload) => {
          await new Promise<void>((resolve, reject) => {
            socket.current?.emit(
              "signal",
              { sessionId: joined.sessionId, grantId: activeGrant.id, payload },
              (reply: { ok: boolean; error?: string }) =>
                reply?.ok ? resolve() : reject(new Error(reply?.error ?? "Signal rejected"))
            );
          });
        },
        sendRelay: (channel: "control" | "pointer", event: ControlEvent) => {
          if (!socket.current?.connected) return;
          socket.current.emit("control.input", { channel, event });
        },
        onConnectionState: (nextState) => {
          if (nextState === "connected") {
            setStatus(controlStateRef.current === "paused" ? "paused" : "granted");
          }
          if (["failed", "disconnected", "closed"].includes(nextState)) {
            setStatus(
              socket.current?.connected
                ? controlStateRef.current === "paused"
                  ? "paused"
                  : "granted"
                : "disconnected"
            );
          }
        }
      });
      rtc.current = peer;
      for (const envelope of pendingSignals.current.splice(0)) {
        if (envelope.grantId === activeGrant.id) {
          void peer.receiveSignal(envelope.payload).catch(reportError);
        }
      }
      setStatus(controlStateRef.current === "paused" ? "paused" : "granted");
    },
    [reportError]
  );

  const connectRealtime = useCallback(
    (authToken: string, joined: JoinedRoom) => {
      socket.current?.disconnect();
      const nextSocket = io(realtimeBaseUrl, {
        auth: { token: authToken },
        path: realtimePath,
        transports: realtimeTransports
      });
      socket.current = nextSocket;

      nextSocket.on("connect", () => {
        if (grantRef.current) {
          setStatus(controlStateRef.current === "paused" ? "paused" : "granted");
        }
      });
      nextSocket.on("connect_error", (reason) => reportError(reason));
      nextSocket.on("disconnect", () => {
        if (rtc.current) setStatus("disconnected");
      });
      nextSocket.on("request.updated", (next: ApiAccessRequest) => {
        if (next.participantId !== joined.participantId) return;
        if (next.status === "denied") setStatus("denied");
        if (next.status === "expired" && !rtc.current) setStatus("ready");
      });
      nextSocket.on("grant.updated", (next: ApiGrant & { revokeReason?: string }) => {
        if (next.participantId !== joined.participantId) return;
        if (next.status === "revoked") {
          rtc.current?.close();
          rtc.current = null;
          setGrant(null);
          grantRef.current = null;
          setControlState("revoked");
          setStatus(
            next.revokeReason?.includes("disconnect") ? "disconnected" : "stopped"
          );
          return;
        }
        setGrant(next);
        grantRef.current = next;
        setControlState(next.status);
        if (next.status === "paused") {
          rtc.current?.releaseAll();
          setStatus("paused");
        } else {
          attachRtc(next);
        }
      });
      nextSocket.on("session.updated", (next: ApiSession) => {
        setControlState(next.controlState);
        if (next.status === "ended") {
          rtc.current?.close();
          rtc.current = null;
          setStatus("stopped");
        } else if (grantRef.current && next.controlState === "paused") {
          rtc.current?.releaseAll();
          setStatus("paused");
        } else if (grantRef.current && next.controlState === "active") {
          setStatus("granted");
        }
      });
      nextSocket.on("session.ended", () => {
        rtc.current?.close();
        rtc.current = null;
        setStatus("stopped");
      });
      nextSocket.on("signal", (raw: SignalEnvelope) => {
        if (raw.grantId !== grantRef.current?.id && !rtc.current) {
          const parsed = signalPayloadSchema.safeParse(raw.payload);
          if (parsed.success) pendingSignals.current.push({ ...raw, payload: parsed.data });
          return;
        }
        if (raw.grantId !== grantRef.current?.id || !rtc.current) return;
        const parsed = signalPayloadSchema.safeParse(raw.payload);
        if (parsed.success) void rtc.current.receiveSignal(parsed.data).catch(reportError);
      });
    },
    [attachRtc, reportError]
  );

  useEffect(
    () => () => {
      rtc.current?.close();
      socket.current?.disconnect();
    },
    []
  );

  const join = useCallback(
    async (roomCode: string, firstName: string) => {
      setError(null);
      setStatus("joining");
      try {
        const result = await apiFetch<JoinResponse>("/sessions/join", {
          method: "POST",
          body: JSON.stringify({ roomCode, firstName })
        });
        token.current = result.token;
        sessionStorage.setItem("access-os-student-token", result.token);
        const joined: JoinedRoom = {
          sessionId: result.session.id,
          participantId: result.participant.id,
          professorId: result.professorId,
          roomCode: result.session.roomCode
        };
        roomRef.current = joined;
        setRoom(joined);
        setStatus("ready");
        connectRealtime(result.token, joined);
      } catch (reason) {
        reportError(reason);
        setStatus("ready");
      }
    },
    [connectRealtime, reportError]
  );

  const requestAccess = useCallback(async () => {
    const joined = roomRef.current;
    if (!joined || !token.current) return;
    setError(null);
    try {
      const result = await apiFetch<{
        accepted: boolean;
        requestId: string | null;
        retryAfterMs: number;
        expiresAt: string;
      }>(
        `/sessions/${joined.sessionId}/requests`,
        { method: "POST" },
        token.current
      );
      setRetryAt(Date.now() + result.retryAfterMs);
      setStatus(result.accepted ? "waiting" : "cooldown");
    } catch (reason) {
      reportError(reason);
    }
  }, [reportError]);

  return {
    room,
    status,
    error,
    retryAt,
    rtc,
    join,
    requestAccess,
    canControl: status === "granted" && controlState === "active"
  };
}
