import { create } from "zustand";

import {
  DEFAULT_LOCAL_IDLE_TTL_SECONDS,
  normalizeLmStudioModelKey,
  resolveInitialContextPreset,
} from "./components/chat/localModelRuntime.logic";
import {
  localModelLibraryConfigured,
  requestModels,
  type LocalModel,
} from "./components/chat/LocalModelLibrary";

const IDLE_TTL_STORAGE_KEY = "m3code:local-idle-ttl-seconds:v1";

function readStoredIdleTtl(): number | null {
  if (typeof window === "undefined") return DEFAULT_LOCAL_IDLE_TTL_SECONDS;
  try {
    const raw = window.localStorage.getItem(IDLE_TTL_STORAGE_KEY);
    if (raw === null) return DEFAULT_LOCAL_IDLE_TTL_SECONDS;
    if (raw === "never") return null;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed >= 60 ? parsed : DEFAULT_LOCAL_IDLE_TTL_SECONDS;
  } catch {
    return DEFAULT_LOCAL_IDLE_TTL_SECONDS;
  }
}

function writeStoredIdleTtl(seconds: number | null): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(IDLE_TTL_STORAGE_KEY, seconds === null ? "never" : String(seconds));
  } catch {
    // Ignore storage quota errors.
  }
}

export type LocalRuntimePhase = "idle" | "unloading" | "loading" | "error";

interface LocalModelRuntimeStoreState {
  readonly idleTtlSeconds: number | null;
  readonly phase: LocalRuntimePhase;
  readonly targetModelKey: string | null;
  readonly statusMessage: string | null;
  readonly loadProgressPercent: number | null;
  readonly errorMessage: string | null;
  readonly inventoryRevision: number;
  readonly setIdleTtlSeconds: (seconds: number | null) => void;
  readonly bumpInventoryRevision: () => void;
  readonly clearError: () => void;
  readonly loadModelInBackground: (input: {
    readonly modelSlugOrKey: string;
    readonly displayName?: string | undefined;
    readonly contextLength?: number | undefined;
    readonly ttlSeconds?: number | null | undefined;
  }) => Promise<boolean>;
}

let activeLoadToken = 0;

export const useLocalModelRuntimeStore = create<LocalModelRuntimeStoreState>((set, get) => ({
  idleTtlSeconds: readStoredIdleTtl(),
  phase: "idle",
  targetModelKey: null,
  statusMessage: null,
  loadProgressPercent: null,
  errorMessage: null,
  inventoryRevision: 0,

  setIdleTtlSeconds: (seconds) => {
    writeStoredIdleTtl(seconds);
    set({ idleTtlSeconds: seconds });
  },

  bumpInventoryRevision: () => {
    set((state) => ({ inventoryRevision: state.inventoryRevision + 1 }));
  },

  clearError: () => {
    set((state) =>
      state.phase === "error" ? { phase: "idle", errorMessage: null, statusMessage: null } : state,
    );
  },

  loadModelInBackground: async (input) => {
    if (!localModelLibraryConfigured()) return false;
    const modelKey = normalizeLmStudioModelKey(input.modelSlugOrKey);
    if (!modelKey) return false;

    const token = ++activeLoadToken;
    const shortLabel = input.displayName?.trim() || modelKey.split("/").pop() || modelKey;
    const ttl = input.ttlSeconds !== undefined ? input.ttlSeconds : get().idleTtlSeconds;

    try {
      // Probe current inventory first: skip if already loaded, or show Yellow swapping state if another LLM is loaded.
      let contextLength = input.contextLength;
      try {
        const inventory = await requestModels<{
          readonly models?: readonly LocalModel[];
          readonly ramBytes?: number;
        }>("");
        if (token !== activeLoadToken) return false;
        const models = inventory.models ?? [];
        const match = models.find((entry) => entry.key.toLowerCase() === modelKey.toLowerCase());
        if (match && (match.loaded_instances?.length ?? 0) > 0) {
          set((state) => ({
            phase: "idle",
            targetModelKey: null,
            statusMessage: null,
            errorMessage: null,
            inventoryRevision: state.inventoryRevision + 1,
          }));
          return true;
        }
        if (contextLength === undefined) {
          contextLength = resolveInitialContextPreset(
            inventory.ramBytes,
            match?.max_context_length,
          );
        }
        const otherLoaded = models.find(
          (entry) =>
            entry.type === "llm" &&
            entry.key.toLowerCase() !== modelKey.toLowerCase() &&
            (entry.loaded_instances?.length ?? 0) > 0,
        );
        if (otherLoaded) {
          set({
            phase: "unloading",
            targetModelKey: modelKey,
            statusMessage: `Swapping ${otherLoaded.display_name || otherLoaded.key}…`,
            errorMessage: null,
          });
        }
      } catch {
        // Proceed directly to load even if initial probe timed out.
      }

      if (token !== activeLoadToken) return false;
      set({
        phase: "loading",
        targetModelKey: modelKey,
        statusMessage: `Loading ${shortLabel}…`,
        loadProgressPercent: null,
        errorMessage: null,
      });

      const pollProgress = () => {
        if (token !== activeLoadToken) return;
        void requestModels<{ readonly active?: boolean; readonly percent?: number | null }>(
          "/load-progress",
        )
          .then((progress) => {
            if (token !== activeLoadToken) return;
            if (
              progress.active &&
              typeof progress.percent === "number" &&
              Number.isFinite(progress.percent) &&
              progress.percent > 0
            ) {
              set({ loadProgressPercent: Math.min(100, Math.round(progress.percent)) });
            }
          })
          .catch(() => {});
      };
      const progressTimer = setInterval(pollProgress, 350);
      pollProgress();

      try {
        await requestModels("/load", {
          model: modelKey,
          ...(contextLength !== undefined ? { context_length: contextLength } : {}),
          ...(ttl !== null ? { ttl } : {}),
        });
      } finally {
        clearInterval(progressTimer);
      }

      if (token !== activeLoadToken) return false;
      set((state) => ({
        phase: "idle",
        targetModelKey: null,
        statusMessage: null,
        loadProgressPercent: null,
        errorMessage: null,
        inventoryRevision: state.inventoryRevision + 1,
      }));
      return true;
    } catch (cause) {
      if (token !== activeLoadToken) return false;
      const message =
        cause instanceof Error && cause.message.trim().length > 0
          ? cause.message
          : "Could not load local model.";
      set({
        phase: "error",
        targetModelKey: modelKey,
        statusMessage: "Load failed",
        errorMessage: message,
      });
      return false;
    }
  },
}));
