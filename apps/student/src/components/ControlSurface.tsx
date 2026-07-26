import type { RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import type { StudentRtc } from "../lib/student-rtc";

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
    if (!enabled || paused || !surface.current) return;
    await surface.current.requestPointerLock();
  };

  return (
    <div
      ref={surface}
      className={`control-surface ${locked ? "is-locked" : ""} ${paused ? "is-paused" : ""}`}
      onClick={() => void enterControl()}
      onContextMenu={(event) => event.preventDefault()}
      role="button"
      tabIndex={0}
    >
      <div className="control-orbit" />
      <div className="control-copy">
        <span className="eyebrow">{paused ? "Professor is using the laptop" : "Control granted"}</span>
        <h2>{paused ? "Your control is paused" : locked ? "You are controlling" : "Click to begin"}</h2>
        <p>
          {paused
            ? "Control resumes automatically after three quiet seconds."
            : locked
              ? "Move, click, scroll, and type. Press Esc to release your mouse."
              : "The projector is your screen. Your cursor will be captured here."}
        </p>
      </div>
    </div>
  );
}
