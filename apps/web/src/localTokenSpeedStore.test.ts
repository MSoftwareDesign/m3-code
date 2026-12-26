import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  selectActiveLocalTokenStream,
  selectServerComposerTokenSpeed,
  useLocalTokenSpeedStore,
} from "./localTokenSpeedStore";

describe("localTokenSpeedStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T08:00:00.000Z"));
    useLocalTokenSpeedStore.setState({
      showForLocalModels: true,
      showForServerModels: true,
      metricsByMessageId: {},
      activeStreamMessageId: null,
      activeServerStreamMessageId: null,
      latestServerMessageId: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps server model streams out of the local composer pill, feeds server composer pill, and respects toggle preferences", () => {
    const startedAtMs = Date.now();
    const { recordProgress, setShowForLocalModels, setShowForServerModels } =
      useLocalTokenSpeedStore.getState();

    vi.advanceTimersByTime(400);
    recordProgress({
      messageId: "server-msg-1",
      isLocal: false,
      textLength: 40,
      streaming: true,
      startedAtMs,
    });
    vi.advanceTimersByTime(500);
    recordProgress({
      messageId: "server-msg-1",
      isLocal: false,
      textLength: 200,
      streaming: true,
      startedAtMs,
    });

    expect(selectActiveLocalTokenStream(useLocalTokenSpeedStore.getState())).toBeNull();
    expect(selectServerComposerTokenSpeed(useLocalTokenSpeedStore.getState())).toMatchObject({
      messageId: "server-msg-1",
      isLocal: false,
      streaming: true,
    });

    setShowForLocalModels(false);
    setShowForServerModels(false);
    expect(useLocalTokenSpeedStore.getState().showForLocalModels).toBe(false);
    expect(useLocalTokenSpeedStore.getState().showForServerModels).toBe(false);
    expect(selectServerComposerTokenSpeed(useLocalTokenSpeedStore.getState())).toBeNull();
  });

  it("tracks live tok/s while streaming and preserves metrics on completion even with stale completedAtMs", () => {
    const startedAtMs = Date.now();
    const { recordProgress } = useLocalTokenSpeedStore.getState();

    // First token arrives 500ms after run start
    vi.advanceTimersByTime(500);
    recordProgress({
      messageId: "msg-1",
      textLength: 40, // ~10 tokens
      streaming: true,
      startedAtMs,
    });

    expect(selectActiveLocalTokenStream(useLocalTokenSpeedStore.getState())).toMatchObject({
      messageId: "msg-1",
      streaming: true,
      outputTokens: 10,
      ttftSeconds: 0.5,
    });

    // 1 second later, 240 chars (~60 tokens) streamed -> ~60 tok/s
    vi.advanceTimersByTime(1000);
    recordProgress({
      messageId: "msg-1",
      textLength: 240,
      streaming: true,
      startedAtMs,
    });

    const live = selectActiveLocalTokenStream(useLocalTokenSpeedStore.getState());
    expect(live?.tokensPerSecond).toBeCloseTo(60, 0);
    expect(live?.outputTokens).toBe(60);

    // Stream completes with a server updatedAt equal to startedAtMs
    vi.advanceTimersByTime(1000);
    recordProgress({
      messageId: "msg-1",
      textLength: 440, // ~110 tokens over 2s -> 55 tok/s
      streaming: false,
      startedAtMs,
      completedAtMs: startedAtMs,
    });

    expect(selectActiveLocalTokenStream(useLocalTokenSpeedStore.getState())).toBeNull();
    const settled = useLocalTokenSpeedStore.getState().metricsByMessageId["msg-1"];
    expect(settled?.streaming).toBe(false);
    expect(settled?.tokensPerSecond).toBeCloseTo(55, 0);
    expect(settled?.ttftSeconds).toBe(0.5);
    expect(settled?.outputTokens).toBe(110);
  });
});
