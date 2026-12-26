import { create } from "zustand";

export interface LocalTokenSpeedMetrics {
  readonly messageId: string;
  readonly startedAtMs: number;
  readonly firstTokenAtMs: number | null;
  readonly lastUpdateAtMs: number;
  readonly outputTokens: number;
  readonly tokensPerSecond: number | null;
  readonly ttftSeconds: number | null;
  readonly streaming: boolean;
}

interface LocalTokenSpeedStoreState {
  readonly metricsByMessageId: Readonly<Record<string, LocalTokenSpeedMetrics>>;
  readonly activeStreamMessageId: string | null;
  readonly recordProgress: (input: {
    readonly messageId: string;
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

export const useLocalTokenSpeedStore = create<LocalTokenSpeedStoreState>((set, get) => ({
  metricsByMessageId: {},
  activeStreamMessageId: null,

  recordProgress: ({ messageId, textLength, streaming, startedAtMs, completedAtMs }) => {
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
      startedAtMs: baseStartedAtMs,
      firstTokenAtMs,
      lastUpdateAtMs: nowMs,
      outputTokens,
      tokensPerSecond,
      ttftSeconds,
      streaming,
    };

    const nextActiveId = streaming
      ? messageId
      : get().activeStreamMessageId === messageId
        ? null
        : get().activeStreamMessageId;

    set((state) => ({
      metricsByMessageId: {
        ...state.metricsByMessageId,
        [messageId]: nextEntry,
      },
      activeStreamMessageId: nextActiveId,
    }));
  },
}));

export function selectActiveLocalTokenStream(
  state: LocalTokenSpeedStoreState,
): LocalTokenSpeedMetrics | null {
  const id = state.activeStreamMessageId;
  if (!id) return null;
  const entry = state.metricsByMessageId[id];
  return entry?.streaming ? entry : null;
}
