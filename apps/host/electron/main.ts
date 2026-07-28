import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  screen,
  session,
  shell
} from "electron";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { InputBridge } from "./input-bridge.js";
import { LocalLabServer } from "./local-lab-server.js";
import type { OverlayCommand, OverlayState } from "./types.js";

const directory = fileURLToPath(new URL(".", import.meta.url));
const bridge = new InputBridge();
const studentRoot = app.isPackaged
  ? join(process.resourcesPath, "student-web")
  : join(directory, "..", "..", "student", "dist-lan");
const localLab = new LocalLabServer(studentRoot);
let dashboard: BrowserWindow | null = null;
let overlay: BrowserWindow | null = null;
let pendingAuthUrl: string | null = null;
let quitting = false;

app.commandLine.appendSwitch("disable-renderer-backgrounding");

function rendererUrl(query = ""): string {
  const dev = process.env.VITE_DEV_SERVER_URL;
  if (dev) return `${dev}/${query}`;
  const file = join(directory, "..", "dist", "index.html");
  return `${pathToFileURL(file).toString()}${query}`;
}

function trustedSender(url: string): boolean {
  const dev = process.env.VITE_DEV_SERVER_URL;
  if (dev) return url.startsWith(dev);
  return url.startsWith("file://");
}

function createDashboard(): void {
  dashboard = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 920,
    minHeight: 640,
    backgroundColor: "#08110f",
    title: "Access OS Professor",
    webPreferences: {
      preload: join(directory, "preload.cjs"),
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  dashboard.webContents.setBackgroundThrottling(false);
  void dashboard.loadURL(rendererUrl());
  dashboard.on("closed", () => {
    dashboard = null;
    if (!quitting) app.quit();
  });
  dashboard.on("minimize", () => {
    const contents = dashboard?.webContents;
    if (contents && !contents.isDestroyed()) {
      contents.send("dashboard:minimized");
    }
  });
  dashboard.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  dashboard.webContents.on("will-navigate", (event, url) => {
    if (!trustedSender(url)) event.preventDefault();
  });
  dashboard.webContents.on("did-finish-load", () => {
    if (pendingAuthUrl) {
      dashboard?.webContents.send("auth:callback", pendingAuthUrl);
      pendingAuthUrl = null;
    }
  });
}

function createOverlay(): void {
  const display = screen.getPrimaryDisplay().workArea;
  overlay = new BrowserWindow({
    width: 370,
    height: 150,
    x: display.x + display.width - 394,
    y: display.y + 24,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    show: false,
    focusable: true,
    webPreferences: {
      preload: join(directory, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  overlay.setAlwaysOnTop(true, "screen-saver");
  void overlay.loadURL(rendererUrl("?overlay=1"));
  overlay.on("closed", () => {
    overlay = null;
  });
}

function handleDeepLink(url: string): void {
  if (!url.startsWith("accessos://auth")) return;
  if (dashboard?.webContents) dashboard.webContents.send("auth:callback", url);
  else pendingAuthUrl = url;
  dashboard?.show();
  dashboard?.focus();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const url = argv.find((argument) => argument.startsWith("accessos://"));
    if (url) handleDeepLink(url);
    dashboard?.show();
  });

  app.whenReady().then(() => {
    app.setAsDefaultProtocolClient("accessos");
    Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false)
    );
    createDashboard();
    createOverlay();
    bridge.on("localInput", (message) => {
      if (
        quitting ||
        !dashboard ||
        dashboard.isDestroyed() ||
        dashboard.webContents.isDestroyed()
      ) return;
      dashboard.webContents.send("bridge:local-input", {
        device: message.device,
        at: message.at
      });
    });
    bridge.on("bridgeError", (error) => {
      console.error("Input bridge error:", error);
    });
    bridge.start();
  });

  app.on("open-url", (event, url) => {
    event.preventDefault();
    handleDeepLink(url);
  });

  app.on("before-quit", () => {
    quitting = true;
    bridge.stop();
    void localLab.stop();
  });
  app.on("window-all-closed", () => app.quit());
}

ipcMain.handle("bridge:inject", (event, value: unknown) => {
  if (!trustedSender(event.senderFrame?.url ?? "")) throw new Error("Untrusted IPC sender");
  if (JSON.stringify(value).length > 2048) throw new Error("Input payload is too large");
  bridge.send(value);
});

ipcMain.handle("bridge:release-all", (event) => {
  if (!trustedSender(event.senderFrame?.url ?? "")) throw new Error("Untrusted IPC sender");
  bridge.releaseAll();
});

ipcMain.handle(
  "local-lab:start",
  async (event, value: { professorName?: unknown }) => {
    if (!trustedSender(event.senderFrame?.url ?? "")) {
      throw new Error("Untrusted IPC sender");
    }
    if (typeof value?.professorName !== "string") {
      throw new Error("Professor name is required");
    }
    return localLab.start({ professorName: value.professorName });
  }
);

ipcMain.handle("local-lab:stop", async (event) => {
  if (!trustedSender(event.senderFrame?.url ?? "")) {
    throw new Error("Untrusted IPC sender");
  }
  await localLab.stop();
});

ipcMain.handle("local-lab:status", (event) => {
  if (!trustedSender(event.senderFrame?.url ?? "")) {
    throw new Error("Untrusted IPC sender");
  }
  return localLab.status();
});

ipcMain.on("overlay:update", (event, state: OverlayState) => {
  if (!trustedSender(event.senderFrame?.url ?? "") || event.sender !== dashboard?.webContents) return;
  overlay?.webContents.send("overlay:state", state);
  if (state.controllerName || state.requests.length > 0) overlay?.showInactive();
  else overlay?.hide();
});

ipcMain.on("overlay:set-height", (event, requestedHeight: number) => {
  if (event.sender !== overlay?.webContents) return;
  const display = screen.getPrimaryDisplay().workArea;
  const height = Math.max(110, Math.min(display.height - 48, Math.round(requestedHeight)));
  overlay.setBounds({
    x: display.x + display.width - 394,
    y: display.y + 24,
    width: 370,
    height
  });
});

ipcMain.on("overlay:command", (event, command: OverlayCommand) => {
  if (event.sender !== overlay?.webContents) return;
  dashboard?.webContents.send("overlay:command", command);
});
