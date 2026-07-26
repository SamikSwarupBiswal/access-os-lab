import { useEffect, useMemo, useState } from "react";
import { ControlSurface } from "./components/ControlSurface";
import { useClassroom } from "./hooks/use-classroom";

function formatRemaining(retryAt: number | null, now: number) {
  if (!retryAt) return 0;
  return Math.max(0, Math.ceil((retryAt - now) / 1000));
}

export default function App() {
  const classroom = useClassroom();
  const [roomCode, setRoomCode] = useState("");
  const [firstName, setFirstName] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  const remaining = useMemo(
    () => formatRemaining(classroom.retryAt, now),
    [classroom.retryAt, now]
  );

  const waiting = classroom.status === "waiting" || classroom.status === "cooldown";
  const controlling = ["connecting", "granted", "paused", "disconnected"].includes(
    classroom.status
  );

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand-mark">AO</div>
        <div>
          <strong>Access OS</strong>
          <span>Classroom control</span>
        </div>
        <div className="network-pill">
          <i />
          {classroom.room ? `Room ${classroom.room.roomCode}` : "Secure session"}
        </div>
      </header>

      {!classroom.room && (
        <section className="join-layout">
          <div className="hero-copy">
            <span className="eyebrow">Professor-approved access</span>
            <h1>Take the controls.<br />Only when invited.</h1>
            <p>
              Join the classroom, request access, and use the projector as your screen.
              The professor can pause or stop control at any moment.
            </p>
            <div className="assurance-row">
              <span>60s anti-spam</span>
              <span>Encrypted connection</span>
              <span>No installation</span>
            </div>
          </div>

          <form
            className="join-card"
            onSubmit={(event) => {
              event.preventDefault();
              void classroom.join(roomCode, firstName);
            }}
          >
            <span className="step">JOIN CLASSROOM</span>
            <label>
              Room code
              <input
                value={roomCode}
                onChange={(event) =>
                  setRoomCode(event.target.value.toUpperCase().replace(/[^A-Z2-9]/g, "").slice(0, 6))
                }
                placeholder="A7K9Q2"
                autoComplete="off"
                inputMode="text"
                required
                minLength={6}
              />
            </label>
            <label>
              Your first name
              <input
                value={firstName}
                onChange={(event) => setFirstName(event.target.value.slice(0, 30))}
                placeholder="Enter your first name"
                autoComplete="given-name"
                required
              />
            </label>
            <button className="primary" disabled={classroom.status === "joining"}>
              {classroom.status === "joining" ? "Connecting…" : "Enter room"}
            </button>
            <p className="fine-print">Your name is shown only to the professor for this session.</p>
          </form>
        </section>
      )}

      {classroom.room && !controlling && (
        <section className="request-layout">
          <div className={`status-disc ${waiting ? "pulse" : ""}`}>
            <span>{waiting ? remaining : "✓"}</span>
          </div>
          <span className="eyebrow">
            {classroom.status === "denied"
              ? "Request denied"
              : waiting
                ? "Request sent"
                : classroom.status === "stopped"
                  ? "Access stopped"
                  : "You are in the room"}
          </span>
          <h1>
            {waiting
              ? "Waiting for the professor"
              : classroom.status === "denied"
                ? "The professor said not now"
                : "Ready when you are"}
          </h1>
          <p>
            {waiting
              ? `You can send another request in ${remaining} seconds.`
              : "Send a request. The professor will see your first name and can allow or deny it."}
          </p>
          <button
            className="primary request-button"
            disabled={waiting && remaining > 0}
            onClick={() => void classroom.requestAccess()}
          >
            {waiting && remaining > 0 ? `Request again in ${remaining}s` : "Request access"}
          </button>
        </section>
      )}

      {classroom.room && controlling && (
        <ControlSurface
          rtc={classroom.rtc}
          enabled={classroom.canControl}
          paused={classroom.status === "paused"}
        />
      )}

      {classroom.error && <div className="error-banner">{classroom.error}</div>}
    </main>
  );
}
