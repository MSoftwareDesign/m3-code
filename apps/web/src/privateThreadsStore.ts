import { useEffect } from "react";
import { create } from "zustand";

import { resolvePrimaryEnvironmentHttpUrl } from "./environments/primary";
import { readDesktopPrimaryBearerToken } from "./environments/primary/desktopAuth";

const PRIVATE_THREADS_STORAGE_KEY = "m3code:private-thread-ids:v1";

function readCachedPrivateThreadIds(): ReadonlySet<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(PRIVATE_THREADS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((entry): entry is string => typeof entry === "string" && entry.length > 0),
    );
  } catch {
    return new Set();
  }
}

function persistCachedPrivateThreadIds(ids: ReadonlySet<string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PRIVATE_THREADS_STORAGE_KEY, JSON.stringify([...ids].toSorted()));
  } catch {
    // Ignore storage quota errors.
  }
}

async function fetchPrivateThreadsApi(
  path: string,
  body?: Record<string, unknown>,
): Promise<Response> {
  const url = resolvePrimaryEnvironmentHttpUrl(path);
  const sameOriginBrowser =
    typeof window !== "undefined" &&
    window.desktopBridge === undefined &&
    window.location.origin.startsWith("http") &&
    new URL(url).origin === window.location.origin;
  const token = sameOriginBrowser ? null : await readDesktopPrimaryBearerToken().catch(() => null);
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  return fetch(url, {
    method: body ? "POST" : "GET",
    credentials: sameOriginBrowser ? "include" : "omit",
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

interface PrivateThreadsStoreState {
  readonly privateThreadIds: ReadonlySet<string>;
  readonly synced: boolean;
  readonly syncing: boolean;
  readonly pendingThreadIds: ReadonlySet<string>;
  readonly syncFromServer: () => Promise<void>;
  readonly setThreadPrivateMode: (
    threadId: string,
    privateMode: boolean,
  ) => Promise<{ readonly ok: boolean; readonly error?: string }>;
  readonly purgePrivateThread: (
    threadId: string,
  ) => Promise<{ readonly ok: boolean; readonly error?: string }>;
}

export const usePrivateThreadsStore = create<PrivateThreadsStoreState>((set, get) => ({
  privateThreadIds: readCachedPrivateThreadIds(),
  synced: false,
  syncing: false,
  pendingThreadIds: new Set(),

  syncFromServer: async () => {
    if (get().syncing) return;
    set({ syncing: true });
    try {
      const response = await fetchPrivateThreadsApi("/api/private-threads");
      if (!response.ok) return;
      const payload = (await response.json()) as { readonly threadIds?: unknown };
      if (!Array.isArray(payload.threadIds)) return;
      const next = new Set(
        payload.threadIds.filter(
          (entry): entry is string => typeof entry === "string" && entry.length > 0,
        ),
      );
      persistCachedPrivateThreadIds(next);
      set({ privateThreadIds: next, synced: true });
    } catch {
      // Offline / test environment without primary HTTP backend: keep cached state.
    } finally {
      set({ syncing: false });
    }
  },

  setThreadPrivateMode: async (threadId, privateMode) => {
    const trimmed = threadId.trim();
    if (!trimmed) return { ok: false, error: "Invalid thread ID." };
    const previous = new Set(get().privateThreadIds);
    const optimistic = new Set(previous);
    if (privateMode) optimistic.add(trimmed);
    else optimistic.delete(trimmed);

    const nextPending = new Set(get().pendingThreadIds);
    nextPending.add(trimmed);
    persistCachedPrivateThreadIds(optimistic);
    set({ privateThreadIds: optimistic, pendingThreadIds: nextPending });

    try {
      const response = await fetchPrivateThreadsApi("/api/private-threads", {
        threadId: trimmed,
        privateMode,
      });
      if (!response.ok) {
        const message = `Server returned HTTP ${response.status}`;
        persistCachedPrivateThreadIds(previous);
        set({ privateThreadIds: previous });
        return { ok: false, error: message };
      }
      const payload = (await response.json()) as { readonly threadIds?: unknown };
      if (Array.isArray(payload.threadIds)) {
        const confirmed = new Set(
          payload.threadIds.filter(
            (entry): entry is string => typeof entry === "string" && entry.length > 0,
          ),
        );
        persistCachedPrivateThreadIds(confirmed);
        set({ privateThreadIds: confirmed, synced: true });
      }
      return { ok: true };
    } catch (error) {
      persistCachedPrivateThreadIds(previous);
      set({ privateThreadIds: previous });
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not update Private Mode.",
      };
    } finally {
      const cleaned = new Set(get().pendingThreadIds);
      cleaned.delete(trimmed);
      set({ pendingThreadIds: cleaned });
    }
  },

  purgePrivateThread: async (threadId) => {
    const trimmed = threadId.trim();
    if (!trimmed) return { ok: false, error: "Invalid thread ID." };
    const nextPending = new Set(get().pendingThreadIds);
    nextPending.add(trimmed);
    set({ pendingThreadIds: nextPending });

    try {
      const response = await fetchPrivateThreadsApi("/api/private-threads/purge", {
        threadId: trimmed,
      });
      if (!response.ok) {
        return { ok: false, error: `Server returned HTTP ${response.status}` };
      }
      const payload = (await response.json()) as { readonly threadIds?: unknown };
      const next = new Set(get().privateThreadIds);
      next.delete(trimmed);
      if (Array.isArray(payload.threadIds)) {
        next.clear();
        for (const entry of payload.threadIds) {
          if (typeof entry === "string" && entry.length > 0) next.add(entry);
        }
      }
      persistCachedPrivateThreadIds(next);
      set({ privateThreadIds: next, synced: true });
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not permanently delete chat.",
      };
    } finally {
      const cleaned = new Set(get().pendingThreadIds);
      cleaned.delete(trimmed);
      set({ pendingThreadIds: cleaned });
    }
  },
}));

/** Ensures the client store has synced Private Mode thread IDs from the server once. */
export function useSyncPrivateThreads(): void {
  const synced = usePrivateThreadsStore((state) => state.synced);
  const syncFromServer = usePrivateThreadsStore((state) => state.syncFromServer);
  useEffect(() => {
    if (!synced) {
      void syncFromServer();
    }
  }, [synced, syncFromServer]);
}

export function useIsThreadPrivate(threadId: string | null | undefined): boolean {
  useSyncPrivateThreads();
  return usePrivateThreadsStore((state) =>
    threadId ? state.privateThreadIds.has(threadId) : false,
  );
}

export function isLocalPrivateModelSlug(model: string | null | undefined): boolean {
  return typeof model === "string" && model.trim().toLowerCase().startsWith("lmstudio/");
}
