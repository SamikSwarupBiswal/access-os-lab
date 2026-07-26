import { useEffect, useRef, useState } from "react";
import type { OverlayState } from "../../electron/types";

const initialState: OverlayState = {
  controllerName: null,
  controlStatus: "stopped",
  pauseReason: null,
  requests: []
};

export function Overlay() {
  const [state, setState] = useState(initialState);
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => window.accessOS.onOverlayState(setState), []);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(([entry]) => {
      window.accessOS.setOverlayHeight(entry.contentRect.height + 4);
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="overlay-stack" ref={container}>
      {state.controllerName && (
        <section className="control-toast">
          <div className="toast-head">
            <span className={`live-dot ${state.controlStatus}`} />
            <div>
              <small>
                {state.controlStatus === "paused"
                  ? state.pauseReason === "manual"
                    ? "MANUALLY PAUSED"
                    : "PROFESSOR OVERRIDE"
                  : state.controlStatus === "connecting"
                    ? "CONNECTING"
                    : "REMOTE CONTROL ACTIVE"}
              </small>
              <strong>{state.controllerName}</strong>
            </div>
          </div>
          <div className="toast-actions">
            {state.controlStatus === "paused" ? (
              <button
                className="allow"
                onClick={() => window.accessOS.sendOverlayCommand({ type: "resume" })}
              >
                Resume
              </button>
            ) : (
              <button
                onClick={() => window.accessOS.sendOverlayCommand({ type: "pause" })}
              >
                Pause
              </button>
            )}
            <button
              className="danger"
              onClick={() => window.accessOS.sendOverlayCommand({ type: "stop" })}
            >
              Stop access
            </button>
          </div>
        </section>
      )}

      {state.requests.map((request) => (
        <section className="request-toast" key={request.id}>
          <button
            className="toast-close"
            aria-label="Dismiss notification"
            onClick={() =>
              window.accessOS.sendOverlayCommand({
                type: "dismiss",
                requestId: request.id
              })
            }
          >
            ×
          </button>
          <small>ACCESS REQUEST</small>
          <strong>{request.firstName}</strong>
          <span>wants to use the keyboard and mouse</span>
          <div className="toast-actions">
            <button
              className="allow"
              onClick={() =>
                window.accessOS.sendOverlayCommand({
                  type: "allow",
                  requestId: request.id
                })
              }
            >
              Allow
            </button>
            <button
              onClick={() =>
                window.accessOS.sendOverlayCommand({
                  type: "deny",
                  requestId: request.id
                })
              }
            >
              Deny
            </button>
          </div>
        </section>
      ))}
    </div>
  );
}
