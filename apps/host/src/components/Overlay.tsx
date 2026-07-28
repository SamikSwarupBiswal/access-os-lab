import { useEffect, useRef, useState } from "react";
import type { OverlayState } from "../../electron/types";
import { CheckIcon, PauseIcon, PlayIcon, StopIcon, XIcon } from "./Icons";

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
      {state.controllerName ? (
        <section className="control-toast">
          <div className="toast-head">
            <span className={`live-dot ${state.controlStatus}`} />
            <div>
              <small>
                {state.controlStatus === "paused"
                  ? state.pauseReason === "manual"
                    ? "Manually paused"
                    : "Professor override"
                  : state.controlStatus === "connecting"
                    ? "Connecting"
                    : "Remote control active"}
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
                <PlayIcon />
                Resume now
              </button>
            ) : (
              <button onClick={() => window.accessOS.sendOverlayCommand({ type: "pause" })}>
                <PauseIcon />
                Pause
              </button>
            )}
            <button
              className="danger"
              onClick={() => window.accessOS.sendOverlayCommand({ type: "stop" })}
            >
              <StopIcon />
              Stop access
            </button>
          </div>
        </section>
      ) : null}

      {state.requests.map((request) => (
        <section className="request-toast" key={request.id}>
          <button
            className="toast-close"
            aria-label={`Dismiss ${request.firstName}'s notification`}
            onClick={() =>
              window.accessOS.sendOverlayCommand({
                type: "dismiss",
                requestId: request.id
              })
            }
          >
            <XIcon />
          </button>
          <small>Access request</small>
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
              <CheckIcon />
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
