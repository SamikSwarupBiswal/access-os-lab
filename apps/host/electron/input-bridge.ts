import { app } from "electron";
import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

interface BridgeMessage {
  type: "ready" | "localInput" | "error";
  device?: "mouse" | "keyboard";
  at?: number;
  message?: string;
}

export class InputBridge extends EventEmitter {
  private process: ChildProcessWithoutNullStreams | null = null;

  start(): void {
    if (process.platform !== "win32" || this.process) return;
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
      try {
        const message = JSON.parse(line) as BridgeMessage;
        this.emit(message.type, message);
      } catch {
        this.emit("error", new Error(`Invalid input bridge output: ${line}`));
      }
    });
    this.process.stderr.on("data", (chunk) => {
      this.emit("error", new Error(chunk.toString()));
    });
    this.process.on("exit", (code) => {
      this.process = null;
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
    if (!this.process) return;
    this.releaseAll();
    this.send({ type: "shutdown" });
    const child = this.process;
    setTimeout(() => {
      if (!child.killed) child.kill();
    }, 750).unref();
  }
}
