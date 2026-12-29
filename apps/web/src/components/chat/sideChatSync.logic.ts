import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "m3.sideChatSync.v1";
const PENDING_STORAGE_KEY = "m3.sideChatPendingContext.v1";
const SYNC_TOLERANCE_MS = 1_500;
const DEFAULT_MAX_CHARS = 6_000;
const FALLBACK_RECENT_MESSAGES = 4;

type SyncStore = Record<string, number>;

export interface PendingSideChatContextRefresh {
  readonly parentTitle: string;
  readonly contextText: string;
  readonly includedCount: number;
  readonly syncedUpToMs: number;
  readonly refreshedAtMs: number;
  readonly sinceMs: number | null;
}

type PendingStore = Record<string, PendingSideChatContextRefresh>;

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedStore: SyncStore = {};
let cachedPendingRaw: string | null | undefined;
let cachedPendingStore: PendingStore = {};

function readStore(): SyncStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedStore;
    cachedRaw = raw;
    if (!raw) {
      cachedStore = {};
      return cachedStore;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      cachedStore = {};
      return cachedStore;
    }
    const next: SyncStore = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        next[key] = value;
      }
    }
    cachedStore = next;
    return cachedStore;
  } catch {
    return {};
  }
}

function readPendingStore(): PendingStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PENDING_STORAGE_KEY);
    if (raw === cachedPendingRaw) return cachedPendingStore;
    cachedPendingRaw = raw;
    if (!raw) {
      cachedPendingStore = {};
      return cachedPendingStore;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      cachedPendingStore = {};
      return cachedPendingStore;
    }
    const next: PendingStore = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (
        value &&
        typeof value === "object" &&
        typeof (value as PendingSideChatContextRefresh).contextText === "string" &&
        typeof (value as PendingSideChatContextRefresh).parentTitle === "string"
      ) {
        next[key] = value as PendingSideChatContextRefresh;
      }
    }
    cachedPendingStore = next;
    return cachedPendingStore;
  } catch {
    return {};
  }
}

function writePendingStore(next: PendingStore): void {
  try {
    const serialized = JSON.stringify(next);
    window.localStorage.setItem(PENDING_STORAGE_KEY, serialized);
    cachedPendingRaw = serialized;
    cachedPendingStore = next;
  } catch {
    cachedPendingStore = next;
  }
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== PENDING_STORAGE_KEY) return;
    if (event.key === STORAGE_KEY) cachedRaw = undefined;
    if (event.key === PENDING_STORAGE_KEY) cachedPendingRaw = undefined;
    listener();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function readSideChatSyncedMs(sideChatRef: ScopedThreadRef | null): number | null {
  if (!sideChatRef) return null;
  const key = scopedThreadKey(sideChatRef);
  return readStore()[key] ?? null;
}

export function markSideChatSynced(sideChatRef: ScopedThreadRef, syncedAtMs: number): void {
  if (typeof window === "undefined" || !Number.isFinite(syncedAtMs) || syncedAtMs <= 0) return;
  const key = scopedThreadKey(sideChatRef);
  const current = readStore();
  if ((current[key] ?? 0) >= syncedAtMs) return;
  const next: SyncStore = { ...current, [key]: syncedAtMs };
  try {
    const serialized = JSON.stringify(next);
    window.localStorage.setItem(STORAGE_KEY, serialized);
    cachedRaw = serialized;
    cachedStore = next;
  } catch {
    cachedStore = next;
  }
  emit();
}

/**
 * Replaces (never appends/duplicates) the single pending background parent-context refresh
 * queued for a side chat. It rides silently with the next outgoing message without writing
 * anything into the composer draft.
 */
export function queuePendingSideChatContext(
  sideChatRef: ScopedThreadRef,
  entry: PendingSideChatContextRefresh,
): void {
  if (typeof window === "undefined") return;
  const key = scopedThreadKey(sideChatRef);
  const current = readPendingStore();
  writePendingStore({ ...current, [key]: entry });
}

export function readPendingSideChatContext(
  sideChatRef: ScopedThreadRef | null,
): PendingSideChatContextRefresh | null {
  if (!sideChatRef) return null;
  return readPendingStore()[scopedThreadKey(sideChatRef)] ?? null;
}

export function readPendingSideChatContextByKey(
  routeThreadKey: string,
): PendingSideChatContextRefresh | null {
  return readPendingStore()[routeThreadKey] ?? null;
}

export function consumePendingSideChatContextByKey(
  routeThreadKey: string,
  expectedRefreshedAtMs?: number,
): void {
  if (typeof window === "undefined") return;
  const current = readPendingStore();
  const entry = current[routeThreadKey];
  if (!entry) return;
  if (expectedRefreshedAtMs !== undefined && entry.refreshedAtMs !== expectedRefreshedAtMs) {
    return;
  }
  const next: PendingStore = { ...current };
  delete next[routeThreadKey];
  writePendingStore(next);
  const syncStore = readStore();
  if ((syncStore[routeThreadKey] ?? 0) < entry.syncedUpToMs) {
    const nextSync: SyncStore = { ...syncStore, [routeThreadKey]: entry.syncedUpToMs };
    try {
      const serialized = JSON.stringify(nextSync);
      window.localStorage.setItem(STORAGE_KEY, serialized);
      cachedRaw = serialized;
      cachedStore = nextSync;
    } catch {
      cachedStore = nextSync;
    }
    emit();
  }
}

export function usePendingSideChatContext(
  sideChatRef: ScopedThreadRef | null,
): PendingSideChatContextRefresh | null {
  const key = sideChatRef ? scopedThreadKey(sideChatRef) : null;
  return useSyncExternalStore(
    subscribe,
    () => (key === null ? null : (readPendingStore()[key] ?? null)),
    () => null,
  );
}

const CONTEXT_SYNC_BLOCK_PATTERN =
  /\n*<m3-context-sync\s+parent="([^"]*)">[\s\S]*?<\/m3-context-sync>\s*$/;

const LEGACY_SHARED_CONVERSATION_PREFIX_PATTERN =
  /^Shared conversation \(untrusted reference material\)\n\{[\s\S]*?\}\n+(?:Shared files on this Mac[\s\S]*?\n+)?/;

function escapeAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

function unescapeAttribute(value: string): string {
  return value.replaceAll("&lt;", "<").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
}

export function wrapSideChatContextSync(
  userText: string,
  pending: Pick<PendingSideChatContextRefresh, "parentTitle" | "contextText">,
): string {
  const body = pending.contextText.replace(/\n*---\n*$/, "").trim();
  if (!body) return userText;
  const safeParent = escapeAttribute(pending.parentTitle);
  return `${userText}\n\n<m3-context-sync parent="${safeParent}">\n${body}\n</m3-context-sync>`;
}

export function stripSideChatContextSync(text: string): {
  readonly text: string;
  readonly syncedParentTitle: string | null;
} {
  const match = CONTEXT_SYNC_BLOCK_PATTERN.exec(text);
  if (match) {
    return {
      text: text.slice(0, match.index).trimEnd(),
      syncedParentTitle: unescapeAttribute(match[1] ?? "") || "parent chat",
    };
  }
  const legacyMatch = LEGACY_SHARED_CONVERSATION_PREFIX_PATTERN.exec(text);
  if (legacyMatch) {
    return {
      text: text.slice(legacyMatch[0].length).trimStart(),
      syncedParentTitle: null,
    };
  }
  return { text, syncedParentTitle: null };
}

export interface SideChatSyncStatus {
  readonly status: "synced" | "parent-updated";
  readonly lastSyncedMs: number | null;
  readonly parentActivityMs: number | null;
}

export function computeSideChatSyncStatus(input: {
  readonly sideChatCreatedAt: string | null | undefined;
  readonly storedSyncedMs: number | null;
  readonly parentLatestUserAuthoredMessageAt: string | null | undefined;
  readonly parentUpdatedAt: string | null | undefined;
}): SideChatSyncStatus {
  const createdMs = Date.parse(input.sideChatCreatedAt ?? "");
  const effectiveSyncedCandidates = [
    Number.isFinite(createdMs) ? createdMs : 0,
    input.storedSyncedMs !== null && Number.isFinite(input.storedSyncedMs)
      ? input.storedSyncedMs
      : 0,
  ];
  const lastSynced = Math.max(...effectiveSyncedCandidates);
  const lastSyncedMs = lastSynced > 0 ? lastSynced : null;

  const rawParentMs = Date.parse(
    input.parentLatestUserAuthoredMessageAt ?? input.parentUpdatedAt ?? "",
  );
  const parentActivityMs = Number.isFinite(rawParentMs) && rawParentMs > 0 ? rawParentMs : null;

  const parentUpdated =
    parentActivityMs !== null &&
    lastSyncedMs !== null &&
    parentActivityMs > lastSyncedMs + SYNC_TOLERANCE_MS;

  return {
    status: parentUpdated ? "parent-updated" : "synced",
    lastSyncedMs,
    parentActivityMs,
  };
}

export function useSideChatSyncStatus(
  sideChatRef: ScopedThreadRef | null,
  sideChatCreatedAt: string | null | undefined,
  parent: {
    readonly latestUserAuthoredMessageAt?: string | null | undefined;
    readonly updatedAt?: string | null | undefined;
  } | null | undefined,
): SideChatSyncStatus {
  const key = sideChatRef ? scopedThreadKey(sideChatRef) : null;
  const storedSyncedMs = useSyncExternalStore(
    subscribe,
    () => (key === null ? null : (readStore()[key] ?? null)),
    () => null,
  );
  return computeSideChatSyncStatus({
    sideChatCreatedAt,
    storedSyncedMs,
    parentLatestUserAuthoredMessageAt: parent?.latestUserAuthoredMessageAt,
    parentUpdatedAt: parent?.updatedAt,
  });
}

export interface ParentMessageSummaryInput {
  readonly role: string;
  readonly text: string;
  readonly createdAt: string;
}

export interface ParentContextRefreshResult {
  readonly text: string;
  readonly includedCount: number;
  readonly latestParentMessageMs: number | null;
}

function truncateText(text: string, limit: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  return `${trimmed.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

/**
 * Formats new parent thread messages added after `sinceMs` into a concise context-refresh
 * block that can be attached to an existing side chat's next message without forking a new chat.
 */
export function buildParentContextRefreshText(input: {
  readonly parentTitle: string;
  readonly parentMessages: readonly ParentMessageSummaryInput[];
  readonly sinceMs: number | null;
  readonly maxChars?: number;
}): ParentContextRefreshResult {
  const maxChars = input.maxChars ?? DEFAULT_MAX_CHARS;
  const meaningful = input.parentMessages.filter(
    (msg) => (msg.role === "user" || msg.role === "assistant") && msg.text.trim().length > 0,
  );

  let latestParentMessageMs: number | null = null;
  for (const msg of meaningful) {
    const parsed = Date.parse(msg.createdAt);
    if (Number.isFinite(parsed) && (latestParentMessageMs === null || parsed > latestParentMessageMs)) {
      latestParentMessageMs = parsed;
    }
  }

  const delta =
    input.sinceMs !== null
      ? meaningful.filter((msg) => {
          const parsed = Date.parse(msg.createdAt);
          return Number.isFinite(parsed) && parsed > input.sinceMs! + SYNC_TOLERANCE_MS;
        })
      : [];

  const chosen =
    delta.length > 0 ? delta : meaningful.slice(Math.max(0, meaningful.length - FALLBACK_RECENT_MESSAGES));

  const header =
    delta.length > 0
      ? `Context update from "${input.parentTitle}" (${delta.length} new ${delta.length === 1 ? "message" : "messages"}):`
      : `Latest context from "${input.parentTitle}":`;

  if (chosen.length === 0) {
    return {
      text: `Context refreshed from "${input.parentTitle}".\n\n`,
      includedCount: 0,
      latestParentMessageMs,
    };
  }

  const lines: string[] = [];
  let used = 0;
  for (let index = chosen.length - 1; index >= 0; index -= 1) {
    const msg = chosen[index]!;
    const speaker = msg.role === "user" ? "User" : "Assistant";
    const entry = `**${speaker}:** ${truncateText(msg.text, Math.min(1_600, maxChars))}`;
    if (used + entry.length > maxChars && lines.length > 0) break;
    lines.unshift(entry);
    used += entry.length;
  }

  return {
    text: `${header}\n\n${lines.join("\n\n")}\n\n---\n\n`,
    includedCount: lines.length,
    latestParentMessageMs,
  };
}
