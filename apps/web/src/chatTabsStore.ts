import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { create } from "zustand";

export interface OpenChatTab {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly projectTitle?: string | undefined;
  /** Temporary single-click preview tab that gets replaced when peeking at other chats. */
  readonly preview?: boolean | undefined;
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
        ...(rec.preview === true ? { preview: true } : {}),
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

export interface IncomingDockDrag {
  readonly key: string;
  readonly title: string;
  readonly insertIndex: number;
  readonly overTabBar: boolean;
}

interface ChatTabsState {
  readonly tabs: readonly OpenChatTab[];
  readonly closed: readonly { tab: OpenChatTab; index: number }[];
  readonly reopenTab: () => OpenChatTab | null;
  readonly incomingDockDrag: IncomingDockDrag | null;
  readonly openTab: (
    ref: ScopedThreadRef,
    meta?: {
      readonly title?: string | undefined;
      readonly projectTitle?: string | undefined;
      readonly insertIndex?: number | undefined;
      readonly preview?: boolean | undefined;
    },
  ) => void;
  readonly pinTab: (key: string) => void;
  readonly updateTabTitle: (ref: ScopedThreadRef, title: string, projectTitle?: string) => void;
  readonly closeTab: (
    key: string,
    activeKey?: string | null,
    remember?: boolean,
  ) => OpenChatTab | null;
  readonly closeOtherTabs: (keepKey: string) => void;
  readonly reorderTab: (fromKey: string, toKey: string) => void;
  readonly setIncomingDockDrag: (drag: IncomingDockDrag | null) => void;
  readonly resetTabsForTests: () => void;
}

export const useChatTabsStore = create<ChatTabsState>((set, get) => ({
  tabs: readInitialTabs(),
  closed: [],
  reopenTab() {
    const [last, ...closed] = get().closed;
    if (!last) return null;
    set({ closed });
    get().openTab(scopeThreadRef(last.tab.environmentId, last.tab.threadId), {
      ...last.tab,
      insertIndex: last.index,
    });
    return last.tab;
  },
  incomingDockDrag: null,

  openTab(ref, meta) {
    const key = scopedThreadKey(ref);
    const title = meta?.title?.trim() || "Untitled chat";
    const projectTitle = meta?.projectTitle?.trim() || undefined;
    const rawInsertIndex = meta?.insertIndex;
    const current = get().tabs;
    if (get().closed.some(({ tab }) => tab.key === key)) {
      set({ closed: get().closed.filter(({ tab }) => tab.key !== key) });
    }
    const existingIndex = current.findIndex((tab) => tab.key === key);
    if (existingIndex >= 0) {
      const existing = current[existingIndex]!;
      const nextTitle = meta?.title?.trim() ? title : existing.title;
      const nextProjectTitle = projectTitle ?? existing.projectTitle;
      const nextPreview = meta?.preview === false ? undefined : existing.preview;
      const updatedTab: OpenChatTab = {
        key: existing.key,
        environmentId: existing.environmentId,
        threadId: existing.threadId,
        title: nextTitle,
        ...(nextProjectTitle ? { projectTitle: nextProjectTitle } : {}),
        ...(nextPreview ? { preview: true } : {}),
      };
      if (typeof rawInsertIndex === "number") {
        const without = current.filter((_, index) => index !== existingIndex);
        const clamped = Math.max(0, Math.min(rawInsertIndex, without.length));
        const next = [...without];
        next.splice(clamped, 0, updatedTab);
        persistTabs(next);
        set({ tabs: next });
        return;
      }
      if (
        existing.title === nextTitle &&
        existing.projectTitle === nextProjectTitle &&
        existing.preview === nextPreview
      ) {
        return;
      }
      const next = current.map((tab, index) => (index === existingIndex ? updatedTab : tab));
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
      ...(meta?.preview === true ? { preview: true } : {}),
    };
    let next: OpenChatTab[];
    if (meta?.preview === true && typeof rawInsertIndex !== "number") {
      const existingPreviewIndex = current.findIndex((tab) => tab.preview === true);
      if (existingPreviewIndex >= 0) {
        next = current.map((tab, index) => (index === existingPreviewIndex ? appended : tab));
      } else {
        next = [...current, appended].slice(-MAX_OPEN_TABS);
      }
    } else if (typeof rawInsertIndex === "number") {
      const clamped = Math.max(0, Math.min(rawInsertIndex, current.length));
      next = [...current];
      next.splice(clamped, 0, appended);
      if (next.length > MAX_OPEN_TABS) {
        next.splice(clamped === 0 ? MAX_OPEN_TABS : 0, 1);
      }
    } else {
      next = [...current, appended].slice(-MAX_OPEN_TABS);
    }
    persistTabs(next);
    set({ tabs: next });
  },

  pinTab(key) {
    const current = get().tabs;
    const index = current.findIndex((tab) => tab.key === key);
    if (index < 0 || !current[index]?.preview) return;
    const target = current[index]!;
    const pinned: OpenChatTab = {
      key: target.key,
      environmentId: target.environmentId,
      threadId: target.threadId,
      title: target.title,
      ...(target.projectTitle ? { projectTitle: target.projectTitle } : {}),
    };
    const next = current.map((tab, i) => (i === index ? pinned : tab));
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

  closeTab(key, activeKey, remember = false) {
    const current = get().tabs;
    const index = current.findIndex((tab) => tab.key === key);
    if (index < 0) return null;
    const next = current.filter((tab) => tab.key !== key);
    persistTabs(next);
    set({
      tabs: next,
      ...(remember
        ? { closed: [{ tab: current[index]!, index }, ...get().closed].slice(0, MAX_OPEN_TABS) }
        : {}),
    });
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
    const removed = current.flatMap((tab, index) => (tab.key === keepKey ? [] : [{ tab, index }]));
    set({ tabs: next, closed: [...removed, ...get().closed].slice(0, MAX_OPEN_TABS) });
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
    const pinnedMoved: OpenChatTab = moved.preview
      ? {
          key: moved.key,
          environmentId: moved.environmentId,
          threadId: moved.threadId,
          title: moved.title,
          ...(moved.projectTitle ? { projectTitle: moved.projectTitle } : {}),
        }
      : moved;
    next.splice(toIndex, 0, pinnedMoved);
    persistTabs(next);
    set({ tabs: next });
  },

  setIncomingDockDrag(drag) {
    const prev = get().incomingDockDrag;
    if (
      prev === drag ||
      (prev &&
        drag &&
        prev.key === drag.key &&
        prev.title === drag.title &&
        prev.insertIndex === drag.insertIndex &&
        prev.overTabBar === drag.overTabBar)
    ) {
      return;
    }
    set({ incomingDockDrag: drag });
  },

  resetTabsForTests() {
    persistTabs([]);
    set({ tabs: [], closed: [], incomingDockDrag: null });
  },
}));
