import { create } from "zustand";

const SETTINGS_SPLIT_MODE_KEY = "m3code:settings-split-mode:v1";
const SETTINGS_SPLIT_WIDTH_KEY = "m3code:settings-split-width:v1";

export const DEFAULT_SETTINGS_SPLIT_WIDTH = 540;
export const MIN_SETTINGS_SPLIT_WIDTH = 380;
export const MAX_SETTINGS_SPLIT_WIDTH = 900;

export type SettingsPresentationMode = "split" | "modal";

function readStoredMode(): SettingsPresentationMode {
  if (typeof window === "undefined") return "split";
  try {
    const raw = window.localStorage.getItem(SETTINGS_SPLIT_MODE_KEY);
    return raw === "modal" ? "modal" : "split";
  } catch {
    return "split";
  }
}

function readStoredWidth(): number {
  if (typeof window === "undefined") return DEFAULT_SETTINGS_SPLIT_WIDTH;
  try {
    const raw = Number(window.localStorage.getItem(SETTINGS_SPLIT_WIDTH_KEY));
    if (
      Number.isFinite(raw) &&
      raw >= MIN_SETTINGS_SPLIT_WIDTH &&
      raw <= MAX_SETTINGS_SPLIT_WIDTH
    ) {
      return Math.round(raw);
    }
    return DEFAULT_SETTINGS_SPLIT_WIDTH;
  } catch {
    return DEFAULT_SETTINGS_SPLIT_WIDTH;
  }
}

interface SettingsLayoutStoreState {
  readonly mode: SettingsPresentationMode;
  readonly widthPx: number;
  readonly setMode: (mode: SettingsPresentationMode) => void;
  readonly toggleMode: () => void;
  readonly setWidthPx: (widthPx: number) => void;
}

export const useSettingsLayoutStore = create<SettingsLayoutStoreState>((set, get) => ({
  mode: readStoredMode(),
  widthPx: readStoredWidth(),

  setMode: (mode) => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(SETTINGS_SPLIT_MODE_KEY, mode);
      } catch {
        // Ignore storage errors.
      }
    }
    set({ mode });
  },

  toggleMode: () => {
    const next: SettingsPresentationMode = get().mode === "split" ? "modal" : "split";
    get().setMode(next);
  },

  setWidthPx: (widthPx) => {
    const clamped = Math.max(
      MIN_SETTINGS_SPLIT_WIDTH,
      Math.min(MAX_SETTINGS_SPLIT_WIDTH, Math.round(widthPx)),
    );
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(SETTINGS_SPLIT_WIDTH_KEY, String(clamped));
      } catch {
        // Ignore storage errors.
      }
    }
    set({ widthPx: clamped });
  },
}));
