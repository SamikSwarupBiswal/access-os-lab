import { app } from "electron";
import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseBridgeMessage } from "./bridge-protocol.js";

export class InputBridge extends EventEmitter {
  private process: ChildProcessWithoutNullStreams | null = null;
  private stopping = false;

  start(): void {
    if (process.platform !== "win32" || this.process) return;
    this.stopping = false;
    const packaged = join(process.resourcesPath, "input-bridge", "AccessOS.InputBridge.exe");
    const project = resolve(
      app.getAppPath(),
      "..",
      "..",
      "native",
      "AccessOS.InputBridge",
      "AccessOS.InputBridge.csproj"
    );
    const executable = app.isPackaged && existsSync(packaged) ? packaged : "dotnet";
    const args = executable === "dotnet" ? ["run", "--project", project, "--no-launch-profile"] : [];
    this.process = spawn(executable, args, {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    const lines = createInterface({ input: this.process.stdout });
    lines.on("line", (line) => {
      if (this.stopping) return;
      let message;
      try {
        message = parseBridgeMessage(line);
      } catch (cause) {
        this.emit(
          "bridgeError",
          new Error(
            `Invalid input bridge output: ${line}`,
            { cause }
          )
        );
        return;
      }
      if (message.type === "error") {
        this.emit("bridgeError", new Error(message.message));
        return;
      }
      this.emit(message.type, message);
    });
    this.process.stderr.on("data", (chunk) => {
      if (!this.stopping) this.emit("bridgeError", new Error(chunk.toString()));
    });
    this.process.stdin.on("error", (cause) => {
      if (!this.stopping) this.emit("bridgeError", cause);
    });
    this.process.on("error", (cause) => {
      if (!this.stopping) this.emit("bridgeError", cause);
    });
    this.process.on("exit", (code) => {
      this.process = null;
      this.stopping = false;
      this.emit("exit", code);
    });
  }

  send(command: unknown): void {
    if (!this.process?.stdin.writable) return;
    this.process.stdin.write(`${JSON.stringify(command)}\n`);
  }

  releaseAll(): void {
    this.send({ type: "releaseAll" });
  }

  stop(): void {
    if (!this.process || this.stopping) return;
    this.stopping = true;
    this.releaseAll();
    this.send({ type: "shutdown" });
    const child = this.process;
    setTimeout(() => {
      if (!child.killed && child.exitCode === null) child.kill();
    }, 750).unref();
  }
}
