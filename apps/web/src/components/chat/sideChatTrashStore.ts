import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { useChatTabsStore } from "~/chatTabsStore";

const STORAGE_KEY = "m3.sideChatTrash.v1";
export const SIDE_CHAT_TRASH_RETENTION_DAYS = 30;
export const SIDE_CHAT_TRASH_RETENTION_MS = SIDE_CHAT_TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export interface TrashedThreadEntry {
  readonly environmentId: EnvironmentId;
  /** `null` for regular top-level chats; parent thread ID for side chats. */
  readonly parentThreadId: ThreadId | null;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly deletedAtMs: number;
  readonly expiresAtMs: number;
}

/** @deprecated Use `TrashedThreadEntry`. */
export type TrashedSideChatEntry = TrashedThreadEntry;

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedEntries: readonly TrashedThreadEntry[] = [];
const EMPTY_ENTRIES: readonly TrashedThreadEntry[] = [];
const filteredCache = new Map<
  string,
  { source: readonly TrashedThreadEntry[]; value: readonly TrashedThreadEntry[] }
>();
const idSetCache = new Map<
  string,
  { source: readonly TrashedThreadEntry[]; value: ReadonlySet<ThreadId> }
>();
let cachedKeySet: {
  source: readonly TrashedThreadEntry[];
  value: ReadonlySet<string>;
} | null = null;

function readEntries(): readonly TrashedThreadEntry[] {
  if (typeof window === "undefined") return EMPTY_ENTRIES;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedEntries;
    cachedRaw = raw;
    if (!raw) {
      cachedEntries = EMPTY_ENTRIES;
      return cachedEntries;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedEntries = EMPTY_ENTRIES;
      return cachedEntries;
    }
    cachedEntries = parsed.filter((item): item is TrashedThreadEntry => {
      if (!item || typeof item !== "object") return false;
      const entry = item as Partial<TrashedThreadEntry>;
      return (
        typeof entry.environmentId === "string" &&
        (entry.parentThreadId === null || typeof entry.parentThreadId === "string") &&
        typeof entry.threadId === "string" &&
        typeof entry.title === "string" &&
        typeof entry.deletedAtMs === "number" &&
        typeof entry.expiresAtMs === "number"
      );
    });
    return cachedEntries;
  } catch {
    return EMPTY_ENTRIES;
  }
}

function writeEntries(next: readonly TrashedThreadEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(next);
    window.localStorage.setItem(STORAGE_KEY, serialized);
    cachedRaw = serialized;
    cachedEntries = next;
  } catch {
    cachedEntries = next;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    cachedRaw = undefined;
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

export function moveThreadToTrash(input: {
  readonly environmentId: EnvironmentId;
  readonly parentThreadId: ThreadId | null;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly nowMs?: number;
}): TrashedThreadEntry {
  const deletedAtMs = input.nowMs ?? Date.now();
  const entry: TrashedThreadEntry = {
    environmentId: input.environmentId,
    parentThreadId: input.parentThreadId,
    threadId: input.threadId,
    title: input.title,
    deletedAtMs,
    expiresAtMs: deletedAtMs + SIDE_CHAT_TRASH_RETENTION_MS,
  };
  const current = readEntries().filter(
    (existing) =>
      !(existing.environmentId === input.environmentId && existing.threadId === input.threadId),
  );
  writeEntries([entry, ...current]);
  const key = scopedThreadKey(scopeThreadRef(input.environmentId, input.threadId));
  useChatTabsStore.getState().closeTab(key, null);
  return entry;
}

export function moveSideChatToTrash(input: {
  readonly environmentId: EnvironmentId;
  readonly parentThreadId: ThreadId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly nowMs?: number;
}): TrashedThreadEntry {
  return moveThreadToTrash(input);
}

export function restoreThreadFromTrash(environmentId: EnvironmentId, threadId: ThreadId): void {
  const current = readEntries();
  const next = current.filter(
    (entry) => !(entry.environmentId === environmentId && entry.threadId === threadId),
  );
  if (next.length !== current.length) writeEntries(next);
}

export const restoreSideChatFromTrash = restoreThreadFromTrash;

export function removeThreadFromTrash(environmentId: EnvironmentId, threadId: ThreadId): void {
  restoreThreadFromTrash(environmentId, threadId);
}

export const removeSideChatFromTrash = removeThreadFromTrash;

export function readExpiredTrashedThreads(
  environmentId?: EnvironmentId,
  nowMs: number = Date.now(),
): readonly TrashedThreadEntry[] {
  return readEntries().filter(
    (entry) =>
      (environmentId === undefined || entry.environmentId === environmentId) &&
      entry.expiresAtMs <= nowMs,
  );
}

export function readExpiredTrashedSideChats(
  environmentId: EnvironmentId,
  nowMs: number = Date.now(),
): readonly TrashedThreadEntry[] {
  return readEntries().filter(
    (entry) =>
      entry.environmentId === environmentId &&
      entry.parentThreadId !== null &&
      entry.expiresAtMs <= nowMs,
  );
}

export function useAllTrashedThreads(): readonly TrashedThreadEntry[] {
  return useSyncExternalStore(subscribe, readEntries, () => EMPTY_ENTRIES);
}

export function useAllTrashedThreadKeys(): ReadonlySet<string> {
  const all = useSyncExternalStore(subscribe, readEntries, () => EMPTY_ENTRIES);
  if (cachedKeySet && cachedKeySet.source === all) return cachedKeySet.value;
  const value = new Set<string>();
  for (const entry of all) {
    value.add(scopedThreadKey({ environmentId: entry.environmentId, threadId: entry.threadId }));
  }
  cachedKeySet = { source: all, value };
  return value;
}

export function useTrashedSideChats(
  environmentId: EnvironmentId,
  parentThreadId: ThreadId,
): readonly TrashedThreadEntry[] {
  const all = useSyncExternalStore(subscribe, readEntries, () => EMPTY_ENTRIES);
  const key = `${environmentId}:${parentThreadId}`;
  const cached = filteredCache.get(key);
  if (cached && cached.source === all) return cached.value;
  const value = all.filter(
    (entry) => entry.environmentId === environmentId && entry.parentThreadId === parentThreadId,
  );
  filteredCache.set(key, { source: all, value });
  return value;
}

export function useTrashedSideChatIds(environmentId: EnvironmentId): ReadonlySet<ThreadId> {
  const all = useSyncExternalStore(subscribe, readEntries, () => EMPTY_ENTRIES);
  const cached = idSetCache.get(environmentId);
  if (cached && cached.source === all) return cached.value;
  const value = new Set<ThreadId>();
  for (const entry of all) {
    if (entry.environmentId === environmentId) value.add(entry.threadId);
  }
  idSetCache.set(environmentId, { source: all, value });
  return value;
}

export function formatTrashRemaining(expiresAtMs: number, nowMs: number = Date.now()): string {
  const diffMs = expiresAtMs - nowMs;
  if (diffMs <= 0) return "Expiring";
  const hours = Math.ceil(diffMs / (60 * 60 * 1000));
  if (hours < 24) return `${hours}h left`;
  const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  return `${days}d left`;
}
