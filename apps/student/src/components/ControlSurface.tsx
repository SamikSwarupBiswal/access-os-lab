import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import type { StudentRtc } from "../lib/student-rtc";
import {
  CheckCircleIcon,
  KeyboardIcon,
  MouseIcon,
  PauseCircleIcon,
  PointerIcon,
  ScrollIcon,
  ShieldIcon
} from "./Icons";

interface Props {
  rtc: RefObject<StudentRtc | null>;
  enabled: boolean;
  paused: boolean;
}

export function ControlSurface({ rtc, enabled, paused }: Props) {
  const surface = useRef<HTMLDivElement>(null);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    const onLock = () => setLocked(document.pointerLockElement === surface.current);
    const release = () => rtc.current?.releaseAll();
    document.addEventListener("pointerlockchange", onLock);
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", release);
    return () => {
      document.removeEventListener("pointerlockchange", onLock);
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", release);
    };
  }, [rtc]);

  useEffect(() => {
    if (!locked || !enabled || paused) return;
    const onMove = (event: MouseEvent) => rtc.current?.queuePointer(event.movementX, event.movementY);
    const onDown = (event: MouseEvent) => {
      event.preventDefault();
      const button = event.button === 2 ? "right" : event.button === 1 ? "middle" : "left";
      rtc.current?.sendReliable({ type: "mouseButton", button, action: "down" });
    };
    const onUp = (event: MouseEvent) => {
      event.preventDefault();
      const button = event.button === 2 ? "right" : event.button === 1 ? "middle" : "left";
      rtc.current?.sendReliable({ type: "mouseButton", button, action: "up" });
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      rtc.current?.sendReliable({
        type: "wheel",
        deltaX: event.deltaX,
        deltaY: event.deltaY
      });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === "Delete" && event.ctrlKey && event.altKey) return;
      event.preventDefault();
      rtc.current?.sendReliable({
        type: "key",
        code: event.code,
        key: event.key,
        action: "down",
        repeat: event.repeat
      });
    };
    const onKeyUp = (event: KeyboardEvent) => {
      event.preventDefault();
      rtc.current?.sendReliable({
        type: "key",
        code: event.code,
        key: event.key,
        action: "up",
        repeat: false
      });
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("mouseup", onUp);
    document.addEventListener("wheel", onWheel, { passive: false });
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
    return () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("wheel", onWheel);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keyup", onKeyUp);
      rtc.current?.releaseAll();
    };
  }, [enabled, locked, paused, rtc]);

  const enterControl = async () => {
    if (!enabled || paused || locked || !surface.current) return;
    await surface.current.requestPointerLock();
  };

  const handleKeyboardActivation = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (locked || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    void enterControl();
  };

  return (
    <section className={`control-page ${paused ? "is-paused" : ""}`}>
      <div className="control-heading">
        <span className={`control-state ${paused ? "is-paused" : "is-granted"}`}>
          {paused ? <PauseCircleIcon /> : <CheckCircleIcon />}
          {paused ? "Control paused" : "Control granted"}
        </span>
        <h1>{paused ? "Your control is paused" : locked ? "You are controlling" : "Click to begin"}</h1>
        <p>
          {paused
            ? "The professor is using the laptop. Control returns when the safety pause ends or they choose Resume."
            : locked
              ? "Move, click, scroll, and type. The projector remains your screen."
              : "The projector is your screen. Your mouse and keyboard will be captured here."}
        </p>
      </div>

      <div
        ref={surface}
        className={`capture-surface ${locked ? "is-locked" : ""} ${paused ? "is-disabled" : ""}`}
        onClick={() => void enterControl()}
        onKeyDown={handleKeyboardActivation}
        onContextMenu={(event) => event.preventDefault()}
        role="button"
        tabIndex={paused ? -1 : 0}
        aria-disabled={!enabled || paused}
        aria-pressed={locked}
        aria-label={
          paused
            ? "Student control is paused"
            : locked
              ? "Pointer captured. Press Escape to release."
              : "Click or press Enter to begin controlling the classroom laptop"
        }
      >
        <div className="pointer-path" aria-hidden="true">
          <span />
          <PointerIcon />
        </div>

        <div className="control-capabilities" aria-hidden="true">
          <span>
            <PointerIcon />
            Move
          </span>
          <span>
            <MouseIcon />
            Click
          </span>
          <span>
            <ScrollIcon />
            Scroll
          </span>
          <span>
            <KeyboardIcon />
            Type
          </span>
        </div>

        <span className="capture-action">
          {paused ? (
            <>
              <PauseCircleIcon />
              Waiting for professor
            </>
          ) : locked ? (
            <>
              <CheckCircleIcon />
              Pointer captured
            </>
          ) : (
            <>
              <PointerIcon />
              Click to begin
            </>
          )}
        </span>
      </div>

      <div className="control-footer">
        <span className="escape-hint">
          <kbd>Esc</kbd>
          Press Esc to release your mouse
        </span>
        <span className="control-safety">
          <ShieldIcon />
          The professor can pause or stop access at any time.
        </span>
      </div>
    </section>
  );
}
