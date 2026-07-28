import { contextBridge, ipcRenderer } from "electron";
import type {
  LocalLabInfo,
  OverlayCommand,
  OverlayState
} from "./types.js";

contextBridge.exposeInMainWorld("accessOS", {
  inject: (event: unknown) => ipcRenderer.invoke("bridge:inject", event),
  releaseAll: () => ipcRenderer.invoke("bridge:release-all"),
  updateOverlay: (state: OverlayState) => ipcRenderer.send("overlay:update", state),
  setOverlayHeight: (height: number) => ipcRenderer.send("overlay:set-height", height),
  onLocalInput: (callback: (event: { device: string; at: number }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: { device: string; at: number }) =>
      callback(value);
    ipcRenderer.on("bridge:local-input", listener);
    return () => ipcRenderer.removeListener("bridge:local-input", listener);
  },
  onDashboardMinimized: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("dashboard:minimized", listener);
    return () => ipcRenderer.removeListener("dashboard:minimized", listener);
  },
  onOverlayState: (callback: (state: OverlayState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: OverlayState) => callback(value);
    ipcRenderer.on("overlay:state", listener);
    return () => ipcRenderer.removeListener("overlay:state", listener);
  },
  sendOverlayCommand: (command: OverlayCommand) => ipcRenderer.send("overlay:command", command),
  onOverlayCommand: (callback: (command: OverlayCommand) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: OverlayCommand) => callback(value);
    ipcRenderer.on("overlay:command", listener);
    return () => ipcRenderer.removeListener("overlay:command", listener);
  },
  onAuthCallback: (callback: (url: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: string) => callback(value);
    ipcRenderer.on("auth:callback", listener);
    return () => ipcRenderer.removeListener("auth:callback", listener);
  },
  startLocalLab: (professorName: string) =>
    ipcRenderer.invoke("local-lab:start", { professorName }) as Promise<LocalLabInfo>,
  stopLocalLab: () => ipcRenderer.invoke("local-lab:stop") as Promise<void>,
  getLocalLabStatus: () =>
    ipcRenderer.invoke("local-lab:status") as Promise<LocalLabInfo | null>
});
