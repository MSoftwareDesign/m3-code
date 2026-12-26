import { create } from "zustand";

const TOKEN_SPEED_PREFS_STORAGE_KEY = "m3code:token-speed-prefs:v1";

interface TokenSpeedPrefs {
  readonly showForLocalModels: boolean;
  readonly showForServerModels: boolean;
}

const DEFAULT_TOKEN_SPEED_PREFS: TokenSpeedPrefs = {
  showForLocalModels: true,
  showForServerModels: true,
};

function readTokenSpeedPrefs(): TokenSpeedPrefs {
  if (typeof window === "undefined") return DEFAULT_TOKEN_SPEED_PREFS;
  try {
    const raw = window.localStorage.getItem(TOKEN_SPEED_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_TOKEN_SPEED_PREFS;
    const parsed = JSON.parse(raw) as Partial<TokenSpeedPrefs>;
    return {
      showForLocalModels:
        typeof parsed.showForLocalModels === "boolean"
          ? parsed.showForLocalModels
          : DEFAULT_TOKEN_SPEED_PREFS.showForLocalModels,
      showForServerModels:
        typeof parsed.showForServerModels === "boolean"
          ? parsed.showForServerModels
          : DEFAULT_TOKEN_SPEED_PREFS.showForServerModels,
    };
  } catch {
    return DEFAULT_TOKEN_SPEED_PREFS;
  }
}

function persistTokenSpeedPrefs(prefs: TokenSpeedPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TOKEN_SPEED_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors.
  }
}

export interface LocalTokenSpeedMetrics {
  readonly messageId: string;
  readonly isLocal: boolean;
  readonly startedAtMs: number;
  readonly firstTokenAtMs: number | null;
  readonly lastUpdateAtMs: number;
  readonly outputTokens: number;
  readonly tokensPerSecond: number | null;
  readonly ttftSeconds: number | null;
  readonly streaming: boolean;
}

interface LocalTokenSpeedStoreState {
  readonly showForLocalModels: boolean;
  readonly showForServerModels: boolean;
  readonly metricsByMessageId: Readonly<Record<string, LocalTokenSpeedMetrics>>;
  readonly activeStreamMessageId: string | null;
  readonly activeServerStreamMessageId: string | null;
  readonly latestServerMessageId: string | null;
  readonly setShowForLocalModels: (enabled: boolean) => void;
  readonly setShowForServerModels: (enabled: boolean) => void;
  readonly recordProgress: (input: {
    readonly messageId: string;
    readonly isLocal?: boolean;
    readonly textLength: number;
    readonly streaming: boolean;
    readonly startedAtMs?: number | null;
    readonly completedAtMs?: number | null;
  }) => void;
}

function estimateTokensFromChars(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0;
  return Math.max(1, Math.round(chars / 4));
}

const initialPrefs = readTokenSpeedPrefs();

export const useLocalTokenSpeedStore = create<LocalTokenSpeedStoreState>((set, get) => ({
  showForLocalModels: initialPrefs.showForLocalModels,
  showForServerModels: initialPrefs.showForServerModels,
  metricsByMessageId: {},
  activeStreamMessageId: null,
  activeServerStreamMessageId: null,
  latestServerMessageId: null,

  setShowForLocalModels: (enabled) => {
    const nextPrefs: TokenSpeedPrefs = {
      showForLocalModels: enabled,
      showForServerModels: get().showForServerModels,
    };
    persistTokenSpeedPrefs(nextPrefs);
    set({ showForLocalModels: enabled });
  },

  setShowForServerModels: (enabled) => {
    const nextPrefs: TokenSpeedPrefs = {
      showForLocalModels: get().showForLocalModels,
      showForServerModels: enabled,
    };
    persistTokenSpeedPrefs(nextPrefs);
    set({ showForServerModels: enabled });
  },

  recordProgress: ({
    messageId,
    isLocal = true,
    textLength,
    streaming,
    startedAtMs,
    completedAtMs,
  }) => {
    if (!messageId) return;
    const nowMs = Date.now();
    const existing = get().metricsByMessageId[messageId];
    const outputTokens = estimateTokensFromChars(textLength);

    // Avoid redundant state updates if nothing meaningful changed on a settled message.
    if (existing && !existing.streaming && !streaming && existing.outputTokens === outputTokens) {
      return;
    }

    const baseStartedAtMs =
      existing?.startedAtMs ??
      (typeof startedAtMs === "number" && Number.isFinite(startedAtMs) ? startedAtMs : nowMs);

    let firstTokenAtMs = existing?.firstTokenAtMs ?? null;
    if (firstTokenAtMs === null && outputTokens > 0) {
      firstTokenAtMs = streaming ? nowMs : baseStartedAtMs;
    }

    const endMs =
      !streaming &&
      !existing?.streaming &&
      typeof completedAtMs === "number" &&
      Number.isFinite(completedAtMs)
        ? Math.max(completedAtMs, firstTokenAtMs ?? baseStartedAtMs)
        : nowMs;

    let tokensPerSecond: number | null = existing?.tokensPerSecond ?? null;
    if (outputTokens > 0 && firstTokenAtMs !== null) {
      const elapsedSec = (endMs - firstTokenAtMs) / 1000;
      if (elapsedSec >= 0.12) {
        tokensPerSecond = Math.round((outputTokens / elapsedSec) * 10) / 10;
      } else if (!streaming && baseStartedAtMs < endMs) {
        const totalSec = Math.max(0.15, (endMs - baseStartedAtMs) / 1000);
        tokensPerSecond = Math.round((outputTokens / totalSec) * 10) / 10;
      }
    }

    let ttftSeconds: number | null = existing?.ttftSeconds ?? null;
    if (ttftSeconds === null && firstTokenAtMs !== null && firstTokenAtMs >= baseStartedAtMs) {
      const deltaSec = (firstTokenAtMs - baseStartedAtMs) / 1000;
      if (deltaSec >= 0.05 && deltaSec <= 120) {
        ttftSeconds = Math.round(deltaSec * 100) / 100;
      }
    }

    const nextEntry: LocalTokenSpeedMetrics = {
      messageId,
      isLocal,
      startedAtMs: baseStartedAtMs,
      firstTokenAtMs,
      lastUpdateAtMs: nowMs,
      outputTokens,
      tokensPerSecond,
      ttftSeconds,
      streaming,
    };

    const nextActiveId =
      isLocal && streaming
        ? messageId
        : get().activeStreamMessageId === messageId
          ? null
          : get().activeStreamMessageId;

    const nextActiveServerId =
      !isLocal && streaming
        ? messageId
        : get().activeServerStreamMessageId === messageId
          ? null
          : get().activeServerStreamMessageId;

    const nextLatestServerId =
      !isLocal && tokensPerSecond !== null ? messageId : get().latestServerMessageId;

    set((state) => ({
      metricsByMessageId: {
        ...state.metricsByMessageId,
        [messageId]: nextEntry,
      },
      activeStreamMessageId: nextActiveId,
      activeServerStreamMessageId: nextActiveServerId,
      latestServerMessageId: nextLatestServerId,
    }));
  },
}));

export function selectActiveLocalTokenStream(
  state: LocalTokenSpeedStoreState,
): LocalTokenSpeedMetrics | null {
  if (!state.showForLocalModels) return null;
  const id = state.activeStreamMessageId;
  if (!id) return null;
  const entry = state.metricsByMessageId[id];
  return entry?.isLocal && entry.streaming ? entry : null;
}

export function selectServerComposerTokenSpeed(
  state: LocalTokenSpeedStoreState,
): LocalTokenSpeedMetrics | null {
  if (!state.showForServerModels) return null;
  const activeId = state.activeServerStreamMessageId;
  if (activeId) {
    const active = state.metricsByMessageId[activeId];
    if (active && !active.isLocal && active.tokensPerSecond !== null) return active;
  }
  const latestId = state.latestServerMessageId;
  if (!latestId) return null;
  const latest = state.metricsByMessageId[latestId];
  return latest && !latest.isLocal && latest.tokensPerSecond !== null ? latest : null;
}
