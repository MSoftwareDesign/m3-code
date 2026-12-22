import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const SOUND_SECONDS = 0.6;

const audio = { currentTime: 0, started: 0 };

class FakeAudioContext {
  state = "running";
  destination = {};
  get currentTime() {
    return audio.currentTime;
  }
  resume() {
    return Promise.resolve();
  }
  decodeAudioData() {
    return Promise.resolve({ duration: SOUND_SECONDS });
  }
  createBufferSource() {
    return {
      buffer: null,
      connect() {},
      start() {
        audio.started += 1;
      },
    };
  }
}

async function loadUnlocked() {
  const notifications = await import("./threadNotifications");
  notifications.unlockNotificationAudio();
  return notifications;
}

beforeEach(() => {
  vi.resetModules();
  audio.currentTime = 0;
  audio.started = 0;
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(0) })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("playNotificationSound", () => {
  it("preloads both sounds on unlock and reuses them for playback", async () => {
    const { unlockNotificationAudio, playNotificationSound } = await loadUnlocked();
    expect(fetch).toHaveBeenCalledTimes(2);
    unlockNotificationAudio();
    await playNotificationSound("completion", () => true);
    await playNotificationSound("input", () => true);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(audio.started).toBe(2);
  });
});

it("keeps the attention preference separate and falls back to the original alert", async () => {
  const data = new Map<string, string>();
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  } });
  const sounds = await import("./threadNotifications");
  expect(sounds.getAttentionSound()).toBe("default");
  sounds.setEffectiveCompletionSound("chime");
  sounds.setAttentionSound("ping");
  vi.resetModules();
  const restored = await import("./threadNotifications");
  expect(restored.getAttentionSound()).toBe("ping");
  expect(restored.getEffectiveCompletionSound()).toBe("chime");
  data.set("m3.attentionSound.v1", "invalid");
  expect(restored.getAttentionSound()).toBe("default");
});

it("honors the mute check for both kinds of alert", async () => {
  const sounds = await loadUnlocked();
  await sounds.playNotificationSound("input", () => false, "ping");
  await sounds.playNotificationSound("completion", () => false, "glass");
  expect(audio.started).toBe(0);
});
