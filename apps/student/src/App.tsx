import { useEffect, useMemo, useState } from "react";
import { ControlSurface } from "./components/ControlSurface";
import { MonitorIcon, SendIcon, ShieldIcon, UsersIcon } from "./components/Icons";
import { useClassroom } from "./hooks/use-classroom";

function formatRemaining(retryAt: number | null, now: number) {
  if (!retryAt) return 0;
  return Math.max(0, Math.ceil((retryAt - now) / 1000));
}

function Brand() {
  return (
    <a className="brand" href="/" aria-label="Access OS home">
      <span className="brand-mark" aria-hidden="true">
        <span />
      </span>
      <strong>
        Access <em>OS</em>
      </strong>
    </a>
  );
}

function SiteHeader({ roomCode }: { roomCode?: string }) {
  return (
    <header className="site-header">
      <Brand />
      {roomCode ? (
        <div className="room-status">
          <span className="status-dot" />
          Room <strong>{roomCode}</strong>
        </div>
      ) : (
        <nav aria-label="Page navigation">
          <a href="#how-it-works">How it works</a>
          <a href="#safety">Safety</a>
        </nav>
      )}
    </header>
  );
}

interface JoinViewProps {
  roomCode: string;
  firstName: string;
  joining: boolean;
  onRoomCodeChange: (value: string) => void;
  onFirstNameChange: (value: string) => void;
  onSubmit: () => void;
}

function JoinView({
  roomCode,
  firstName,
  joining,
  onRoomCodeChange,
  onFirstNameChange,
  onSubmit
}: JoinViewProps) {
  return (
    <>
      <section className="landing-hero" aria-labelledby="landing-heading">
        <div className="hero-copy">
          <h1 id="landing-heading">
            Your turn at
            <br />
            the screen.
          </h1>
          <p>
            Join the classroom, ask for access, and control the shared Windows
            laptop from your browser—only when the professor approves.
          </p>
        </div>

        <form
          className="join-surface"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <div className="join-status">
            <span>
              <i />
              Service online
            </span>
            <span>Secure connection</span>
          </div>
          <div className="join-form-body">
            <h2>Join a classroom</h2>

            <div className="field">
              <label htmlFor="room-code">Room code</label>
              <input
                id="room-code"
                value={roomCode}
                onChange={(event) =>
                  onRoomCodeChange(
                    event.target.value
                      .toUpperCase()
                      .replace(/[^A-Z2-9]/g, "")
                      .slice(0, 6)
                  )
                }
                placeholder="A7K9Q2"
                autoComplete="off"
                inputMode="text"
                required
                minLength={6}
                maxLength={6}
              />
            </div>

            <div className="field">
              <label htmlFor="first-name">Your first name</label>
              <input
                id="first-name"
                value={firstName}
                onChange={(event) => onFirstNameChange(event.target.value.slice(0, 30))}
                placeholder="Enter your first name"
                autoComplete="given-name"
                required
              />
            </div>

            <button className="primary-button" disabled={joining}>
              {joining ? (
                <>
                  <span className="button-spinner" aria-hidden="true" />
                  Connecting…
                </>
              ) : (
                "Enter room"
              )}
            </button>
            <p className="form-note">No download. No account.</p>
          </div>
        </form>
      </section>

      <section className="workflow" id="how-it-works" aria-labelledby="workflow-heading">
        <h2 id="workflow-heading" className="sr-only">
          How it works
        </h2>
        <article>
          <span className="step-number">1</span>
          <UsersIcon />
          <div>
            <h3>Join the room</h3>
            <p>Enter the room code and your first name.</p>
          </div>
        </article>
        <article>
          <span className="step-number">2</span>
          <SendIcon />
          <div>
            <h3>Ask for access</h3>
            <p>Send one clear request to the professor.</p>
          </div>
        </article>
        <article>
          <span className="step-number">3</span>
          <MonitorIcon />
          <div>
            <h3>Control from your browser</h3>
            <p>Once approved, use the shared Windows laptop.</p>
          </div>
        </article>
      </section>

      <section className="safety-statement" id="safety">
        <ShieldIcon />
        <strong>The professor can pause or stop control at any time.</strong>
      </section>
    </>
  );
}

interface RequestViewProps {
  status: ReturnType<typeof useClassroom>["status"];
  waiting: boolean;
  remaining: number;
  onRequest: () => void;
}

function RequestView({ status, waiting, remaining, onRequest }: RequestViewProps) {
  const denied = status === "denied";
  const stopped = status === "stopped";
  const title = waiting
    ? "Waiting for the professor"
    : denied
      ? "The professor said not now"
      : stopped
        ? "Control has ended"
        : "Ready when you are";
  const description = waiting
    ? "Your request is in the professor’s queue. You can keep this page open."
    : denied
      ? "You can request access again when the cooldown is over."
      : stopped
        ? "The professor ended your access. You can send a new request if the class is still active."
        : "Send a request. The professor will see your first name and can allow or deny it.";

  return (
    <section className="request-view" aria-labelledby="request-heading">
      <div className={`request-state ${waiting ? "is-waiting" : ""}`} aria-hidden="true">
        {waiting ? <span>{remaining}</span> : <SendIcon />}
      </div>
      <p className="state-kicker" aria-live="polite">
        {waiting ? "Request sent" : denied ? "Request denied" : stopped ? "Access stopped" : "In the room"}
      </p>
      <h1 id="request-heading">{title}</h1>
      <p>{description}</p>
      <button
        className="primary-button request-button"
        disabled={waiting && remaining > 0}
        onClick={onRequest}
      >
        {waiting && remaining > 0 ? `Request again in ${remaining}s` : "Request access"}
      </button>
      <span className="request-note">One request every 60 seconds keeps the queue fair.</span>
    </section>
  );
}

export default function App() {
  const classroom = useClassroom();
  const [roomCode, setRoomCode] = useState("");
  const [firstName, setFirstName] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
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
      <SiteHeader roomCode={classroom.room?.roomCode} />

      {!classroom.room ? (
        <JoinView
          roomCode={roomCode}
          firstName={firstName}
          joining={classroom.status === "joining"}
          onRoomCodeChange={setRoomCode}
          onFirstNameChange={setFirstName}
          onSubmit={() => void classroom.join(roomCode, firstName)}
        />
      ) : null}

      {classroom.room && !controlling ? (
        <RequestView
          status={classroom.status}
          waiting={waiting}
          remaining={remaining}
          onRequest={() => void classroom.requestAccess()}
        />
      ) : null}

      {classroom.room && controlling ? (
        <ControlSurface
          rtc={classroom.rtc}
          enabled={classroom.canControl}
          paused={classroom.status === "paused"}
        />
      ) : null}

      {classroom.error ? (
        <div className="error-banner" role="alert">
          {classroom.error}
        </div>
      ) : null}
    </main>
  );
}
