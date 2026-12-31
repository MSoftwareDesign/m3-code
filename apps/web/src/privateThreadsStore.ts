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
  readonly lockedThreadIds: ReadonlySet<string>;
  readonly unlockedVaultThreadIds: ReadonlySet<string>;
  readonly touchIdSupported: boolean;
  readonly touchIdSavedThreadIds: ReadonlySet<string>;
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
  readonly lockThreadVault: (
    threadId: string,
    options?: {
      readonly password?: string | undefined;
      readonly maskTitle?: boolean | undefined;
      readonly saveTouchId?: boolean | undefined;
    },
  ) => Promise<{ readonly ok: boolean; readonly error?: string }>;
  readonly unlockThreadVault: (
    threadId: string,
    password: string,
  ) => Promise<{ readonly ok: boolean; readonly error?: string }>;
  readonly unlockThreadVaultWithTouchId: (
    threadId: string,
  ) => Promise<{ readonly ok: boolean; readonly error?: string }>;
  readonly removeThreadVault: (
    threadId: string,
    password?: string,
  ) => Promise<{ readonly ok: boolean; readonly error?: string }>;
  readonly openApplePasswords: () => Promise<boolean>;
}

export const usePrivateThreadsStore = create<PrivateThreadsStoreState>((set, get) => ({
  privateThreadIds: readCachedPrivateThreadIds(),
  lockedThreadIds: new Set(),
  unlockedVaultThreadIds: new Set(),
  touchIdSupported: false,
  touchIdSavedThreadIds: new Set(),
  synced: false,
  syncing: false,
  pendingThreadIds: new Set(),

  syncFromServer: async () => {
    if (get().syncing) return;
    set({ syncing: true });
    try {
      const [privateRes, vaultRes, touchIdStatus] = await Promise.all([
        fetchPrivateThreadsApi("/api/private-threads").catch(() => null),
        fetchPrivateThreadsApi("/api/private-threads/vault").catch(() => null),
        window.desktopBridge?.privateVault?.({ action: "status" }).catch(() => null) ??
          Promise.resolve(null),
      ]);
      const patch: {
        -readonly [K in keyof PrivateThreadsStoreState]?: PrivateThreadsStoreState[K];
      } = {};
      if (privateRes?.ok) {
        const payload = (await privateRes.json()) as { readonly threadIds?: unknown };
        if (Array.isArray(payload.threadIds)) {
          const next = new Set(
            payload.threadIds.filter(
              (entry): entry is string => typeof entry === "string" && entry.length > 0,
            ),
          );
          persistCachedPrivateThreadIds(next);
          patch.privateThreadIds = next;
          patch.synced = true;
        }
      }
      if (vaultRes?.ok) {
        const vault = (await vaultRes.json()) as {
          readonly lockedThreadIds?: unknown;
          readonly unlockedThreadIds?: unknown;
        };
        if (Array.isArray(vault.lockedThreadIds)) {
          patch.lockedThreadIds = new Set(
            vault.lockedThreadIds.filter((x): x is string => typeof x === "string" && x.length > 0),
          );
        }
        if (Array.isArray(vault.unlockedThreadIds)) {
          patch.unlockedVaultThreadIds = new Set(
            vault.unlockedThreadIds.filter(
              (x): x is string => typeof x === "string" && x.length > 0,
            ),
          );
        }
      }
      if (touchIdStatus && typeof touchIdStatus.touchIdSupported === "boolean") {
        patch.touchIdSupported = touchIdStatus.touchIdSupported;
        if (Array.isArray(touchIdStatus.savedThreadIds)) {
          patch.touchIdSavedThreadIds = new Set(touchIdStatus.savedThreadIds);
        }
      }
      if (Object.keys(patch).length > 0) set(patch);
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

  lockThreadVault: async (threadId, options) => {
    const trimmed = threadId.trim();
    if (!trimmed) return { ok: false, error: "Invalid thread ID." };
    try {
      const response = await fetchPrivateThreadsApi("/api/private-threads/vault/lock", {
        threadId: trimmed,
        ...(options?.password ? { password: options.password } : {}),
        ...(typeof options?.maskTitle === "boolean" ? { maskTitle: options.maskTitle } : {}),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        readonly lockedThreadIds?: readonly string[];
        readonly unlockedThreadIds?: readonly string[];
        readonly error?: string;
      };
      if (!response.ok) {
        return { ok: false, error: payload.error ?? `Server returned HTTP ${response.status}` };
      }
      if (options?.saveTouchId && options.password && window.desktopBridge?.privateVault) {
        const tid = await window.desktopBridge.privateVault({
          action: "saveTouchId",
          threadId: trimmed,
          password: options.password,
        });
        if (tid.savedThreadIds) {
          set({ touchIdSavedThreadIds: new Set(tid.savedThreadIds) });
        }
      }
      const nextPrivate = new Set(get().privateThreadIds);
      nextPrivate.add(trimmed);
      persistCachedPrivateThreadIds(nextPrivate);
      set({
        privateThreadIds: nextPrivate,
        lockedThreadIds: new Set(payload.lockedThreadIds ?? [trimmed]),
        unlockedVaultThreadIds: new Set(payload.unlockedThreadIds ?? []),
      });
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not encrypt chat.",
      };
    }
  },

  unlockThreadVault: async (threadId, password) => {
    const trimmed = threadId.trim();
    if (!trimmed || !password) return { ok: false, error: "Password is required." };
    try {
      const response = await fetchPrivateThreadsApi("/api/private-threads/vault/unlock", {
        threadId: trimmed,
        password,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        readonly lockedThreadIds?: readonly string[];
        readonly unlockedThreadIds?: readonly string[];
        readonly error?: string;
      };
      if (!response.ok) {
        return { ok: false, error: payload.error ?? "Incorrect password." };
      }
      set({
        lockedThreadIds: new Set(payload.lockedThreadIds ?? []),
        unlockedVaultThreadIds: new Set(payload.unlockedThreadIds ?? [trimmed]),
      });
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not unlock chat.",
      };
    }
  },

  unlockThreadVaultWithTouchId: async (threadId) => {
    const bridge = window.desktopBridge?.privateVault;
    if (!bridge) return { ok: false, error: "Touch ID is not available." };
    const res = await bridge({
      action: "unlockTouchId",
      threadId,
      reason: "unlock this encrypted private chat",
    });
    if (!res.ok || !res.password) {
      return { ok: false, error: res.error ?? "Touch ID cancelled." };
    }
    return get().unlockThreadVault(threadId, res.password);
  },

  removeThreadVault: async (threadId, password) => {
    const trimmed = threadId.trim();
    if (!trimmed) return { ok: false, error: "Invalid thread ID." };
    try {
      const response = await fetchPrivateThreadsApi("/api/private-threads/vault/remove", {
        threadId: trimmed,
        ...(password ? { password } : {}),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        readonly lockedThreadIds?: readonly string[];
        readonly unlockedThreadIds?: readonly string[];
        readonly error?: string;
      };
      if (!response.ok) {
        return { ok: false, error: payload.error ?? "Could not remove password." };
      }
      if (window.desktopBridge?.privateVault) {
        const tid = await window.desktopBridge.privateVault({
          action: "removeTouchId",
          threadId: trimmed,
        });
        if (tid.savedThreadIds) {
          set({ touchIdSavedThreadIds: new Set(tid.savedThreadIds) });
        }
      }
      set({
        lockedThreadIds: new Set(payload.lockedThreadIds ?? []),
        unlockedVaultThreadIds: new Set(payload.unlockedThreadIds ?? []),
      });
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not remove password.",
      };
    }
  },

  openApplePasswords: async () => {
    const res = await window.desktopBridge?.privateVault?.({ action: "openApplePasswords" });
    return Boolean(res?.ok);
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

export function useIsThreadVaultLocked(threadId: string | null | undefined): boolean {
  useSyncPrivateThreads();
  return usePrivateThreadsStore((state) =>
    threadId ? state.lockedThreadIds.has(threadId) : false,
  );
}

export function useIsThreadVaultUnlocked(threadId: string | null | undefined): boolean {
  useSyncPrivateThreads();
  return usePrivateThreadsStore((state) =>
    threadId ? state.unlockedVaultThreadIds.has(threadId) : false,
  );
}

export function isLocalPrivateModelSlug(model: string | null | undefined): boolean {
  return typeof model === "string" && model.trim().toLowerCase().startsWith("lmstudio/");
}
