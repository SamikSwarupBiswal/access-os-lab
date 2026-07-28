import { describe, expect, it } from "vitest";
import { evaluateRequestWindow } from "./rate-limit.js";
import { GrantSafetyController } from "./safety-controller.js";

describe("GrantSafetyController", () => {
  it("pauses immediately and resumes after exactly three quiet seconds", () => {
    const controller = new GrantSafetyController();
    controller.start("grant", "student");
    const effects = controller.onLocalInput(1000);
    expect(effects.some((effect) => effect.type === "releaseInput")).toBe(true);
    expect(controller.canInject()).toBe(false);
    expect(controller.tick(3999)).toEqual([]);
    expect(controller.canInject()).toBe(false);
    controller.tick(4000);
    expect(controller.canInject()).toBe(true);
  });

  it("extends the override and respects manual pause", () => {
    const controller = new GrantSafetyController();
    controller.start("grant", "student");
    controller.pauseManual();
    controller.onLocalInput(1000);
    controller.resumeManual(2000);
    expect(controller.canInject()).toBe(false);
    controller.tick(4000);
    expect(controller.canInject()).toBe(true);
  });

  it("resumes immediately when the professor explicitly clicks Resume", () => {
    const controller = new GrantSafetyController();
    controller.start("grant", "student");
    controller.pauseManual();
    controller.onLocalInput(1000);

    controller.resumeExplicitly();

    expect(controller.canInject()).toBe(true);
    expect(controller.snapshot().pauseReasons).toEqual([]);
    expect(controller.snapshot().lastLocalInputAt).toBeNull();

    controller.onLocalInput(1001);
    expect(controller.canInject()).toBe(false);
  });

  it("ignores the Windows input echo caused by minimizing the host window", () => {
    const controller = new GrantSafetyController();
    controller.start("grant", "student");
    controller.onLocalInput(1000);

    const effects = controller.beginTrustedWindowAction(1050, 750);

    expect(effects.some((effect) => effect.type === "stateChanged")).toBe(true);
    expect(controller.canInject()).toBe(true);
    expect(controller.onLocalInput(1500)).toEqual([]);
    expect(controller.canInject()).toBe(true);

    controller.onLocalInput(1801);
    expect(controller.canInject()).toBe(false);
  });

  it("does not clear a manual pause when the host window is minimized", () => {
    const controller = new GrantSafetyController();
    controller.start("grant", "student");
    controller.pauseManual();

    controller.beginTrustedWindowAction(1000);

    expect(controller.canInject()).toBe(false);
    expect(controller.snapshot().pauseReasons).toEqual(["manual"]);
  });

  it("releases input when a controller is replaced or stopped", () => {
    const controller = new GrantSafetyController();
    controller.start("one", "student-one");
    expect(controller.start("two", "student-two")[0]).toEqual({ type: "releaseInput" });
    expect(controller.stop()[0]).toEqual({ type: "releaseInput" });
  });
});

describe("request cooldown", () => {
  it("rejects at 59.999 seconds and accepts at 60 seconds", () => {
    expect(evaluateRequestWindow(59_999, 0).allowed).toBe(false);
    expect(evaluateRequestWindow(60_000, 0).allowed).toBe(true);
  });
});
