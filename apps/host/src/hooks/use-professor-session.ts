import {
  GrantSafetyController,
  signalPayloadSchema,
  type ApiAccessRequest,
  type ApiGrant,
  type ApiSession,
  type ControlEvent,
  type SafetySnapshot,
  type SignalEnvelope,
  type SignalPayload
} from "@access-os/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type {
  LocalLabInfo,
  OverlayCommand,
  OverlayState
} from "../../electron/types";
import { HostRtc } from "../lib/host-rtc";
import {
  apiFetch,
  configurationError,
  getRealtimeEndpoint,
  setApiBaseUrl
} from "../lib/api";
import { InputValidator } from "../lib/input-validator";

interface Professor {
  id: string;
  name: string;
}

interface PendingRequest {
  id: string;
  participantId: string;
  firstName: string;
  userId: string;
  expiresAt: string;
}

interface Controller {
  grantId: string;
  participantId: string;
  firstName: string;
  userId: string;
}

const TOKEN_KEY = "access-os-professor-token";
const USER_KEY = "access-os-professor-user";
const idleSnapshot: SafetySnapshot = {
  grantId: null,
  participantId: null,
  status: "idle",
  pauseReasons: [],
  lastLocalInputAt: null
};

export function useProfessorSession() {
  const [authSession, setAuthSession] = useState<Professor | null>(null);
  const [classSession, setClassSession] = useState<ApiSession | null>(null);
  const [requests, setRequests] = useState<PendingRequest[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [controller, setController] = useState<Controller | null>(null);
  const [safetySnapshot, setSafetySnapshot] = useState<SafetySnapshot>(idleSnapshot);
  const [connectionState, setConnectionState] =
    useState<RTCPeerConnectionState | "idle">("idle");
  const [error, setError] = useState<string | null>(configurationError);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [localLab, setLocalLab] = useState<LocalLabInfo | null>(null);

  const socket = useRef<Socket | null>(null);
  const token = useRef<string | null>(localStorage.getItem(TOKEN_KEY));
  const rtc = useRef<HostRtc | null>(null);
  const safety = useRef(new GrantSafetyController(3000));
  const validator = useRef(new InputValidator());
  const classRef = useRef<ApiSession | null>(null);
  const controllerRef = useRef<Controller | null>(null);
  const stopping = useRef(false);
  const grantStateQueue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    classRef.current = classSession;
  }, [classSession]);
  useEffect(() => {
    controllerRef.current = controller;
  }, [controller]);

  const reportError = useCallback((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : String(reason));
  }, []);

  const releaseInput = useCallback(() => {
    void window.accessOS.releaseAll().catch(reportError);
  }, [reportError]);

  const closeLocalGrant = useCallback(() => {
    rtc.current?.close();
    rtc.current = null;
    releaseInput();
    safety.current.stop();
    safety.current.reset();
    setSafetySnapshot(idleSnapshot);
    setController(null);
    controllerRef.current = null;
    setConnectionState("idle");
  }, [releaseInput]);

  const loadPendingRequests = useCallback(async (sessionId: string) => {
    if (!token.current) return;
    try {
      const result = await apiFetch<{ requests: ApiAccessRequest[] }>(
        `/sessions/${sessionId}/requests`,
        {},
        token.current
      );
      setRequests(
        result.requests.map((item) => ({
          id: item.id,
          participantId: item.participantId,
          firstName: item.firstName ?? "Student",
          userId: item.userId ?? "",
          expiresAt: item.expiresAt
        }))
      );
    } catch (reason) {
      reportError(reason);
    }
  }, [reportError]);

  const publishGrantState = useCallback(
    (action: "pause" | "resume" | "stop", reason?: string) => {
      const operation = grantStateQueue.current
        .catch(() => undefined)
        .then(async () => {
          const active = classRef.current;
          if (!active || !token.current) return;
          try {
            const result = await apiFetch<{ session: ApiSession | null }>(
              `/sessions/${active.id}/grant-state`,
              {
                method: "POST",
                body: JSON.stringify({ action, reason })
              },
              token.current
            );
            if (result.session) setClassSession(result.session);
          } catch (cause) {
            reportError(cause);
          }
        });
      grantStateQueue.current = operation.then(() => undefined, () => undefined);
      return operation;
    },
    [reportError]
  );

  const stopControl = useCallback(
    async (reason = "professor_stopped") => {
      if (!controllerRef.current || stopping.current) return;
      stopping.current = true;
      await publishGrantState("stop", reason);
      closeLocalGrant();
      stopping.current = false;
    },
    [closeLocalGrant, publishGrantState]
  );

  const sendSignal = useCallback(
    async (activeController: Controller, payload: SignalPayload) => {
      const active = classRef.current;
      if (!active || !socket.current) return;
      await new Promise<void>((resolve, reject) => {
        socket.current!.emit(
          "signal",
          {
            sessionId: active.id,
            grantId: activeController.grantId,
            payload
          },
          (reply: { ok: boolean; error?: string }) =>
            reply?.ok ? resolve() : reject(new Error(reply?.error ?? "Signal rejected"))
        );
      });
    },
    []
  );

  const startController = useCallback(
    async (activeGrant: ApiGrant) => {
      const next: Controller = {
        grantId: activeGrant.id,
        participantId: activeGrant.participantId,
        firstName: activeGrant.firstName ?? "Student",
        userId: activeGrant.userId ?? ""
      };
      rtc.current?.close();
      releaseInput();
      safety.current.start(next.grantId, next.participantId);
      setSafetySnapshot(safety.current.snapshot());
      setController(next);
      controllerRef.current = next;
      validator.current = new InputValidator();
      stopping.current = false;

      const handleInput = (
        channel: "control" | "pointer",
        raw: string
      ) => {
        const current = controllerRef.current;
        if (!current || current.grantId !== next.grantId) return;
        const event = validator.current.validate(
          channel,
          raw,
          next.grantId,
          next.participantId
        );
        if (!event || event.type === "heartbeat") return;
        if (event.type === "releaseAll") {
          releaseInput();
          return;
        }
        if (!safety.current.canInject()) return;
        void window.accessOS.inject(event).catch(reportError);
      };

      const peer = new HostRtc({
        sendSignal: (payload) => sendSignal(next, payload),
        onMessage: handleInput,
        onDisconnected: () => {
          setConnectionState(socket.current?.connected ? "connected" : "disconnected");
        },
        onState: (state) => {
          setConnectionState(
            ["failed", "disconnected", "closed"].includes(state) &&
              socket.current?.connected
              ? "connected"
              : state
          );
        }
      });
      rtc.current = peer;
      socket.current?.off("control.input");
      socket.current?.on(
        "control.input",
        (raw: { channel?: unknown; event?: ControlEvent }) => {
          if (raw?.channel !== "control" && raw?.channel !== "pointer") return;
          setConnectionState("connected");
          handleInput(raw.channel, JSON.stringify(raw.event));
        }
      );
      await peer.createOffer();
    },
    [releaseInput, reportError, sendSignal]
  );

  const connectRealtime = useCallback(
    (authToken: string, activeSession: ApiSession) => {
      socket.current?.disconnect();
      const realtime = getRealtimeEndpoint();
      const nextSocket = io(realtime.baseUrl, {
        auth: { token: authToken },
        path: realtime.path,
        transports: ["websocket", "polling"]
      });
      socket.current = nextSocket;

      nextSocket.on("connect", () => {
        nextSocket.emit("subscribe-session", activeSession.id);
        void loadPendingRequests(activeSession.id);
      });
      nextSocket.on("connect_error", reportError);
      nextSocket.on("request.created", (item: ApiAccessRequest) => {
        setRequests((current) => {
          if (current.some((entry) => entry.id === item.id)) return current;
          return [
            {
              id: item.id,
              participantId: item.participantId,
              firstName: item.firstName ?? "Student",
              userId: item.userId ?? "",
              expiresAt: item.expiresAt
            },
            ...current
          ];
        });
      });
      nextSocket.on("request.updated", (item: ApiAccessRequest) => {
        if (item.status !== "pending") {
          setRequests((current) => current.filter((entry) => entry.id !== item.id));
        }
      });
      nextSocket.on("session.updated", (next: ApiSession) => {
        setClassSession(next);
        if (!next.activeGrantId && controllerRef.current) closeLocalGrant();
      });
      nextSocket.on("session.ended", () => {
        closeLocalGrant();
        setClassSession(null);
        setRequests([]);
      });
      nextSocket.on("grant.updated", (next: ApiGrant) => {
        if (
          next.status === "revoked" &&
          controllerRef.current?.grantId === next.id
        ) closeLocalGrant();
      });
      nextSocket.on("signal", (raw: SignalEnvelope) => {
        if (raw.grantId !== controllerRef.current?.grantId || !rtc.current) return;
        const parsed = signalPayloadSchema.safeParse(raw.payload);
        if (parsed.success) void rtc.current.receiveSignal(parsed.data).catch(reportError);
      });
    },
    [closeLocalGrant, loadPendingRequests, reportError]
  );

  const establishSession = useCallback(
    (next: ApiSession | null) => {
      socket.current?.disconnect();
      socket.current = null;
      setClassSession(next);
      if (next && token.current) connectRealtime(token.current, next);
    },
    [connectRealtime]
  );

  const finishAuthentication = useCallback(
    async (opaqueToken: string) => {
      try {
        const result = await apiFetch<{ token: string; user: Professor }>(
          "/auth/exchange",
          { method: "POST", body: JSON.stringify({ token: opaqueToken }) }
        );
        token.current = result.token;
        localStorage.setItem(TOKEN_KEY, result.token);
        localStorage.setItem(USER_KEY, JSON.stringify(result.user));
        setAuthSession(result.user);
        setNotice(null);
        const current = await apiFetch<{ session: ApiSession | null }>(
          "/sessions/current",
          {},
          result.token
        );
        establishSession(current.session);
      } catch (reason) {
        reportError(reason);
      } finally {
        setLoading(false);
      }
    },
    [establishSession, reportError]
  );

  useEffect(() => {
    const removeCallback = window.accessOS.onAuthCallback((url) => {
      const opaqueToken = new URL(url).searchParams.get("token");
      if (!opaqueToken) {
        setError("The sign-in link did not include an authentication token.");
        return;
      }
      void finishAuthentication(opaqueToken);
    });

    let cancelled = false;
    const restore = async (): Promise<void> => {
      try {
        const activeLocalLab = await window.accessOS.getLocalLabStatus();
        if (activeLocalLab) {
          setApiBaseUrl(activeLocalLab.apiBaseUrl);
          token.current = activeLocalLab.professorToken;
          if (!cancelled) {
            setLocalLab(activeLocalLab);
            setAuthSession(activeLocalLab.professor);
          }
          const current = await apiFetch<{ session: ApiSession | null }>(
            "/sessions/current",
            {},
            activeLocalLab.professorToken
          );
          if (!cancelled) establishSession(current.session);
          return;
        }

        setApiBaseUrl();
        const storedToken = token.current;
        const storedUser = localStorage.getItem(USER_KEY);
        if (!storedToken || !storedUser || configurationError) return;
        const user = JSON.parse(storedUser) as Professor;
        if (!cancelled) setAuthSession(user);
        const current = await apiFetch<{ session: ApiSession | null }>(
          "/sessions/current",
          {},
          storedToken
        );
        if (!cancelled) establishSession(current.session);
      } catch (reason) {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        token.current = null;
        setAuthSession(null);
        setLocalLab(null);
        setApiBaseUrl();
        reportError(reason);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void restore();

    return () => {
      cancelled = true;
      removeCallback();
      socket.current?.disconnect();
      rtc.current?.close();
    };
  }, [establishSession, finishAuthentication, reportError]);

  useEffect(() => {
    const remove = window.accessOS.onLocalInput(() => {
      const wasActive = safety.current.canInject();
      const effects = safety.current.onLocalInput(performance.now());
      if (effects.some((effect) => effect.type === "releaseInput")) releaseInput();
      setSafetySnapshot(safety.current.snapshot());
      if (wasActive) void publishGrantState("pause", "local_override");
    });
    const timer = window.setInterval(() => {
      const effects = safety.current.tick(performance.now());
      if (effects.some((effect) => effect.type === "stateChanged")) {
        setSafetySnapshot(safety.current.snapshot());
        if (safety.current.canInject()) void publishGrantState("resume");
      }
    }, 50);
    return () => {
      remove();
      window.clearInterval(timer);
    };
  }, [publishGrantState, releaseInput]);

  useEffect(
    () =>
      window.accessOS.onDashboardMinimized(() => {
        const effects = safety.current.beginTrustedWindowAction(performance.now());
        if (effects.some((effect) => effect.type === "stateChanged")) {
          setSafetySnapshot(safety.current.snapshot());
          if (safety.current.canInject()) void publishGrantState("resume");
        }
      }),
    [publishGrantState]
  );

  const decideRequest = useCallback(
    async (requestId: string, decision: "allow" | "deny") => {
      if (!token.current) return;
      try {
        const result = await apiFetch<{ grant: ApiGrant | null }>(
          `/requests/${requestId}/decision`,
          {
            method: "POST",
            body: JSON.stringify({ decision })
          },
          token.current
        );
        setRequests((current) => current.filter((item) => item.id !== requestId));
        if (result.grant) await startController(result.grant);
      } catch (reason) {
        reportError(reason);
      }
    },
    [reportError, startController]
  );

  const pause = useCallback(async () => {
    const effects = safety.current.pauseManual();
    if (effects.some((effect) => effect.type === "releaseInput")) releaseInput();
    setSafetySnapshot(safety.current.snapshot());
    await publishGrantState("pause", "manual");
  }, [publishGrantState, releaseInput]);

  const resume = useCallback(async () => {
    safety.current.resumeExplicitly();
    setSafetySnapshot(safety.current.snapshot());
    if (safety.current.canInject()) await publishGrantState("resume");
  }, [publishGrantState]);

  const dismiss = useCallback((requestId: string) => {
    setDismissed((current) => new Set(current).add(requestId));
  }, []);

  useEffect(() => {
    const handle = (command: OverlayCommand) => {
      if (command.type === "allow") void decideRequest(command.requestId, "allow");
      if (command.type === "deny") void decideRequest(command.requestId, "deny");
      if (command.type === "dismiss") dismiss(command.requestId);
      if (command.type === "pause") void pause();
      if (command.type === "resume") void resume();
      if (command.type === "stop") void stopControl();
    };
    return window.accessOS.onOverlayCommand(handle);
  }, [decideRequest, dismiss, pause, resume, stopControl]);

  useEffect(() => {
    const visibleRequests = requests
      .filter((request) => !dismissed.has(request.id))
      .map((request) => ({
        id: request.id,
        firstName: request.firstName,
        expiresAt: request.expiresAt
      }));
    const overlayState: OverlayState = {
      controllerName: controller?.firstName ?? null,
      controlStatus: controller
        ? safetySnapshot.status === "paused"
          ? "paused"
          : connectionState === "connected"
            ? "active"
            : "connecting"
        : "stopped",
      pauseReason: safetySnapshot.pauseReasons.includes("manual")
        ? "manual"
        : safetySnapshot.pauseReasons.includes("localOverride")
          ? "localOverride"
          : null,
      requests: visibleRequests
    };
    window.accessOS.updateOverlay(overlayState);
  }, [connectionState, controller, dismissed, requests, safetySnapshot]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setRequests((current) =>
        current.filter((request) => new Date(request.expiresAt).getTime() > now)
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const signIn = useCallback(async (name: string, accessCode: string) => {
    setError(null);
    setNotice(null);
    try {
      const result = await apiFetch<{ token: string; user: Professor }>(
        "/auth/access-code",
        {
          method: "POST",
          body: JSON.stringify({ name, accessCode })
        }
      );
      token.current = result.token;
      localStorage.setItem(TOKEN_KEY, result.token);
      localStorage.setItem(USER_KEY, JSON.stringify(result.user));
      setAuthSession(result.user);
      const current = await apiFetch<{ session: ApiSession | null }>(
        "/sessions/current",
        {},
        result.token
      );
      establishSession(current.session);
    } catch (reason) {
      reportError(reason);
    }
  }, [establishSession, reportError]);

  const startLocalLab = useCallback(
    async (name: string) => {
      setError(null);
      setNotice(null);
      try {
        const active = await window.accessOS.startLocalLab(name);
        setApiBaseUrl(active.apiBaseUrl);
        token.current = active.professorToken;
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        setLocalLab(active);
        setAuthSession(active.professor);
        establishSession(null);
        setNotice(
          `Local Lab is available at ${active.studentUrl}. Allow Access OS on private networks if Windows asks.`
        );
      } catch (reason) {
        setApiBaseUrl();
        reportError(reason);
      }
    },
    [establishSession, reportError]
  );

  const switchToLocalLab = useCallback(async () => {
    if (localLab || !authSession || !token.current) return;
    setError(null);
    setNotice("Preparing the Ethernet classroom…");

    const cloudSession = classRef.current;
    const cloudToken = token.current;
    let local: LocalLabInfo | null = null;
    try {
      local = await window.accessOS.startLocalLab(authSession.name);
      setApiBaseUrl(local.apiBaseUrl);
      const created = await apiFetch<{ session: ApiSession }>(
        "/sessions",
        { method: "POST" },
        local.professorToken
      );

      setApiBaseUrl();
      if (cloudSession) {
        await apiFetch(
          `/sessions/${cloudSession.id}/end`,
          {
            method: "POST",
            signal: AbortSignal.timeout(3000)
          },
          cloudToken
        ).catch(() => undefined);
      }

      closeLocalGrant();
      socket.current?.disconnect();
      socket.current = null;
      setRequests([]);
      setDismissed(new Set());
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      setApiBaseUrl(local.apiBaseUrl);
      token.current = local.professorToken;
      setLocalLab(local);
      setAuthSession(local.professor);
      establishSession(created.session);
      setNotice(
        `Ethernet room ${created.session.roomCode} is ready at ${local.studentUrl}.`
      );
    } catch (reason) {
      if (local) await window.accessOS.stopLocalLab().catch(() => undefined);
      setApiBaseUrl();
      token.current = cloudToken;
      setNotice(null);
      reportError(reason);
    }
  }, [
    authSession,
    closeLocalGrant,
    establishSession,
    localLab,
    reportError
  ]);

  const signOut = useCallback(async () => {
    const active = classRef.current;
    if (active && token.current) {
      await apiFetch(`/sessions/${active.id}/end`, { method: "POST" }, token.current).catch(
        reportError
      );
    }
    closeLocalGrant();
    socket.current?.disconnect();
    socket.current = null;
    setClassSession(null);
    setRequests([]);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    token.current = null;
    setAuthSession(null);
    if (localLab) {
      await window.accessOS.stopLocalLab().catch(reportError);
      setLocalLab(null);
      setApiBaseUrl();
    }
  }, [closeLocalGrant, localLab, reportError]);

  const createSession = useCallback(async () => {
    if (!token.current) return;
    setError(null);
    try {
      const result = await apiFetch<{ session: ApiSession }>(
        "/sessions",
        { method: "POST" },
        token.current
      );
      establishSession(result.session);
    } catch (reason) {
      reportError(reason);
    }
  }, [establishSession, reportError]);

  const endSession = useCallback(async () => {
    const active = classRef.current;
    if (!active || !token.current) return;
    try {
      await apiFetch(
        `/sessions/${active.id}/end`,
        { method: "POST" },
        token.current
      );
      closeLocalGrant();
      socket.current?.disconnect();
      socket.current = null;
      setClassSession(null);
      setRequests([]);
      setDismissed(new Set());
    } catch (reason) {
      reportError(reason);
    }
  }, [closeLocalGrant, reportError]);

  return {
    authSession,
    classSession,
    requests,
    dismissed,
    controller,
    safetySnapshot,
    connectionState,
    error,
    notice,
    loading,
    localLab,
    studentUrl:
      localLab?.studentUrl ??
      ((import.meta.env.VITE_STUDENT_APP_URL as string | undefined) ??
        "https://access-os-lab-student.netlify.app"),
    signIn,
    startLocalLab,
    switchToLocalLab,
    signOut,
    createSession,
    endSession,
    decideRequest,
    dismiss,
    pause,
    resume,
    stopControl
  };
}
