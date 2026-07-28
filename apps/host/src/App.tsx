import { useState } from "react";
import { Overlay } from "./components/Overlay";
import {
  CheckIcon,
  LockIcon,
  MonitorIcon,
  PauseIcon,
  PlayIcon,
  ShieldCheckIcon,
  StopIcon,
  UsersIcon,
  XIcon
} from "./components/Icons";
import { useProfessorSession } from "./hooks/use-professor-session";

type ProfessorSession = ReturnType<typeof useProfessorSession>;

function Brand({ context }: { context: string }) {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        <span />
      </span>
      <strong>
        Access <em>OS</em>
      </strong>
      <span className="brand-context">{context}</span>
    </div>
  );
}

function Feedback({ host }: { host: ProfessorSession }) {
  return (
    <>
      {host.notice ? (
        <div className="notice-banner" aria-live="polite">
          {host.notice}
        </div>
      ) : null}
      {host.error ? (
        <div className="error-banner" role="alert">
          {host.error}
        </div>
      ) : null}
    </>
  );
}

function AuthView({ host }: { host: ProfessorSession }) {
  const [professorName, setProfessorName] = useState("Prof. ");
  const [accessCode, setAccessCode] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [startingLocal, setStartingLocal] = useState(false);

  return (
    <main className="auth-shell">
      <header className="app-bar">
        <Brand context="Professor host" />
      </header>

      <div className="auth-body">
        <section className="auth-story" aria-labelledby="auth-heading">
          <h1 id="auth-heading">
            Hand over control.
            <br />
            Take it back instantly.
          </h1>
          <p className="auth-lede">
            One approved student at a time. Any movement on your keyboard or mouse
            pauses them immediately.
          </p>

          <ol className="principle-list">
            <li>
              <span>1</span>
              <div>
                <strong>You’re always in control</strong>
                <p>Your keyboard and mouse input pauses the student instantly.</p>
              </div>
            </li>
            <li>
              <span>2</span>
              <div>
                <strong>One student at a time</strong>
                <p>Only one approved student can control the laptop.</p>
              </div>
            </li>
            <li>
              <span>3</span>
              <div>
                <strong>Private and secure</strong>
                <p>Access is tied to this professor session and device.</p>
              </div>
            </li>
          </ol>
        </section>

        <form
          className="auth-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (signingIn) return;
            setSigningIn(true);
            try {
              await host.signIn(professorName, accessCode);
            } finally {
              setSigningIn(false);
            }
          }}
        >
          <div className="form-heading">
            <h2>Professor access</h2>
            <p>Use the private access code supplied by your lab administrator.</p>
          </div>

          <div className="field">
            <label htmlFor="professor-name">Professor name</label>
            <input
              id="professor-name"
              type="text"
              value={professorName}
              onChange={(event) => setProfessorName(event.target.value.slice(0, 80))}
              placeholder="Prof. Sharma"
              autoComplete="name"
              minLength={2}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="professor-code">Professor access code</label>
            <input
              id="professor-code"
              type="password"
              value={accessCode}
              onChange={(event) => setAccessCode(event.target.value)}
              placeholder="Private class code"
              required
              minLength={8}
              autoComplete="current-password"
            />
          </div>

          <button className="button button-primary button-wide" disabled={signingIn}>
            {signingIn ? (
              <>
                <span className="button-spinner" aria-hidden="true" />
                Signing in…
              </>
            ) : (
              "Sign in"
            )}
          </button>

          <div className="form-privacy">
            <LockIcon />
            Private to this device
          </div>

          <div className="auth-divider">
            <span>or</span>
          </div>

          <div className="local-lab-option">
            <div>
              <strong>Netlify blocked?</strong>
              <p>Serve the student page directly over this lab’s Ethernet network.</p>
            </div>
            <button
              className="button button-quiet button-wide"
              type="button"
              disabled={startingLocal || signingIn || professorName.trim().length < 2}
              onClick={async () => {
                if (startingLocal) return;
                setStartingLocal(true);
                try {
                  await host.startLocalLab(professorName);
                } finally {
                  setStartingLocal(false);
                }
              }}
            >
              {startingLocal ? (
                <>
                  <span className="button-spinner button-spinner-dark" aria-hidden="true" />
                  Starting Local Lab…
                </>
              ) : (
                "Start Local Lab over Ethernet"
              )}
            </button>
          </div>
        </form>
      </div>

      <footer className="auth-safety">
        <ShieldCheckIcon />
        <strong>Professor input always wins.</strong>
      </footer>
      <Feedback host={host} />
    </main>
  );
}

function StartView({ host }: { host: ProfessorSession }) {
  const [startingLocal, setStartingLocal] = useState(false);

  return (
    <main className="start-shell">
      <header className="app-bar">
        <Brand context="Professor host" />
        <button className="button button-quiet" onClick={() => void host.signOut()}>
          Sign out
        </button>
      </header>

      <section className="start-content" aria-labelledby="start-heading">
        <div className="start-icon">
          <UsersIcon />
        </div>
        <p className="section-label">
          {host.localLab ? "Ethernet lab ready" : "Signed in and ready"}
        </p>
        <h1 id="start-heading">Start a classroom session</h1>
        <p>
          {host.localLab
            ? `Students will open ${host.studentUrl.replace(/^https?:\/\//, "")} while connected to the same lab network.`
            : "We’ll create a new room code, close previous sessions, and make the student request queue available."}
        </p>
        <div className="start-actions">
          <button className="button button-primary button-large" onClick={() => void host.createSession()}>
            Start class
          </button>
          {!host.localLab ? (
            <>
              <span>or</span>
              <button
                className="button button-outline-primary button-large"
                disabled={startingLocal}
                onClick={async () => {
                  if (startingLocal) return;
                  setStartingLocal(true);
                  try {
                    await host.switchToLocalLab();
                  } finally {
                    setStartingLocal(false);
                  }
                }}
              >
                {startingLocal ? (
                  <>
                    <span className="button-spinner button-spinner-dark" aria-hidden="true" />
                    Preparing Ethernet room…
                  </>
                ) : (
                  "Start Local Lab over Ethernet"
                )}
              </button>
            </>
          ) : null}
        </div>
      </section>

      <footer className="auth-safety">
        <ShieldCheckIcon />
        <strong>
          {host.localLab
            ? "Keep this app open and allow it on private networks."
            : "Professor input always wins."}
        </strong>
      </footer>
      <Feedback host={host} />
    </main>
  );
}

function ProfessorConsole({ host }: { host: ProfessorSession }) {
  const activeRequests = host.requests.filter((request) => !host.dismissed.has(request.id));
  const paused = host.safetySnapshot.status === "paused";
  const pauseIsManual = host.safetySnapshot.pauseReasons.includes("manual");
  const [switchingToLocal, setSwitchingToLocal] = useState(false);

  return (
    <main className="console-shell">
      <header className="app-bar console-app-bar">
        <Brand context="Professor console" />
        <div className="bridge-status">
          <ShieldCheckIcon />
          <span>
            Input safety bridge
            <strong>Active</strong>
          </span>
        </div>
        <button className="button button-danger-quiet" onClick={() => void host.endSession()}>
          End class
        </button>
      </header>

      <section className="room-band" aria-label="Active classroom room">
        <div className="room-identity">
          <span>Room</span>
          <strong>{host.classSession?.roomCode}</strong>
        </div>
        <div className="room-instructions">
          <UsersIcon />
          <span>
            Students join at
            <strong>{host.studentUrl.replace(/^https?:\/\//, "")}</strong>
          </span>
          <div className="room-mode-action">
            {host.localLab ? (
              <span className="ethernet-state">
                <i />
                Ethernet active
              </span>
            ) : (
              <button
                className="button button-outline-primary"
                disabled={switchingToLocal}
                title="Ends this online room and creates a new room on the lab Ethernet network"
                onClick={async () => {
                  if (switchingToLocal) return;
                  setSwitchingToLocal(true);
                  try {
                    await host.switchToLocalLab();
                  } finally {
                    setSwitchingToLocal(false);
                  }
                }}
              >
                {switchingToLocal ? (
                  <>
                    <span className="button-spinner button-spinner-dark" aria-hidden="true" />
                    Preparing…
                  </>
                ) : (
                  "Switch to Ethernet"
                )}
              </button>
            )}
          </div>
        </div>
        <div className="room-summary">
          <span>
            <strong>{activeRequests.length}</strong>
            waiting
          </span>
          <span>
            <strong>{host.controller ? 1 : 0}</strong>
            controlling
          </span>
        </div>
      </section>

      <section className="console-workspace">
        <article className={`control-panel ${host.controller ? "has-controller" : ""}`}>
          <header className="panel-header">
            <div>
              <span className="section-label">Current control</span>
              <h2>{host.controller ? `${host.controller.firstName} has control` : "No active controller"}</h2>
            </div>
            <span className={`state-label ${host.controller ? (paused ? "is-paused" : "is-live") : ""}`}>
              <i />
              {host.controller ? (paused ? "Paused" : host.connectionState) : "Idle"}
            </span>
          </header>

          {host.controller ? (
            <div className="controller-content">
              <div className="controller-person">
                <span className="controller-avatar">
                  {host.controller.firstName.slice(0, 2).toUpperCase()}
                </span>
                <div>
                  <strong>{host.controller.firstName}</strong>
                  <span>Keyboard + mouse</span>
                </div>
              </div>
              <p className="controller-description">
                {paused
                  ? pauseIsManual
                    ? "Student input is blocked until you resume."
                    : "Your input paused the student. The quiet-period safety timer is active."
                  : `${host.controller.firstName} can control the keyboard and mouse. Your input will pause them immediately.`}
              </p>
              <div className="controller-actions">
                {paused ? (
                  <button className="button button-primary" onClick={() => void host.resume()}>
                    <PlayIcon />
                    Resume now
                  </button>
                ) : (
                  <button className="button button-primary" onClick={() => void host.pause()}>
                    <PauseIcon />
                    Pause
                  </button>
                )}
                <button className="button button-danger" onClick={() => void host.stopControl()}>
                  <StopIcon />
                  Stop access
                </button>
              </div>
            </div>
          ) : (
            <div className="control-empty">
              <span className="empty-icon">
                <MonitorIcon />
              </span>
              <strong>Ready for a request</strong>
              <p>Allow a student from the queue. Your own input always has priority.</p>
            </div>
          )}
        </article>

        <article className="queue-panel">
          <header className="panel-header queue-header">
            <div>
              <span className="section-label">Requests</span>
              <h2>Request queue</h2>
            </div>
            <span className="queue-count">{activeRequests.length} waiting</span>
          </header>

          <div className="request-table">
            <div className="request-table-head" aria-hidden="true">
              <span>Student</span>
              <span>Access</span>
              <span>Actions</span>
            </div>
            {activeRequests.length === 0 ? (
              <div className="queue-empty">
                <CheckIcon />
                <strong>You’re all caught up</strong>
                <p>New requests will appear here and in the desktop overlay.</p>
              </div>
            ) : (
              activeRequests.map((request) => (
                <div className="request-row" key={request.id}>
                  <div className="request-person">
                    <span>{request.firstName.slice(0, 2).toUpperCase()}</span>
                    <strong>{request.firstName}</strong>
                  </div>
                  <span className="request-access">Keyboard + mouse</span>
                  <div className="request-actions">
                    <button
                      className="button button-outline-primary"
                      onClick={() => void host.decideRequest(request.id, "allow")}
                    >
                      <CheckIcon />
                      Allow
                    </button>
                    <button
                      className="button button-danger-quiet"
                      onClick={() => void host.decideRequest(request.id, "deny")}
                    >
                      Deny
                    </button>
                    <button
                      className="icon-button"
                      aria-label={`Dismiss ${request.firstName}'s request`}
                      onClick={() => host.dismiss(request.id)}
                    >
                      <XIcon />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </article>
      </section>

      <footer className="safety-rail">
        <ShieldCheckIcon />
        <strong>Professor input always wins</strong>
        <span>Any keyboard or mouse input pauses student control immediately.</span>
        <span>Explicit Resume is instant.</span>
      </footer>
      <Feedback host={host} />
    </main>
  );
}

function Dashboard() {
  const host = useProfessorSession();

  if (host.loading) {
    return (
      <main className="loading-screen" role="status">
        <span className="brand-mark large" aria-hidden="true">
          <span />
        </span>
        <div className="loader" />
        <strong>Opening Access OS…</strong>
      </main>
    );
  }

  if (!host.authSession) return <AuthView host={host} />;
  if (!host.classSession) return <StartView host={host} />;
  return <ProfessorConsole host={host} />;
}

function VisualPreview({ view }: { view: "auth" | "start" | "console" }) {
  const noop = async () => undefined;
  const host = {
    authSession: view === "auth" ? null : { id: "preview-professor", name: "Prof. Sharma" },
    classSession:
      view === "console"
        ? {
            id: "preview-session",
            roomCode: "A7K9Q2",
            activeGrantId: "preview-grant"
          }
        : null,
    requests:
      view === "console"
        ? [
            {
              id: "request-1",
              participantId: "participant-1",
              firstName: "Maya",
              userId: "student-1",
              expiresAt: new Date(Date.now() + 60_000).toISOString()
            },
            {
              id: "request-2",
              participantId: "participant-2",
              firstName: "Arjun",
              userId: "student-2",
              expiresAt: new Date(Date.now() + 60_000).toISOString()
            }
          ]
        : [],
    dismissed: new Set<string>(),
    controller:
      view === "console"
        ? {
            grantId: "preview-grant",
            participantId: "participant-3",
            firstName: "Nila",
            userId: "student-3"
          }
        : null,
    safetySnapshot: {
      grantId: view === "console" ? "preview-grant" : null,
      participantId: view === "console" ? "participant-3" : null,
      status: view === "console" ? "active" : "idle",
      pauseReasons: [],
      lastLocalInputAt: null
    },
    connectionState: view === "console" ? "connected" : "idle",
    error: null,
    notice: null,
    loading: false,
    localLab: null,
    studentUrl: "https://access-os-lab-student.netlify.app",
    signIn: noop,
    startLocalLab: noop,
    switchToLocalLab: noop,
    signOut: noop,
    createSession: noop,
    endSession: noop,
    decideRequest: noop,
    dismiss: () => undefined,
    pause: noop,
    resume: noop,
    stopControl: noop
  } as unknown as ProfessorSession;

  if (view === "auth") return <AuthView host={host} />;
  if (view === "start") return <StartView host={host} />;
  return <ProfessorConsole host={host} />;
}

export default function App() {
  const query = new URLSearchParams(window.location.search);
  if (query.has("overlay")) return <Overlay />;

  const preview = query.get("preview");
  if (
    import.meta.env.DEV &&
    (preview === "auth" || preview === "start" || preview === "console")
  ) {
    return <VisualPreview view={preview} />;
  }

  return <Dashboard />;
}
