import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ClientSettings } from "@t3tools/contracts/settings";
import { msg, type Msg } from "gt-react";
import { useSyncExternalStore } from "react";

import completionUrl from "./assets/notification-completion.mp3";
import inputUrl from "./assets/notification-input.mp3";
import popUrl from "./assets/notification-pop.wav?url";

type NotificationMode = ClientSettings["notificationMode"];
export type CompletionSound = ClientSettings["completionSound"];

const COMPLETION_SOUND_STORAGE_KEY = "m3.completionSound.v1";
const ATTENTION_KEY = "m3.attentionSound.v1";
const VALID_COMPLETION_SOUNDS: ReadonlySet<string> = new Set([
  "pop",
  "tap",
  "glass",
  "ping",
  "chime",
  "subtle",
  "default",
]);
const completionSoundListeners = new Set<() => void>();

export function isCompletionSound(value: unknown): value is CompletionSound {
  return typeof value === "string" && VALID_COMPLETION_SOUNDS.has(value);
}

function readStoredCompletionSound(key = COMPLETION_SOUND_STORAGE_KEY): CompletionSound | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw && VALID_COMPLETION_SOUNDS.has(raw) ? (raw as CompletionSound) : null;
  } catch {
    return null;
  }
}

export function getEffectiveCompletionSound(fallback: CompletionSound = "glass"): CompletionSound {
  return readStoredCompletionSound() ?? fallback;
}

export function setEffectiveCompletionSound(
  sound: CompletionSound,
  key = COMPLETION_SOUND_STORAGE_KEY,
): void {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(key, sound);
    } catch {
      // Ignore storage errors (e.g. private mode).
    }
  }
  for (const listener of completionSoundListeners) listener();
}

function subscribeCompletionSound(listener: () => void): () => void {
  completionSoundListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === COMPLETION_SOUND_STORAGE_KEY ||
      event.key === ATTENTION_KEY ||
      event.key === null
    )
      listener();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    completionSoundListeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

export function useCompletionSound(fallback: CompletionSound = "glass"): CompletionSound {
  return useSyncExternalStore(
    subscribeCompletionSound,
    () => getEffectiveCompletionSound(fallback),
    () => fallback,
  );
}

export function getAttentionSound(): CompletionSound {
  return readStoredCompletionSound(ATTENTION_KEY) ?? "default";
}

export function useAttentionSound() {
  return useSyncExternalStore(
    subscribeCompletionSound,
    getAttentionSound,
    () => "default" as const,
  );
}

export function setAttentionSound(sound: CompletionSound) {
  setEffectiveCompletionSound(sound, ATTENTION_KEY);
}

export const COMPLETION_SOUND_LABELS = {
  pop: msg("Pop"),
  tap: msg("Tap"),
  glass: msg("Glass (macOS style)"),
  ping: msg("Ping"),
  chime: msg("Chime"),
  subtle: msg("Subtle"),
  default: msg("Default (M3)"),
} satisfies Record<CompletionSound, string | Msg>;

export const NOTIFICATION_MODE_LABELS = {
  off: msg({ context: "notification setting, no notifications or sound" })`Off`,
  notifications: msg("Notifications only"),
  sound: msg("Sound only"),
  "notifications-and-sound": msg("Notifications with sound"),
} satisfies Record<NotificationMode, string | Msg>;

export function hasNotificationSound(mode: NotificationMode) {
  return mode === "sound" || mode === "notifications-and-sound";
}

export function hasDesktopNotifications(mode: NotificationMode) {
  return mode === "notifications" || mode === "notifications-and-sound";
}

const TAG_HASH_OFFSET_BASIS = 0xcbf29ce484222325n;
const TAG_HASH_PRIME = 0x100000001b3n;
const TAG_HASH_MASK = 0xffffffffffffffffn;

/** Windows drops toast notifications with the 73-character environment/thread tag. */
export function threadNotificationTag(environmentId: EnvironmentId, threadId: ThreadId): string {
  const key = `${environmentId}:${threadId}`;
  let hash = TAG_HASH_OFFSET_BASIS;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= BigInt(key.charCodeAt(index));
    hash = (hash * TAG_HASH_PRIME) & TAG_HASH_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

let originalFavicon: HTMLLinkElement | undefined;
let badgeFavicon: HTMLLinkElement | undefined;

export function setNotificationBadge(count: number) {
  const bridge = window.desktopBridge;
  let image: string | null = null;
  if (count > 0 && (!bridge || bridge.getClientPlatform() === "win32")) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "#e5484d";
      context.beginPath();
      context.arc(32, 32, 28, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = "white";
      context.font = `600 ${count > 9 ? 30 : 40}px "Segoe UI", sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(count > 9 ? "9+" : String(count), 32, 34);
      image = canvas.toDataURL("image/png");
    }
  }
  if (!bridge) {
    if (image) {
      if (!badgeFavicon) {
        originalFavicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]') ?? undefined;
        badgeFavicon = document.createElement("link");
        badgeFavicon.rel = "icon";
        badgeFavicon.type = "image/png";
        badgeFavicon.sizes.value = "64x64";
        originalFavicon?.remove();
        document.head.append(badgeFavicon);
      }
      badgeFavicon.href = image;
    } else if (badgeFavicon) {
      badgeFavicon.remove();
      badgeFavicon = undefined;
      if (originalFavicon) document.head.append(originalFavicon);
      originalFavicon = undefined;
    }
  }
  void bridge?.setNotificationBadge({ count, image }).catch(() => undefined);
}

let audioContext: AudioContext | undefined;
const buffersByContext = new WeakMap<AudioContext, Map<string, Promise<AudioBuffer>>>();
/** When each sound's current playback ends, on the audio context's clock. */
const playingUntil = new Map<string, number>();

function loadNotificationBuffer(context: AudioContext, url: string): Promise<AudioBuffer> {
  let contextBuffers = buffersByContext.get(context);
  if (!contextBuffers) {
    contextBuffers = new Map<string, Promise<AudioBuffer>>();
    buffersByContext.set(context, contextBuffers);
  }
  let buffer = contextBuffers.get(url);
  if (!buffer) {
    buffer = fetch(url)
      .then((response) => response.arrayBuffer())
      .then((data) => context.decodeAudioData(data))
      .catch((error: unknown) => {
        contextBuffers.delete(url);
        throw error;
      });
    contextBuffers.set(url, buffer);
  }
  return buffer;
}

/** Called from a gesture so browsers allow later background playback. */
export function unlockNotificationAudio() {
  // Firefox's dom.webaudio.enabled=false removes AudioContext.
  if (typeof AudioContext === "undefined") return;
  const firstUnlock = audioContext === undefined;
  audioContext ??= new AudioContext();
  void audioContext.resume().catch(() => undefined);
  if (!firstUnlock) return;
  // Fetch and decode during interaction so the first alert is ready when the thread finishes.
  for (const url of [completionUrl, inputUrl, popUrl]) {
    void loadNotificationBuffer(audioContext, url).catch(() => undefined);
  }
}

/** Plays a gentle, macOS-inspired synthesized completion chime via Web Audio. */
function playSynthesizedCompletionSound(
  context: AudioContext,
  sound: Exclude<CompletionSound, "default" | "pop">,
) {
  const now = context.currentTime;
  const playTone = (opts: {
    readonly frequency: number;
    readonly endFrequency?: number;
    readonly startOffset: number;
    readonly duration: number;
    readonly peakGain: number;
    readonly type?: OscillatorType;
  }) => {
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = opts.type ?? "sine";
    const start = now + opts.startOffset;
    osc.frequency.setValueAtTime(opts.frequency, start);
    if (opts.endFrequency !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(opts.endFrequency, start + opts.duration);
    }
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(opts.peakGain, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + opts.duration);
    osc.connect(gain);
    gain.connect(context.destination);
    osc.start(start);
    osc.stop(start + opts.duration + 0.02);
  };

  if (sound === "tap") {
    // Crisp, rounded pitch-sweep tap (macOS Pop style).
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1850, now);
    filter.Q.setValueAtTime(1.1, now);
    filter.connect(context.destination);

    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(780, now + 0.056);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.42, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.088);
    osc.connect(gain);
    gain.connect(filter);
    osc.start(now);
    osc.stop(now + 0.1);

    const overtone = context.createOscillator();
    const overtoneGain = context.createGain();
    overtone.type = "sine";
    overtone.frequency.setValueAtTime(560, now);
    overtone.frequency.exponentialRampToValueAtTime(1260, now + 0.048);
    overtoneGain.gain.setValueAtTime(0.0001, now);
    overtoneGain.gain.linearRampToValueAtTime(0.11, now + 0.004);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.062);
    overtone.connect(overtoneGain);
    overtoneGain.connect(filter);
    overtone.start(now);
    overtone.stop(now + 0.08);
    return 0.12;
  }
  if (sound === "glass") {
    playTone({ frequency: 1318.5, startOffset: 0, duration: 0.4, peakGain: 0.28, type: "sine" });
    playTone({ frequency: 2637, startOffset: 0, duration: 0.26, peakGain: 0.1, type: "sine" });
    playTone({ frequency: 1760, startOffset: 0.065, duration: 0.52, peakGain: 0.24, type: "sine" });
    return 0.6;
  }
  if (sound === "ping") {
    playTone({ frequency: 1046.5, startOffset: 0, duration: 0.36, peakGain: 0.32, type: "sine" });
    playTone({ frequency: 2093, startOffset: 0, duration: 0.2, peakGain: 0.09, type: "sine" });
    return 0.38;
  }
  if (sound === "chime") {
    playTone({ frequency: 523.25, startOffset: 0, duration: 0.3, peakGain: 0.24, type: "sine" });
    playTone({
      frequency: 659.25,
      startOffset: 0.09,
      duration: 0.34,
      peakGain: 0.24,
      type: "sine",
    });
    playTone({
      frequency: 783.99,
      startOffset: 0.18,
      duration: 0.55,
      peakGain: 0.28,
      type: "sine",
    });
    return 0.75;
  }
  // subtle warm marimba-like tap
  playTone({
    frequency: 620,
    endFrequency: 440,
    startOffset: 0,
    duration: 0.18,
    peakGain: 0.28,
    type: "triangle",
  });
  return 0.2;
}

function playFallbackAudioElement(url: string): void {
  if (typeof Audio === "undefined") return;
  try {
    const audio = new Audio(url);
    audio.volume = 0.85;
    void audio.play().catch(() => undefined);
  } catch {
    // Ignore autoplay or unsupported audio errors.
  }
}

const windowAudioContexts = new WeakMap<Window, AudioContext>();

function resolvePreviewAudioContext(targetWindow?: Window): AudioContext | undefined {
  if (targetWindow && targetWindow !== window && !targetWindow.closed) {
    const AudioCtx = (targetWindow as Window & { AudioContext?: typeof AudioContext }).AudioContext;
    if (typeof AudioCtx === "function") {
      let ctx = windowAudioContexts.get(targetWindow);
      if (!ctx || ctx.state === "closed") {
        ctx = new AudioCtx();
        windowAudioContexts.set(targetWindow, ctx);
      }
      return ctx;
    }
  }
  unlockNotificationAudio();
  return audioContext;
}

function audioAssetUrlForSound(sound: "default" | "pop", kind: "completion" | "input"): string {
  if (sound === "pop") return popUrl;
  return kind === "input" ? inputUrl : completionUrl;
}

export async function previewCompletionSound(
  sound: CompletionSound,
  kind: "completion" | "input" = "completion",
  targetWindow?: Window,
) {
  const context = resolvePreviewAudioContext(targetWindow);
  if (!context) {
    if (sound === "default" || sound === "pop") {
      playFallbackAudioElement(audioAssetUrlForSound(sound, kind));
    }
    return;
  }
  if (context.state !== "running") {
    try {
      await context.resume();
    } catch {
      if (sound === "default" || sound === "pop") {
        playFallbackAudioElement(audioAssetUrlForSound(sound, kind));
      }
      return;
    }
  }
  if (sound !== "default" && sound !== "pop") {
    playSynthesizedCompletionSound(context, sound);
    return;
  }
  const url = audioAssetUrlForSound(sound, kind);
  try {
    const buffer = await loadNotificationBuffer(context, url);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
  } catch {
    playFallbackAudioElement(url);
  }
}

export async function playNotificationSound(
  kind: "completion" | "input",
  shouldPlay: () => boolean,
  completionSound: CompletionSound = "default",
) {
  const assetUrl =
    completionSound === "pop" ? popUrl : kind === "completion" ? completionUrl : inputUrl;
  if (!audioContext) unlockNotificationAudio();
  if (!audioContext) {
    if (shouldPlay()) playFallbackAudioElement(assetUrl);
    return;
  }
  if (audioContext.state === "suspended") {
    try {
      await audioContext.resume();
    } catch {
      if (shouldPlay()) playFallbackAudioElement(assetUrl);
      return;
    }
  }
  if (audioContext.state !== "running") {
    if (shouldPlay()) playFallbackAudioElement(assetUrl);
    return;
  }
  const context = audioContext;
  if (completionSound !== "default" && completionSound !== "pop") {
    const slot = `${kind}:synth:${completionSound}`;
    if (!shouldPlay() || context.currentTime < (playingUntil.get(slot) ?? 0)) return;
    const duration = playSynthesizedCompletionSound(context, completionSound);
    playingUntil.set(slot, context.currentTime + duration);
    return;
  }
  try {
    const decoded = await loadNotificationBuffer(context, assetUrl);
    if (!shouldPlay() || context.state !== "running") return;
    // Coalesce same-sound bursts after decode to avoid clipping; input and completion alerts keep separate slots.
    const slot = `${kind}:asset:${assetUrl}`;
    if (context.currentTime < (playingUntil.get(slot) ?? 0)) return;
    const source = context.createBufferSource();
    source.buffer = decoded;
    source.connect(context.destination);
    source.start();
    playingUntil.set(slot, context.currentTime + decoded.duration);
  } catch {
    if (shouldPlay()) {
      playFallbackAudioElement(assetUrl);
    }
  }
}
