import { create } from "zustand";

const STORAGE_KEY = "m3code:computer-use-preview-enabled:v1";

function readInitialEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "false") return false;
    if (raw === "true") return true;
  } catch {
    // Ignore storage read errors.
  }
  return true;
}

function writeEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage quota errors.
  }
}

interface ComputerUsePreviewStoreState {
  readonly enabled: boolean;
  readonly setEnabled: (enabled: boolean) => void;
}

export const useComputerUsePreviewStore = create<ComputerUsePreviewStoreState>((set) => ({
  enabled: readInitialEnabled(),
  setEnabled: (enabled) => {
    writeEnabled(enabled);
    set({ enabled });
  },
}));
