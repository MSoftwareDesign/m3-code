import { msg } from "gt-react";
import { m } from "../../i18n/messages";
import { useSyncExternalStore } from "react";

import { stripSideChatContextSync } from "./sideChatSync.logic";

export type ShareDefaultTab = "live" | "handoff" | "export";
export type ShareDialogTab = ShareDefaultTab | "import" | "machines";
export type ShareMessageLimit = "all" | "20" | "10";

export interface SharePreferences {
  readonly defaultTab: ShareDefaultTab;
  readonly redactLocalPaths: boolean;
  readonly includeMetadata: boolean;
  readonly includeTimestamps: boolean;
  readonly messageLimit: ShareMessageLimit;
}

export const DEFAULT_SHARE_PREFERENCES: SharePreferences = {
  defaultTab: "live",
  redactLocalPaths: true,
  includeMetadata: true,
  includeTimestamps: false,
  messageLimit: "all",
};

const SHARE_PREFS_STORAGE_KEY = "m3.sharePreferences.v1";
const HANDOFF_CODE_PREFIX = "m3chat:v1:";

const prefListeners = new Set<() => void>();
let cachedRawPrefs: string | null | undefined;
let cachedPrefs: SharePreferences = DEFAULT_SHARE_PREFERENCES;

function parseSharePreferences(raw: string | null): SharePreferences {
  if (!raw) return DEFAULT_SHARE_PREFERENCES;
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof SharePreferences, unknown>>;
    if (!parsed || typeof parsed !== "object") return DEFAULT_SHARE_PREFERENCES;
    const defaultTab: ShareDefaultTab =
      parsed.defaultTab === "live" ||
      parsed.defaultTab === "handoff" ||
      parsed.defaultTab === "export"
        ? parsed.defaultTab
        : DEFAULT_SHARE_PREFERENCES.defaultTab;
    const messageLimit: ShareMessageLimit =
      parsed.messageLimit === "all" || parsed.messageLimit === "20" || parsed.messageLimit === "10"
        ? parsed.messageLimit
        : DEFAULT_SHARE_PREFERENCES.messageLimit;
    return {
      defaultTab,
      redactLocalPaths:
        typeof parsed.redactLocalPaths === "boolean"
          ? parsed.redactLocalPaths
          : DEFAULT_SHARE_PREFERENCES.redactLocalPaths,
      includeMetadata:
        typeof parsed.includeMetadata === "boolean"
          ? parsed.includeMetadata
          : DEFAULT_SHARE_PREFERENCES.includeMetadata,
      includeTimestamps:
        typeof parsed.includeTimestamps === "boolean"
          ? parsed.includeTimestamps
          : DEFAULT_SHARE_PREFERENCES.includeTimestamps,
      messageLimit,
    };
  } catch {
    return DEFAULT_SHARE_PREFERENCES;
  }
}

export function readSharePreferences(): SharePreferences {
  if (typeof window === "undefined") return DEFAULT_SHARE_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(SHARE_PREFS_STORAGE_KEY);
    if (raw === cachedRawPrefs) return cachedPrefs;
    cachedRawPrefs = raw;
    cachedPrefs = parseSharePreferences(raw);
    return cachedPrefs;
  } catch {
    return DEFAULT_SHARE_PREFERENCES;
  }
}

export function updateSharePreferences(patch: Partial<SharePreferences>): SharePreferences {
  const next: SharePreferences = { ...readSharePreferences(), ...patch };
  cachedPrefs = next;
  if (typeof window !== "undefined") {
    try {
      const serialized = JSON.stringify(next);
      window.localStorage.setItem(SHARE_PREFS_STORAGE_KEY, serialized);
      cachedRawPrefs = serialized;
    } catch {
      // Ignore storage write errors (e.g. private browsing).
    }
  }
  for (const listener of prefListeners) listener();
  return next;
}

function subscribeSharePreferences(listener: () => void): () => void {
  prefListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === SHARE_PREFS_STORAGE_KEY || event.key === null) {
      cachedRawPrefs = undefined;
      listener();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    prefListeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

export function useSharePreferences(): SharePreferences {
  return useSyncExternalStore(
    subscribeSharePreferences,
    readSharePreferences,
    () => DEFAULT_SHARE_PREFERENCES,
  );
}

/**
 * Scrubs local OS home directory paths (macOS `/Users/<name>/`, Linux `/home/<name>/`,
 * Windows `C:\Users\<name>\`) so shared threads don't leak local usernames.
 */
export function redactLocalPathsInText(text: string): string {
  return text
    .replace(/(?:\/Users|\/home)\/[^/\s"'`<>|]+(?=\/|$|\s|["'`<>|,;:)\]])/g, "~")
    .replace(/[A-Za-z]:\\Users\\[^\\\s"'`<>|]+(?=\\|$|\s|["'`<>|,;:)\]])/g, "~");
}

export interface SharedThreadMessageInput {
  readonly role: string;
  readonly text: string;
  readonly createdAt: string;
}

export interface SharedThreadMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly createdAt?: string | undefined;
}

export interface SharedThreadBundle {
  readonly format: "m3-shared-thread";
  readonly version: 1;
  readonly exportedAt: string;
  readonly title: string;
  readonly projectTitle?: string | undefined;
  readonly branch?: string | undefined;
  readonly totalMessageCount: number;
  readonly messages: readonly SharedThreadMessage[];
}

export function buildSharedThreadBundle(
  input: {
    readonly title: string;
    readonly projectTitle?: string | null | undefined;
    readonly branch?: string | null | undefined;
    readonly messages: readonly SharedThreadMessageInput[];
    readonly exportedAt?: string | undefined;
  },
  prefs: SharePreferences,
): SharedThreadBundle {
  const cleanText = (value: string) => {
    const stripped = stripSideChatContextSync(value).text.trim();
    return prefs.redactLocalPaths ? redactLocalPathsInText(stripped) : stripped;
  };

  const meaningful = input.messages
    .filter((entry) => entry.role === "user" || entry.role === "assistant")
    .map((entry) => ({
      role: entry.role as "user" | "assistant",
      text: cleanText(entry.text),
      createdAt: entry.createdAt,
    }))
    .filter((entry) => entry.text.length > 0);

  const limit =
    prefs.messageLimit === "10" ? 10 : prefs.messageLimit === "20" ? 20 : meaningful.length;
  const sliced = meaningful.slice(Math.max(0, meaningful.length - limit));

  const messages: SharedThreadMessage[] = sliced.map((entry) => ({
    role: entry.role,
    text: entry.text,
    ...(prefs.includeTimestamps && entry.createdAt ? { createdAt: entry.createdAt } : {}),
  }));

  const rawTitle = input.title.trim() || m(msg("Shared Chat"));
  const safeTitle = prefs.redactLocalPaths ? redactLocalPathsInText(rawTitle) : rawTitle;
  const safeProject =
    prefs.includeMetadata && input.projectTitle?.trim()
      ? prefs.redactLocalPaths
        ? redactLocalPathsInText(input.projectTitle.trim())
        : input.projectTitle.trim()
      : undefined;
  const safeBranch =
    prefs.includeMetadata && input.branch?.trim() ? input.branch.trim() : undefined;

  return {
    format: "m3-shared-thread",
    version: 1,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    title: safeTitle,
    ...(safeProject ? { projectTitle: safeProject } : {}),
    ...(safeBranch ? { branch: safeBranch } : {}),
    totalMessageCount: meaningful.length,
    messages,
  };
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export function buildShareMarkdown(bundle: SharedThreadBundle, prefs: SharePreferences): string {
  const lines: string[] = [`# ${bundle.title}`];
  const meta: string[] = [];
  if (prefs.includeMetadata) {
    if (bundle.projectTitle) meta.push(`Project: ${bundle.projectTitle}`);
    if (bundle.branch) meta.push(`Branch: \`${bundle.branch}\``);
  }
  if (bundle.totalMessageCount > bundle.messages.length) {
    meta.push(`Showing latest ${bundle.messages.length} of ${bundle.totalMessageCount} messages`);
  }
  if (meta.length > 0) {
    lines.push("", `_${meta.join(" · ")}_`);
  }
  lines.push("");

  if (bundle.messages.length === 0) {
    lines.push("_No messages in this conversation yet._");
    return lines.join("\n");
  }

  for (const message of bundle.messages) {
    const speaker = message.role === "user" ? "You" : "Assistant";
    const timeSuffix =
      prefs.includeTimestamps && message.createdAt
        ? ` _(${formatShortTime(message.createdAt)})_`
        : "";
    lines.push(`### ${speaker}${timeSuffix}`, "", message.text, "");
  }

  return lines.join("\n").trimEnd();
}

/**
 * Builds a clean, self-contained continuation prompt so a collaborator can paste it into
 * their own AI client / M3 Code using their own subscription and continue seamlessly.
 */
export function buildShareHandoffPrompt(
  bundle: SharedThreadBundle,
  prefs: SharePreferences,
): string {
  const headerLines: string[] = [`I'm continuing a shared conversation titled "${bundle.title}".`];
  if (prefs.includeMetadata && (bundle.projectTitle || bundle.branch)) {
    const details = [
      bundle.projectTitle ? `project "${bundle.projectTitle}"` : null,
      bundle.branch ? `branch \`${bundle.branch}\`` : null,
    ]
      .filter(Boolean)
      .join(" on ");
    headerLines.push(`Context: ${details}.`);
  }
  if (bundle.totalMessageCount > bundle.messages.length) {
    headerLines.push(
      `(Includes the latest ${bundle.messages.length} of ${bundle.totalMessageCount} messages.)`,
    );
  }

  const transcript = bundle.messages
    .map((message) => {
      const role = message.role === "user" ? "User" : "Assistant";
      const time =
        prefs.includeTimestamps && message.createdAt
          ? ` [${formatShortTime(message.createdAt)}]`
          : "";
      return `**${role}${time}:**\n${message.text}`;
    })
    .join("\n\n---\n\n");

  return [
    headerLines.join(" "),
    "",
    "<shared-thread-context>",
    transcript || "(No messages yet.)",
    "</shared-thread-context>",
    "",
    "Please review the shared conversation context above and wait for (or respond to) my next instruction below:",
    "",
  ].join("\n");
}

function utf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToUtf8(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const mod = padded.length % 4;
  const full = mod === 0 ? padded : padded + "=".repeat(4 - mod);
  const binary = atob(full);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function encodeShareHandoffCode(bundle: SharedThreadBundle): string {
  return `${HANDOFF_CODE_PREFIX}${utf8ToBase64Url(JSON.stringify(bundle))}`;
}

function validateSharedThreadBundle(value: unknown): SharedThreadBundle | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<SharedThreadBundle>;
  if (candidate.format !== "m3-shared-thread" || candidate.version !== 1) return null;
  if (typeof candidate.title !== "string" || !Array.isArray(candidate.messages)) return null;

  const messages: SharedThreadMessage[] = [];
  for (const entry of candidate.messages) {
    if (!entry || typeof entry !== "object") continue;
    const msg = entry as Partial<SharedThreadMessage>;
    if ((msg.role === "user" || msg.role === "assistant") && typeof msg.text === "string") {
      messages.push({
        role: msg.role,
        text: msg.text,
        ...(typeof msg.createdAt === "string" ? { createdAt: msg.createdAt } : {}),
      });
    }
  }

  return {
    format: "m3-shared-thread",
    version: 1,
    exportedAt:
      typeof candidate.exportedAt === "string" ? candidate.exportedAt : new Date().toISOString(),
    title: candidate.title.trim() || m(msg("Shared Chat")),
    ...(typeof candidate.projectTitle === "string" && candidate.projectTitle.trim()
      ? { projectTitle: candidate.projectTitle.trim() }
      : {}),
    ...(typeof candidate.branch === "string" && candidate.branch.trim()
      ? { branch: candidate.branch.trim() }
      : {}),
    totalMessageCount:
      typeof candidate.totalMessageCount === "number"
        ? candidate.totalMessageCount
        : messages.length,
    messages,
  };
}

/**
 * Parses either an `m3chat:v1:...` handoff code or a `.m3chat.json` JSON bundle string.
 */
export function parseSharedThreadInput(raw: string): SharedThreadBundle | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.startsWith(HANDOFF_CODE_PREFIX)) {
      const encoded = trimmed.slice(HANDOFF_CODE_PREFIX.length).replace(/\s+/g, "");
      const decoded = base64UrlToUtf8(encoded);
      return validateSharedThreadBundle(JSON.parse(decoded));
    }
    return validateSharedThreadBundle(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

export function safeShareFilename(title: string, ext: "md" | "m3chat.json"): string {
  const slug =
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "shared-chat";
  return `${slug}.${ext}`;
}
