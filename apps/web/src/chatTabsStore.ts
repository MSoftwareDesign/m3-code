import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { create } from "zustand";

export interface OpenChatTab {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly projectTitle?: string | undefined;
}

const STORAGE_KEY = "m3.openChatTabs.v1";
const MAX_OPEN_TABS = 24;

function readInitialTabs(): OpenChatTab[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const tabs: OpenChatTab[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      if (
        typeof rec.environmentId !== "string" ||
        typeof rec.threadId !== "string" ||
        typeof rec.title !== "string"
      ) {
        continue;
      }
      const ref = scopeThreadRef(rec.environmentId as EnvironmentId, rec.threadId as ThreadId);
      const key = scopedThreadKey(ref);
      if (seen.has(key)) continue;
      seen.add(key);
      tabs.push({
        key,
        environmentId: ref.environmentId,
        threadId: ref.threadId,
        title: rec.title.trim() || "Untitled chat",
        ...(typeof rec.projectTitle === "string" && rec.projectTitle.trim()
          ? { projectTitle: rec.projectTitle.trim() }
          : {}),
      });
      if (tabs.length >= MAX_OPEN_TABS) break;
    }
    return tabs;
  } catch {
    return [];
  }
}

function persistTabs(tabs: readonly OpenChatTab[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tabs));
  } catch {
    // Ignore quota/private-mode storage errors.
  }
}

interface ChatTabsState {
  readonly tabs: readonly OpenChatTab[];
  readonly openTab: (
    ref: ScopedThreadRef,
    meta?: { readonly title?: string | undefined; readonly projectTitle?: string | undefined },
  ) => void;
  readonly updateTabTitle: (ref: ScopedThreadRef, title: string, projectTitle?: string) => void;
  readonly closeTab: (key: string, activeKey?: string | null) => OpenChatTab | null;
  readonly closeOtherTabs: (keepKey: string) => void;
  readonly reorderTab: (fromKey: string, toKey: string) => void;
  readonly resetTabsForTests: () => void;
}

export const useChatTabsStore = create<ChatTabsState>((set, get) => ({
  tabs: readInitialTabs(),

  openTab(ref, meta) {
    const key = scopedThreadKey(ref);
    const title = meta?.title?.trim() || "Untitled chat";
    const projectTitle = meta?.projectTitle?.trim() || undefined;
    const current = get().tabs;
    const existingIndex = current.findIndex((tab) => tab.key === key);
    if (existingIndex >= 0) {
      const existing = current[existingIndex]!;
      const nextTitle = meta?.title?.trim() ? title : existing.title;
      const nextProjectTitle = projectTitle ?? existing.projectTitle;
      if (existing.title === nextTitle && existing.projectTitle === nextProjectTitle) {
        return;
      }
      const next = current.map((tab, index) =>
        index === existingIndex
          ? { ...tab, title: nextTitle, projectTitle: nextProjectTitle }
          : tab,
      );
      persistTabs(next);
      set({ tabs: next });
      return;
    }
    const appended: OpenChatTab = {
      key,
      environmentId: ref.environmentId,
      threadId: ref.threadId,
      title,
      ...(projectTitle ? { projectTitle } : {}),
    };
    const next = [...current, appended].slice(-MAX_OPEN_TABS);
    persistTabs(next);
    set({ tabs: next });
  },

  updateTabTitle(ref, title, projectTitle) {
    const trimmed = title.trim();
    if (!trimmed) return;
    const key = scopedThreadKey(ref);
    const current = get().tabs;
    const existingIndex = current.findIndex((tab) => tab.key === key);
    if (existingIndex < 0) return;
    const existing = current[existingIndex]!;
    const nextProject = projectTitle?.trim() || existing.projectTitle;
    if (existing.title === trimmed && existing.projectTitle === nextProject) return;
    const next = current.map((tab, index) =>
      index === existingIndex ? { ...tab, title: trimmed, projectTitle: nextProject } : tab,
    );
    persistTabs(next);
    set({ tabs: next });
  },

  closeTab(key, activeKey) {
    const current = get().tabs;
    const index = current.findIndex((tab) => tab.key === key);
    if (index < 0) return null;
    const next = current.filter((tab) => tab.key !== key);
    persistTabs(next);
    set({ tabs: next });
    if (activeKey && activeKey !== key) {
      return next.find((tab) => tab.key === activeKey) ?? null;
    }
    if (next.length === 0) return null;
    return next[Math.min(index, next.length - 1)] ?? null;
  },

  closeOtherTabs(keepKey) {
    const current = get().tabs;
    const next = current.filter((tab) => tab.key === keepKey);
    if (next.length === current.length) return;
    persistTabs(next);
    set({ tabs: next });
  },

  reorderTab(fromKey, toKey) {
    if (fromKey === toKey) return;
    const current = get().tabs;
    const fromIndex = current.findIndex((tab) => tab.key === fromKey);
    const toIndex = current.findIndex((tab) => tab.key === toKey);
    if (fromIndex < 0 || toIndex < 0) return;
    const next = [...current];
    const [moved] = next.splice(fromIndex, 1);
    if (!moved) return;
    next.splice(toIndex, 0, moved);
    persistTabs(next);
    set({ tabs: next });
  },

  resetTabsForTests() {
    persistTabs([]);
    set({ tabs: [] });
  },
}));
