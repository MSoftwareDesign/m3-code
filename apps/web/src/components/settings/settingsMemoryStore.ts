import { useEffect, useRef } from "react";

const LAST_PATH_KEY = "m3.settings.lastPath.v1";
const SEARCH_QUERY_KEY = "m3.settings.searchQuery.v1";

const scrollTopByPath = new Map<string, number>();

function isRestorableSettingsPath(pathname: string): boolean {
  return pathname.startsWith("/settings/") && pathname !== "/settings/";
}

export function readLastSettingsPath(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(LAST_PATH_KEY);
    return raw && isRestorableSettingsPath(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function writeLastSettingsPath(pathname: string): void {
  if (typeof window === "undefined" || !isRestorableSettingsPath(pathname)) return;
  try {
    window.sessionStorage.setItem(LAST_PATH_KEY, pathname);
  } catch {
    // Ignore storage errors.
  }
}

export function readSettingsSearchQuery(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.sessionStorage.getItem(SEARCH_QUERY_KEY) ?? "";
  } catch {
    return "";
  }
}

export function writeSettingsSearchQuery(query: string): void {
  if (typeof window === "undefined") return;
  try {
    if (query) {
      window.sessionStorage.setItem(SEARCH_QUERY_KEY, query);
    } else {
      window.sessionStorage.removeItem(SEARCH_QUERY_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

export function readSettingsScrollTop(pathname: string): number {
  return scrollTopByPath.get(pathname) ?? 0;
}

export function writeSettingsScrollTop(pathname: string, scrollTop: number): void {
  if (!isRestorableSettingsPath(pathname)) return;
  scrollTopByPath.set(pathname, scrollTop);
}

/** Restores and tracks scroll offset for the active Settings page container. */
export function useSettingsScrollMemory(pathname: string, skipRestore: boolean) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node || skipRestore) return;
    const saved = readSettingsScrollTop(pathname);
    if (saved <= 0) return;
    const frame = window.requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = saved;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pathname, skipRestore]);

  return {
    scrollRef,
    onScroll: (event: React.UIEvent<HTMLDivElement>) => {
      writeSettingsScrollTop(pathname, event.currentTarget.scrollTop);
    },
  };
}
