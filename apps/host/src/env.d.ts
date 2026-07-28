/// <reference types="vite/client" />

import type { OverlayCommand, OverlayState } from "../electron/types";

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_STUDENT_APP_URL?: string;
}

declare global {
  interface Window {
    accessOS: {
      inject(event: unknown): Promise<void>;
      releaseAll(): Promise<void>;
      updateOverlay(state: OverlayState): void;
      setOverlayHeight(height: number): void;
      onLocalInput(callback: (event: { device: string; at: number }) => void): () => void;
      onDashboardMinimized(callback: () => void): () => void;
      onOverlayState(callback: (state: OverlayState) => void): () => void;
      sendOverlayCommand(command: OverlayCommand): void;
      onOverlayCommand(callback: (command: OverlayCommand) => void): () => void;
      onAuthCallback(callback: (url: string) => void): () => void;
    };
  }
}

export {};
