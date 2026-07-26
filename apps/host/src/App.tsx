import { useState } from "react";
import { Overlay } from "./components/Overlay";
import { useProfessorSession } from "./hooks/use-professor-session";

function Dashboard() {
  const host = useProfessorSession();
  const [professorName, setProfessorName] = useState("Prof. ");
  const [accessCode, setAccessCode] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const studentUrl =
    (import.meta.env.VITE_STUDENT_APP_URL as string | undefined) ??
    "https://access-os-lab-student.netlify.app";

  if (host.loading) {
    return <main className="center-screen"><div className="loader" />Starting secure host…</main>;
  }

  if (!host.authSession) {
    return (
      <main className="auth-layout">
        <section className="auth-intro">
          <div className="host-logo">AO</div>
          <span className="eyebrow">Professor host</span>
          <h1>Hand over control.<br />Take it back instantly.</h1>
          <p>
            One approved student at a time. Any movement on your own keyboard or mouse
            pauses them immediately.
          </p>
        </section>
        <form
          className="auth-card"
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
          <span className="eyebrow">SECURE SIGN IN</span>
          <h2>Professor access</h2>
          <p>Enter the private access code supplied by the lab administrator.</p>
          <label>
            Professor name
            <input
              type="text"
              value={professorName}
              onChange={(event) => setProfessorName(event.target.value.slice(0, 80))}
              placeholder="Prof. Sharma"
              autoComplete="name"
              minLength={2}
              required
            />
          </label>
          <label>
            Professor access code
            <input
              type="password"
              value={accessCode}
              onChange={(event) => setAccessCode(event.target.value)}
              placeholder="Private class code"
              required
              minLength={8}
              autoComplete="current-password"
            />
          </label>
          <button className="primary" disabled={signingIn}>
            {signingIn ? "Signing in\u2026" : "Sign in"}
          </button>
        </form>
        {host.notice && <div className="notice-banner">{host.notice}</div>}
        {host.error && <div className="error-banner">{host.error}</div>}
      </main>
    );
  }

  if (!host.classSession) {
    return (
      <main className="center-screen start-screen">
        <div className="host-logo large">AO</div>
        <span className="eyebrow">READY TO HOST</span>
        <h1>Start a classroom session</h1>
        <p>A new room code will be generated and previous sessions will be closed.</p>
        <button className="primary compact" onClick={() => void host.createSession()}>
          Start class
        </button>
        <button className="text-button" onClick={() => void host.signOut()}>Sign out</button>
        {host.error && <div className="error-banner">{host.error}</div>}
      </main>
    );
  }

  const activeRequests = host.requests.filter((request) => !host.dismissed.has(request.id));
  const paused = host.safetySnapshot.status === "paused";

  return (
    <main className="dashboard">
      <header className="dashboard-header">
        <div className="brand-row">
          <div className="host-logo small">AO</div>
          <div><strong>Access OS</strong><span>Professor console</span></div>
        </div>
        <div className="host-health"><i /> Input safety bridge active</div>
        <button className="end-class" onClick={() => void host.endSession()}>End class</button>
      </header>

      <section className="room-hero">
        <div>
          <span className="eyebrow">ACTIVE ROOM</span>
          <div className="room-code">{host.classSession.roomCode}</div>
          <p>Students visit <strong>{studentUrl.replace(/^https?:\/\//, "")}</strong></p>
        </div>
        <div className="room-stats">
          <div><strong>{host.requests.length}</strong><span>pending</span></div>
          <div><strong>{host.controller ? "1" : "0"}</strong><span>controller</span></div>
          <div><strong>60s</strong><span>cooldown</span></div>
        </div>
      </section>

      <section className="dashboard-grid">
        <article className="panel controller-panel">
          <div className="panel-heading">
            <span className="eyebrow">CURRENT CONTROL</span>
            <span className={`status-chip ${host.controller ? (paused ? "paused" : "active") : ""}`}>
              {host.controller ? (paused ? "Paused" : host.connectionState) : "Idle"}
            </span>
          </div>
          {host.controller ? (
            <div className="controller-detail">
              <div className="avatar">{host.controller.firstName.slice(0, 1).toUpperCase()}</div>
              <h2>{host.controller.firstName}</h2>
              <p>
                {paused
                  ? host.safetySnapshot.pauseReasons.includes("manual")
                    ? "Manually paused. Student input is blocked."
                    : "Your input was detected. Resuming after three quiet seconds."
                  : "Student input is encrypted and flowing to the Windows safety bridge."}
              </p>
              <div className="controller-actions">
                {paused ? (
                  <button className="allow" onClick={() => void host.resume()}>Resume</button>
                ) : (
                  <button onClick={() => void host.pause()}>Pause</button>
                )}
                <button className="danger" onClick={() => void host.stopControl()}>Stop access</button>
              </div>
            </div>
          ) : (
            <div className="empty-control">
              <div className="radar"><i /></div>
              <h2>No student has control</h2>
              <p>Allow a request from the queue. Your own input always has priority.</p>
            </div>
          )}
        </article>

        <article className="panel queue-panel">
          <div className="panel-heading">
            <span className="eyebrow">REQUEST QUEUE</span>
            <span>{activeRequests.length}</span>
          </div>
          <div className="request-list">
            {activeRequests.length === 0 && (
              <div className="empty-list">New requests will appear here and in the right-side overlay.</div>
            )}
            {activeRequests.map((request) => (
              <div className="request-row" key={request.id}>
                <div className="mini-avatar">{request.firstName[0]?.toUpperCase()}</div>
                <div><strong>{request.firstName}</strong><span>Keyboard + mouse</span></div>
                <button
                  className="allow"
                  onClick={() => void host.decideRequest(request.id, "allow")}
                >Allow</button>
                <button onClick={() => void host.decideRequest(request.id, "deny")}>Deny</button>
                <button className="icon-button" onClick={() => host.dismiss(request.id)}>×</button>
              </div>
            ))}
          </div>
        </article>
      </section>

      <footer className="safety-footer">
        <span>LOCAL INPUT OVERRIDE</span>
        <strong>Any professor keyboard or mouse input pauses remote control immediately.</strong>
        <span>AUTO-RESUME: 3 SECONDS</span>
      </footer>
      {host.error && <div className="error-banner">{host.error}</div>}
    </main>
  );
}

export default function App() {
  return new URLSearchParams(window.location.search).has("overlay") ? <Overlay /> : <Dashboard />;
}
