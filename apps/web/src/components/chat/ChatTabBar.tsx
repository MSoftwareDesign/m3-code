import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { LockIcon, PanelTopIcon, PlusIcon, XIcon } from "lucide-react";
import {
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { BackgroundThreadContext } from "./backgroundThread";
import { useAllTrashedThreadKeys } from "./sideChatTrashStore";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useChatTabsStore, type OpenChatTab } from "../../chatTabsStore";
import { usePrivateThreadsStore } from "../../privateThreadsStore";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { isPreviewFocused } from "../../lib/previewFocus";
import { isInSideChatPane } from "../../lib/sideChatPane";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { cn, isMacPlatform } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { useThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { sharedTitleForThread, useRooms } from "../rooms/rooms";
import { popOutThread } from "../../threadPopoutActions";
import { threadPopoutsSupported } from "../../threadPopoutStore";
import { useUiStateStore } from "../../uiStateStore";
import { resolveThreadListV2Status } from "@t3tools/client-runtime/state/thread-list";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";

interface ChatTabBarProps {
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly activeThreadTitle: string | null;
  readonly activeProjectTitle?: string | undefined;
  readonly isServerThread: boolean;
  readonly onOpenTab: (ref: ScopedThreadRef) => void;
  readonly onNewTab?: (() => void) | undefined;
  readonly onNewSideChat?: (() => void) | undefined;
  readonly onCloseActiveSideChat?: (() => void) | undefined;
}

const POPOUT_DRAG_VERTICAL_THRESHOLD_PX = 54;
const TAB_SLIDE_TRANSITION = "transform 230ms cubic-bezier(0.22, 1, 0.36, 1)";
const TAB_REORDER_HYSTERESIS_RATIO = 0.14;

const TAB_DOT_CLASS_NAME = {
  working: "m3-soft-pulse bg-info",
  waiting: "bg-amber-400",
  unread: "bg-success",
  attention: "bg-warning",
  failed: "bg-error",
} as const;

function isModKey(event: KeyboardEvent): boolean {
  const isMac = typeof navigator !== "undefined" && isMacPlatform(navigator.platform);
  return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/**
 * Browser-style open chat tab strip with Brave/Chrome-style smooth live cursor tracking
 * and FLIP-animated neighbor sliding.
 * - Click tabs to switch chats instantly without needing separate windows.
 * - Drag tabs horizontally to smoothly slide & reorder, or pull downward/outward to pop out.
 * - Supports ⌘W (close the active main tab), ⌘T (new chat tab),
 *   ⌘1–⌘9 (jump to tab), and ⌘⇧[ / ⌘⇧] (previous / next tab).
 */
export function ChatTabBar({
  activeThreadRef,
  activeThreadTitle,
  activeProjectTitle,
  onOpenTab,
  onNewTab,
  onNewSideChat,
  onCloseActiveSideChat,
}: ChatTabBarProps) {
  const gt = useGT();
  const background = use(BackgroundThreadContext);
  const tabs = useChatTabsStore((state) => state.tabs);
  const incomingDockDrag = useChatTabsStore((state) => state.incomingDockDrag);
  const openTab = useChatTabsStore((state) => state.openTab);
  const pinTab = useChatTabsStore((state) => state.pinTab);
  const closeTab = useChatTabsStore((state) => state.closeTab);
  const closeOtherTabs = useChatTabsStore((state) => state.closeOtherTabs);
  const reorderTab = useChatTabsStore((state) => state.reorderTab);
  const privateThreadIds = usePrivateThreadsStore((state) => state.privateThreadIds);
  const threadShells = useThreadShells();
  const trashedThreadKeys = useAllTrashedThreadKeys();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const roomsEntries = useRooms((state) => state.entries);
  const roomsMemberships = useRooms((state) => state.memberships);
  const roomsIgnored = useRooms((state) => state.ignored);
  const roomsArchived = useRooms((state) => state.archived);
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);

  // Track only which tab key is actively being dragged so pointermove never triggers React re-renders.
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dropPreview, setDropPreview] = useState<{ x: number; y: number; title: string } | null>(
    null,
  );
  const [modKeyHeld, setModKeyHeld] = useState(false);
  const [tabBarWidth, setTabBarWidth] = useState(960);

  const tabBarRef = useRef<HTMLDivElement>(null);
  const tabNodesRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const suppressClick = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const dragOriginRef = useRef<{
    readonly key: string;
    readonly tab: OpenChatTab;
    readonly pointerId: number;
    readonly grabOffsetX: number;
    readonly startX: number;
    readonly startY: number;
    lastClientX: number;
    lastClientY: number;
    lastDx: number;
    barLeft: number;
    barScrollLeft: number;
    slots: Array<{ readonly key: string; readonly left: number; readonly width: number }>;
    popOutActive: boolean;
    active: boolean;
  } | null>(null);

  // Measure each tab's untransformed layout slot ONCE on drag start and after a reorder (0 reflows per pointermove).
  const measureDragSlots = () => {
    const bar = tabBarRef.current;
    const barLeft = bar ? bar.getBoundingClientRect().left : 0;
    const barScrollLeft = bar ? bar.scrollLeft : 0;
    const currentTabs = useChatTabsStore.getState().tabs;
    const slots: Array<{ readonly key: string; readonly left: number; readonly width: number }> =
      [];
    for (const tab of currentTabs) {
      const node = tabNodesRef.current.get(tab.key);
      if (!node) continue;
      slots.push({
        key: tab.key,
        left: barLeft + node.offsetLeft - barScrollLeft,
        width: node.offsetWidth,
      });
    }
    return { barLeft, barScrollLeft, slots };
  };

  // Show ⌘1–⌘9 tab shortcut badges only while holding ⌘ (or Ctrl on non-macOS),
  // matching the sidebar's brief hold threshold so quick ⌘C/⌘V shortcuts never flash.
  useEffect(() => {
    const isMac = typeof navigator !== "undefined" && isMacPlatform(navigator.platform);
    const matchesHoldKey = (event: KeyboardEvent) =>
      isMac ? event.key === "Meta" : event.key === "Control";
    let showTimer: ReturnType<typeof setTimeout> | undefined;
    const clearTimer = () => {
      if (showTimer !== undefined) {
        clearTimeout(showTimer);
        showTimer = undefined;
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (matchesHoldKey(event) && !event.altKey && !event.shiftKey) {
        if (showTimer === undefined) {
          showTimer = setTimeout(() => {
            showTimer = undefined;
            setModKeyHeld(true);
          }, 160);
        }
      } else {
        // Any combo key (like ⌘C, ⌘V, ⌘W) cancels a pending hold reveal.
        clearTimer();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (matchesHoldKey(event)) {
        clearTimer();
        setModKeyHeld(false);
      }
    };
    const reset = () => {
      clearTimer();
      setModKeyHeld(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      clearTimer();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", reset);
      document.removeEventListener("visibilitychange", reset);
    };
  }, []);

  // Track tab bar width so very crowded tabs collapse to showing only ⌘N while holding ⌘.
  useLayoutEffect(() => {
    const node = tabBarRef.current;
    if (!node) return;
    const measure = () => {
      const width = node.getBoundingClientRect().width;
      if (width > 0) setTabBarWidth(width);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, [tabs.length]);

  const activeKey = activeThreadRef ? scopedThreadKey(activeThreadRef) : null;
  const isMacUi = typeof navigator !== "undefined" && isMacPlatform(navigator.platform);
  const avgTabWidth = tabs.length > 0 ? (tabBarWidth - 40) / tabs.length : 200;
  const compactShortcutOnly = modKeyHeld && avgTabWidth < 92;

  // Automatically track any opened server thread in the browser tab bar and keep its title live.
  useEffect(() => {
    if (background || !activeThreadRef) return;
    const activeShell = threadShells.find(
      (shell) =>
        shell.environmentId === activeThreadRef.environmentId &&
        shell.id === activeThreadRef.threadId,
    );
    const activeKeyForOpen = scopedThreadKey(activeThreadRef);
    if (
      trashedThreadKeys.has(activeKeyForOpen) ||
      (activeShell &&
        (activeShell.deletedAt != null ||
          activeShell.archivedAt != null ||
          activeShell.lineage.sideChat === true))
    )
      return;
    openTab(activeThreadRef, {
      title: activeThreadTitle ?? undefined,
      projectTitle: activeProjectTitle,
      preview: true,
    });
  }, [
    activeProjectTitle,
    activeThreadRef,
    activeThreadTitle,
    background,
    openTab,
    threadShells,
    trashedThreadKeys,
  ]);

  const activeDraftPrompt = useComposerDraftStore((state) =>
    activeKey ? (state.draftsByThreadKey[activeKey]?.prompt ?? "") : "",
  );
  const activeIsRunning = activeThreadRef
    ? threadShells.some(
        (shell) =>
          shell.environmentId === activeThreadRef.environmentId &&
          shell.id === activeThreadRef.threadId &&
          shell.runtime?.status === "running",
      )
    : false;
  useEffect(() => {
    if (!activeKey) return;
    const activeTab = tabs.find((tab) => tab.key === activeKey);
    if (!activeTab?.preview) return;
    if (activeDraftPrompt.trim().length > 0 || activeIsRunning) {
      pinTab(activeKey);
    }
  }, [activeDraftPrompt, activeIsRunning, activeKey, pinTab, tabs]);

  const hadLoadedThreadsRef = useRef(false);
  if (threadShells.length > 0) {
    hadLoadedThreadsRef.current = true;
  }

  // Automatically close browser tabs whose threads or parent projects were deleted, trashed, or archived
  // (including shared chats) so stale ghost tabs never stay open after delete/archive.
  useEffect(() => {
    if (threadShells.length === 0 && !hadLoadedThreadsRef.current) return;
    const liveKeys = new Set<string>();
    for (const shell of threadShells) {
      if (shell.deletedAt != null || shell.archivedAt != null) continue;
      const key = scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id));
      if (trashedThreadKeys.has(key)) continue;
      liveKeys.add(key);
    }
    const deadSharedThreadIds = new Set<string>();
    for (const [roomId, membership] of Object.entries(roomsMemberships)) {
      const roomIgnored = roomsIgnored.includes(roomId);
      for (const [chatId, localThreadId] of Object.entries(membership.groupThreads ?? {})) {
        const sharedKey = `${roomId}:${chatId}`;
        if (
          roomIgnored ||
          roomsArchived.includes(sharedKey) ||
          roomsEntries.some((e) => e.room === roomId && e.chat === chatId && e.kind === "delete")
        ) {
          deadSharedThreadIds.add(localThreadId);
        }
      }
    }
    const currentTabs = useChatTabsStore.getState().tabs;
    let activeWasClosed = false;
    let nextActiveTab: OpenChatTab | null = null;
    for (const tab of currentTabs) {
      const isTrashed = trashedThreadKeys.has(tab.key);
      const isDeadShared =
        tab.environmentId === primaryEnvironmentId && deadSharedThreadIds.has(tab.threadId);
      if (
        !isTrashed &&
        !isDeadShared &&
        (liveKeys.has(tab.key) ||
          Boolean(
            useComposerDraftStore
              .getState()
              .getDraftIdByRef(scopeThreadRef(tab.environmentId, tab.threadId)),
          ))
      )
        continue;
      const candidateNext = closeTab(tab.key, activeKey);
      if (tab.key === activeKey) {
        activeWasClosed = true;
        nextActiveTab = candidateNext;
      }
    }
    if (activeWasClosed) {
      const remaining = useChatTabsStore.getState().tabs;
      const target =
        (nextActiveTab && remaining.some((t) => t.key === nextActiveTab?.key)
          ? nextActiveTab
          : remaining[remaining.length - 1]) ?? null;
      if (target) {
        onOpenTab(scopeThreadRef(target.environmentId, target.threadId));
      }
    }
  }, [
    activeKey,
    closeTab,
    onOpenTab,
    primaryEnvironmentId,
    roomsArchived,
    roomsEntries,
    roomsIgnored,
    roomsMemberships,
    threadShells,
    trashedThreadKeys,
  ]);

  // FLIP-animate neighboring tabs smoothly when tab order changes or an incoming pop-out tab
  // hovers into the top tab bar (and keep an actively dragged tab glued to the pointer).
  useLayoutEffect(() => {
    const prevRects = prevRectsRef.current;
    const origin = dragOriginRef.current;
    const nextRects = new Map<string, DOMRect>();

    for (const [key, node] of tabNodesRef.current.entries()) {
      const prev = prevRects.get(key);

      if (origin && origin.active && origin.key === key) {
        const measured = measureDragSlots();
        origin.barLeft = measured.barLeft;
        origin.barScrollLeft = measured.barScrollLeft;
        origin.slots = measured.slots;
        const ownSlot = measured.slots.find((s) => s.key === key);
        const slotLeft = ownSlot ? ownSlot.left : node.getBoundingClientRect().left;
        const dx = origin.lastClientX - origin.grabOffsetX - slotLeft;
        origin.lastDx = dx;
        // Keep the dragged tab glued strictly on the horizontal rail (dy = 0) via direct DOM transform.
        node.style.transition = "none";
        node.style.transform = `translate3d(${dx}px, 0, 0)`;
        nextRects.set(key, node.getBoundingClientRect());
        continue;
      }

      const visualRect = node.getBoundingClientRect();
      node.style.transition = "none";
      node.style.transform = "";
      const targetRect = node.getBoundingClientRect();
      nextRects.set(key, targetRect);

      if (prev && Math.abs(prev.left - targetRect.left) > 0.5) {
        const startDeltaX = visualRect.left - targetRect.left;
        const deltaX = Math.abs(startDeltaX) > 0.5 ? startDeltaX : prev.left - targetRect.left;
        node.style.transition = "none";
        node.style.transform = `translate3d(${deltaX}px, 0, 0)`;
        // Force synchronous reflow so the browser starts the transition from deltaX -> 0.
        void node.getBoundingClientRect();
        node.style.transition = TAB_SLIDE_TRANSITION;
        node.style.transform = "translate3d(0, 0, 0)";
      }
    }
    prevRectsRef.current = nextRects;
  }, [tabs, incomingDockDrag?.key, incomingDockDrag?.insertIndex]);

  // Build quick status/title lookup from live thread shells.
  const shellByKey = new Map<string, (typeof threadShells)[number]>();
  for (const shell of threadShells) {
    shellByKey.set(scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id)), shell);
  }

  const handleCloseTab = (tab: OpenChatTab) => {
    const nextTab = closeTab(tab.key, activeKey, true);
    if (tab.key !== activeKey) return;
    if (nextTab) onOpenTab(scopeThreadRef(nextTab.environmentId, nextTab.threadId));
    else onNewTab?.();
  };

  const handlePopOutTab = (tab: OpenChatTab, drop?: { x: number; y: number }) => {
    const ref = scopeThreadRef(tab.environmentId, tab.threadId);
    popOutThread(ref, drop, () => {
      const nextTab = closeTab(tab.key, activeKey);
      if (tab.key === activeKey && nextTab)
        onOpenTab(scopeThreadRef(nextTab.environmentId, nextTab.threadId));
    });
  };

  // Browser-style keyboard shortcuts: ⌘W, ⌘T, ⌘1–⌘9, ⌘⇧[ / ⌘⇧]
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (background || event.defaultPrevented || event.isComposing) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("[data-keybinding-capture]")
      ) {
        return;
      }
      if (isTerminalFocused() || isPreviewFocused()) return;

      // Ctrl+Tab / Ctrl+Shift+Tab: cycle open chat tabs like a browser.
      const arrow =
        isModKey(event) &&
        event.altKey &&
        !event.shiftKey &&
        (event.key === "ArrowLeft" || event.key === "ArrowRight");
      if (arrow || (event.ctrlKey && !event.metaKey && !event.altKey && event.key === "Tab")) {
        const currentTabs = useChatTabsStore.getState().tabs;
        if (currentTabs.length < 2) return;
        const currentIndex = activeKey ? currentTabs.findIndex((t) => t.key === activeKey) : -1;
        const delta = event.shiftKey || event.key === "ArrowLeft" ? -1 : 1;
        const nextIndex =
          currentIndex < 0 ? 0 : (currentIndex + delta + currentTabs.length) % currentTabs.length;
        const target = currentTabs[nextIndex];
        if (target) {
          event.preventDefault();
          event.stopPropagation();
          onOpenTab(scopeThreadRef(target.environmentId, target.threadId));
        }
        return;
      }

      if (!isModKey(event) || event.altKey) return;

      const lowerKey = event.key.toLowerCase();
      const inSideChat = isInSideChatPane(event.target) || isInSideChatPane(document.activeElement);

      // ⌘1–⌘9: jump directly to browser tab 1..8 (or last tab for ⌘9), matching Brave/Chrome/Safari.
      if (!event.shiftKey && /^[1-9]$/.test(event.key)) {
        const currentTabs = useChatTabsStore.getState().tabs;
        if (currentTabs.length < 2) return;
        const digit = Number(event.key);
        const target = digit === 9 ? currentTabs[currentTabs.length - 1] : currentTabs[digit - 1];
        if (target) {
          event.preventDefault();
          event.stopPropagation();
          onOpenTab(scopeThreadRef(target.environmentId, target.threadId));
        }
        return;
      }

      if (!event.shiftKey && lowerKey === "w") {
        if (inSideChat && onCloseActiveSideChat) {
          event.preventDefault();
          event.stopPropagation();
          onCloseActiveSideChat();
          return;
        }
        if (!activeKey) return;
        const store = useChatTabsStore.getState();
        if (!store.tabs.some((tab) => tab.key === activeKey)) return;
        event.preventDefault();
        event.stopPropagation();
        const next = store.closeTab(activeKey, activeKey, true);
        if (next) onOpenTab(scopeThreadRef(next.environmentId, next.threadId));
        else onNewTab?.();
        return;
      }

      if (event.shiftKey && lowerKey === "t") {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        const tab = useChatTabsStore.getState().reopenTab();
        if (tab) onOpenTab(scopeThreadRef(tab.environmentId, tab.threadId));
        return;
      }

      // ⌘T: open a new side chat when focused in the side chat pane, or a new main chat tab otherwise.
      if (!event.shiftKey && lowerKey === "t") {
        if (inSideChat && onNewSideChat) {
          event.preventDefault();
          event.stopPropagation();
          onNewSideChat();
          return;
        }
        if (!onNewTab) return;
        event.preventDefault();
        event.stopPropagation();
        onNewTab();
        return;
      }

      // ⌘⇧[ / ⌘⇧]: cycle to previous / next open chat tab.
      if (event.shiftKey && (event.code === "BracketLeft" || event.code === "BracketRight")) {
        const currentTabs = useChatTabsStore.getState().tabs;
        if (currentTabs.length < 2) return;
        const currentIndex = activeKey ? currentTabs.findIndex((t) => t.key === activeKey) : -1;
        const delta = event.code === "BracketLeft" ? -1 : 1;
        const nextIndex =
          currentIndex < 0 ? 0 : (currentIndex + delta + currentTabs.length) % currentTabs.length;
        const target = currentTabs[nextIndex];
        if (target) {
          event.preventDefault();
          event.stopPropagation();
          onOpenTab(scopeThreadRef(target.environmentId, target.threadId));
        }
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeKey, background, onCloseActiveSideChat, onNewSideChat, onNewTab, onOpenTab]);

  if (tabs.length === 0) return null;

  const snapshotTabRects = () => {
    const rects = new Map<string, DOMRect>();
    for (const [key, node] of tabNodesRef.current.entries()) {
      rects.set(key, node.getBoundingClientRect());
    }
    prevRectsRef.current = rects;
  };

  const handleTabPointerDown = (tab: OpenChatTab, event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button === 1) {
      // Middle-click closes tab like a browser.
      event.preventDefault();
      handleCloseTab(tab);
      return;
    }
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button")) return;
    suppressClick.current = false;
    const measured = measureDragSlots();
    const ownSlot = measured.slots.find((s) => s.key === tab.key);
    const slotLeft = ownSlot ? ownSlot.left : event.currentTarget.getBoundingClientRect().left;
    dragOriginRef.current = {
      key: tab.key,
      tab,
      pointerId: event.pointerId,
      grabOffsetX: event.clientX - slotLeft,
      startX: event.clientX,
      startY: event.clientY,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      lastDx: 0,
      barLeft: measured.barLeft,
      barScrollLeft: measured.barScrollLeft,
      slots: measured.slots,
      popOutActive: false,
      active: false,
    };

    dragCleanupRef.current?.();
    const onMove = (moveEvent: PointerEvent) => handleTabPointerMove(moveEvent);
    const onUp = (upEvent: PointerEvent) => finishTabDrag(upEvent, false);
    const onCancel = () => finishTabDrag(undefined, true);
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape") finishTabDrag(undefined, true);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onCancel);
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("visibilitychange", onCancel);
    dragCleanupRef.current = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onCancel);
    };
  };

  const handleTabPointerMove = (event: PointerEvent | ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    // If the mouse button was released outside the window (e.g. screenshot overlay or alt-tab),
    // never stay stuck in drag mode.
    if (event.buttons === 0) {
      finishTabDrag(event, true);
      return;
    }
    origin.lastClientX = event.clientX;
    origin.lastClientY = event.clientY;
    const rawDx = event.clientX - origin.startX;
    const dy = event.clientY - origin.startY;

    if (!origin.active && (Math.abs(rawDx) > 5 || Math.abs(dy) > 5)) {
      origin.active = true;
      setDraggingKey(origin.key);
      // Capture pointer on the stationary tab bar container (never the moving tab node)
      // only once a real drag begins so plain clicks still target the tab element normally.
      const bar = tabBarRef.current;
      if (bar) {
        try {
          bar.setPointerCapture(origin.pointerId);
        } catch {
          // Synthetic pointer events in tests may not have an active pointerId.
        }
      }
    }
    if (!origin.active) return;

    const draggedNode = tabNodesRef.current.get(origin.key);
    if (!draggedNode) return;

    const shouldPopOut =
      threadPopoutsSupported && Math.abs(dy) >= POPOUT_DRAG_VERTICAL_THRESHOLD_PX;
    if (shouldPopOut) {
      origin.popOutActive = true;
      setDropPreview({ x: event.clientX, y: event.clientY, title: origin.tab.title });
    } else if (origin.popOutActive) {
      origin.popOutActive = false;
      setDropPreview(null);
    }

    const fromIndex = origin.slots.findIndex((s) => s.key === origin.key);
    const ownSlot = fromIndex >= 0 ? origin.slots[fromIndex]! : null;
    const slotLeft = ownSlot ? ownSlot.left : origin.barLeft + draggedNode.offsetLeft;
    const ownWidth = ownSlot ? ownSlot.width : draggedNode.offsetWidth;
    const desiredLeft = event.clientX - origin.grabOffsetX;
    const dx = desiredLeft - slotLeft;
    origin.lastDx = dx;

    // Direct GPU-composited transform strictly on the horizontal rail (dy = 0 so the tab never sinks under the bottom border,
    // and zero React re-renders per mouse move).
    draggedNode.style.transition = "none";
    draggedNode.style.transform = `translate3d(${dx}px, 0, 0)`;

    if (!shouldPopOut && fromIndex >= 0) {
      const draggedCenterX = desiredLeft + ownWidth / 2;
      let targetKey: string | null = null;

      // Scan from the far left when moving left, and from the far right when moving right,
      // so fast drags jump symmetrically across multiple tabs in either direction.
      if (dx < 0) {
        for (let i = 0; i < fromIndex; i += 1) {
          const slot = origin.slots[i]!;
          const midX = slot.left + slot.width / 2;
          const hysteresis = slot.width * TAB_REORDER_HYSTERESIS_RATIO;
          if (draggedCenterX < midX - hysteresis) {
            targetKey = slot.key;
            break;
          }
        }
      } else if (dx > 0) {
        for (let i = origin.slots.length - 1; i > fromIndex; i -= 1) {
          const slot = origin.slots[i]!;
          const midX = slot.left + slot.width / 2;
          const hysteresis = slot.width * TAB_REORDER_HYSTERESIS_RATIO;
          if (draggedCenterX > midX + hysteresis) {
            targetKey = slot.key;
            break;
          }
        }
      }

      if (targetKey) {
        snapshotTabRects();
        reorderTab(origin.key, targetKey);
      }
    }
  };

  const finishTabDrag = (
    event?: PointerEvent | ReactPointerEvent<HTMLDivElement>,
    cancelled = false,
  ) => {
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;
    if (!origin) return;

    const bar = tabBarRef.current;
    if (bar) {
      try {
        if (bar.hasPointerCapture(origin.pointerId)) {
          bar.releasePointerCapture(origin.pointerId);
        }
      } catch {
        // Ignore if pointer capture was already lost.
      }
    }

    const node = tabNodesRef.current.get(origin.key);
    const dy = event ? event.clientY - origin.startY : 0;
    const wasActive = origin.active;
    const releasedDx = origin.lastDx;
    suppressClick.current = wasActive;
    setDraggingKey(null);
    if (origin.popOutActive) setDropPreview(null);

    if (
      !cancelled &&
      wasActive &&
      event &&
      threadPopoutsSupported &&
      Math.abs(dy) >= POPOUT_DRAG_VERTICAL_THRESHOLD_PX
    ) {
      if (node) {
        node.style.transition = "";
        node.style.transform = "";
      }
      handlePopOutTab(origin.tab, { x: event.screenX, y: event.screenY });
      return;
    }

    // Smoothly settle the released tab back into its final slot from its exact horizontal drop offset.
    if (node) {
      if (wasActive && Math.abs(releasedDx) > 0.5) {
        node.style.transition = "none";
        node.style.transform = `translate3d(${releasedDx}px, 0, 0)`;
        void node.getBoundingClientRect();
        node.style.transition = TAB_SLIDE_TRANSITION;
        node.style.transform = "translate3d(0, 0, 0)";
      } else {
        node.style.transition = "";
        node.style.transform = "";
      }
    }
  };

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const handleTabContextMenu = (tab: OpenChatTab, event: React.MouseEvent<HTMLDivElement>) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    const items = [
      ...(threadPopoutsSupported ? [{ id: "popout", label: gt`Open in new window` }] : []),
      { id: "close", label: gt`Close tab` },
      ...(tabs.length > 1 ? [{ id: "close-others", label: gt`Close other tabs` }] : []),
    ];
    void api.contextMenu
      .show(items, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event))
      .then((choice) => {
        if (choice === "popout") handlePopOutTab(tab);
        else if (choice === "close") handleCloseTab(tab);
        else if (choice === "close-others") {
          closeOtherTabs(tab.key);
          if (tab.key !== activeKey) {
            onOpenTab(scopeThreadRef(tab.environmentId, tab.threadId));
          }
        }
      });
  };

  const showDockPreview =
    incomingDockDrag !== null && !tabs.some((tab) => tab.key === incomingDockDrag.key);
  const clampedDockIndex = showDockPreview
    ? Math.max(0, Math.min(incomingDockDrag.insertIndex, tabs.length))
    : -1;

  const renderDockPreviewTab = () => {
    if (!showDockPreview || !incomingDockDrag) return null;
    return (
      <div
        key={`__dock-preview__${incomingDockDrag.key}`}
        role="presentation"
        aria-hidden
        data-chat-tab="true"
        data-chat-tab-ghost="true"
        data-testid="chat-tab-dock-preview"
        className={cn(
          "pointer-events-none flex h-7 max-w-[13.5rem] min-w-[6.5rem] shrink-0 select-none items-center gap-1.5 rounded-[10px] border px-2.5 text-xs font-medium transition-all duration-150",
          incomingDockDrag.overTabBar
            ? "border-primary/65 bg-primary/15 text-foreground shadow-sm ring-1 ring-primary/35"
            : "border-dashed border-primary/45 bg-primary/8 text-foreground/80",
        )}
      >
        <PanelTopIcon className="size-3 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{incomingDockDrag.title}</span>
      </div>
    );
  };

  return (
    <div
      ref={tabBarRef}
      role="tablist"
      aria-label={gt`Open chats`}
      data-testid="chat-tab-bar"
      data-chat-tab-bar=""
      data-dock-target={incomingDockDrag?.overTabBar ? "active" : undefined}
      className={cn(
        "relative flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-border/50 px-3 transition-shadow [-webkit-app-region:no-drag] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        incomingDockDrag?.overTabBar &&
          "border-b-primary/60 bg-primary/5 shadow-[inset_0_-2px_0_0_color-mix(in_srgb,var(--primary)_60%,transparent)]",
      )}
    >
      {tabs.map((tab, index) => {
        const isActive = tab.key === activeKey;
        const shell = shellByKey.get(tab.key);
        const sharedTitle =
          primaryEnvironmentId === tab.environmentId
            ? sharedTitleForThread(tab.threadId, {
                entries: roomsEntries,
                memberships: roomsMemberships,
                ignored: roomsIgnored,
              } as ReturnType<typeof useRooms.getState>)
            : null;
        const liveTitle =
          sharedTitle?.trim() ||
          (isActive && activeThreadTitle?.trim()) ||
          shell?.title?.trim() ||
          tab.title;
        const shellWithVisited = shell
          ? {
              ...shell,
              lastVisitedAt: resolveThreadLastVisitedAt(
                shell.lastVisitedAt,
                localLastVisitedAtById[tab.key],
              ),
            }
          : null;
        const rawDot = shellWithVisited ? resolveSidebarFolderDot([shellWithVisited]) : null;
        const listStatus = shellWithVisited ? resolveThreadListV2Status(shellWithVisited) : null;
        // Show blue dot while working, yellow dot while waiting on a background task/wakeup,
        // green dot when Done (unread), amber/red for attention/failed.
        const tabDot =
          rawDot === "failed" || rawDot === "attention" || rawDot === "working"
            ? rawDot
            : listStatus === "waiting"
              ? "waiting"
              : isActive && rawDot === "unread"
                ? null
                : rawDot;
        const isDraggingThis = draggingKey === tab.key;

        return (
          <div key={tab.key} className="contents">
            {showDockPreview && clampedDockIndex === index ? renderDockPreviewTab() : null}
            <div
              ref={(el) => {
                if (el) tabNodesRef.current.set(tab.key, el);
                else tabNodesRef.current.delete(tab.key);
              }}
              role="tab"
              tabIndex={isActive ? 0 : -1}
              aria-selected={isActive}
              data-chat-tab="true"
              data-chat-tab-key={tab.key}
              data-active={isActive ? "true" : "false"}
              onPointerDown={(event) => handleTabPointerDown(tab, event)}
              onContextMenu={(event) => handleTabContextMenu(tab, event)}
              data-tab-preview={tab.preview ? "true" : undefined}
              title={
                tab.preview
                  ? gt`${liveTitle} — Preview tab (${isMacUi ? "⌘" : "Ctrl"}+click or start typing to keep open)`
                  : liveTitle
              }
              onClick={(event) => {
                if (suppressClick.current && event.detail > 0) return;
                if ((event.target as HTMLElement).closest("button")) return;
                if ((isMacUi ? event.metaKey : event.ctrlKey) && tab.preview) {
                  pinTab(tab.key);
                }
                if (!isActive) {
                  onOpenTab(scopeThreadRef(tab.environmentId, tab.threadId));
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  if (!isActive) {
                    onOpenTab(scopeThreadRef(tab.environmentId, tab.threadId));
                  }
                }
              }}
              style={
                isDraggingThis
                  ? {
                      willChange: "transform",
                      zIndex: 30,
                    }
                  : undefined
              }
              className={cn(
                "group/tab relative flex h-7 max-w-[13.5rem] flex-1 basis-[12.5rem] cursor-pointer select-none items-center gap-1.5 rounded-[10px] border px-2.5 text-xs transition-[color,background-color,border-color,flex-basis,max-width] duration-150",
                compactShortcutOnly ? "min-w-[2.5rem] justify-center px-1.5" : "min-w-[4.5rem]",
                isActive
                  ? "border-transparent text-foreground"
                  : "border-transparent bg-transparent text-muted-foreground hover:text-foreground",
                isDraggingThis && "cursor-grabbing border-primary/50 bg-card text-foreground",
              )}
            >
              {(() => {
                const shortcutDigit = index < 8 ? index + 1 : index === tabs.length - 1 ? 9 : null;
                const hideTitleForShortcut = compactShortcutOnly && shortcutDigit !== null;
                return (
                  <>
                    {modKeyHeld && shortcutDigit !== null ? (
                      <kbd
                        data-testid={`chat-tab-shortcut-${shortcutDigit}`}
                        className="inline-flex shrink-0 items-center justify-center rounded border border-primary/45 bg-primary/20 px-1 py-0.5 font-mono text-[10px] font-semibold leading-none text-foreground"
                      >
                        {isMacUi ? `⌘${shortcutDigit}` : `^${shortcutDigit}`}
                      </kbd>
                    ) : null}
                    {!hideTitleForShortcut && tabDot ? (
                      <span
                        aria-hidden
                        data-tab-status-dot={tabDot}
                        className={cn("size-1.5 shrink-0 rounded-full", TAB_DOT_CLASS_NAME[tabDot])}
                      />
                    ) : null}
                    {!hideTitleForShortcut && privateThreadIds.has(tab.threadId) ? (
                      <LockIcon
                        aria-hidden
                        data-tab-private-lock="true"
                        className="size-3 shrink-0 text-primary"
                      />
                    ) : null}
                    {!hideTitleForShortcut ? (
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate font-medium",
                          tab.preview && "italic opacity-90",
                        )}
                      >
                        {liveTitle}
                      </span>
                    ) : null}
                    {!hideTitleForShortcut ? (
                      <div className="flex shrink-0 items-center gap-0.5">
                        {tabs.length > 1 ? (
                          <button
                            type="button"
                            aria-label={gt`Close tab ${{ title: liveTitle }}`}
                            title={gt`Close tab (⌘W)`}
                            onClick={() => handleCloseTab(tab)}
                            className={cn(
                              "inline-flex size-4 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground",
                              isActive
                                ? "opacity-70 hover:opacity-100"
                                : "opacity-0 group-hover/tab:opacity-100",
                            )}
                          >
                            <XIcon className="size-3" aria-hidden />
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                );
              })()}
            </div>
          </div>
        );
      })}
      {showDockPreview && clampedDockIndex === tabs.length ? renderDockPreviewTab() : null}

      {onNewTab ? (
        <button
          type="button"
          aria-label={gt`New chat tab`}
          title={gt`New chat tab (⌘T)`}
          onClick={onNewTab}
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
        >
          <PlusIcon className="size-3.5" aria-hidden />
        </button>
      ) : null}

      {dropPreview ? (
        <span
          role="status"
          className="pointer-events-none fixed z-50 max-w-56 truncate rounded-lg border border-primary/40 bg-card px-3 py-1.5 text-xs font-medium text-foreground shadow-lg"
          style={{ left: dropPreview.x - 36, top: dropPreview.y - 14 }}
        >
          <span className="sr-only">{gt`Release to open in a new window`}</span>
          {dropPreview.title}
        </span>
      ) : null}
    </div>
  );
}

function computeMainTabBarDockHit(
  screenX: number,
  screenY: number,
): {
  readonly overTabBar: boolean;
  readonly insertIndex: number;
} {
  const totalTabs = useChatTabsStore.getState().tabs.length;
  if (typeof window === "undefined") {
    return { overTabBar: false, insertIndex: totalTabs };
  }
  const tabBarEl = window.document.querySelector<HTMLElement>('[data-testid="chat-tab-bar"]');
  if (!tabBarEl) {
    return { overTabBar: false, insertIndex: totalTabs };
  }

  const barRect = tabBarEl.getBoundingClientRect();
  const chromeOffsetX = Math.max(0, window.outerWidth - window.innerWidth);
  const chromeOffsetY = Math.max(0, window.outerHeight - window.innerHeight);
  const barScreenLeft = window.screenX + chromeOffsetX + barRect.left;
  const barScreenRight = barScreenLeft + barRect.width;
  const barScreenTop = window.screenY + chromeOffsetY + barRect.top;
  const barScreenBottom = barScreenTop + barRect.height;

  const overTopBarBand =
    screenX >= barScreenLeft - 24 &&
    screenX <= barScreenRight + 24 &&
    screenY >= barScreenTop - 32 &&
    screenY <= barScreenBottom + 28;

  if (!overTopBarBand) {
    return { overTabBar: false, insertIndex: totalTabs };
  }

  // Compute exact slot between existing tabs from the cursor's horizontal screen coordinate,
  // so dragging anywhere over the main window or top bar lets you drop between any two tabs.
  const realTabs = Array.from(
    tabBarEl.querySelectorAll<HTMLElement>(
      '[data-chat-tab="true"]:not([data-chat-tab-ghost="true"])',
    ),
  );
  let insertIndex = realTabs.length;
  for (let i = 0; i < realTabs.length; i += 1) {
    const rect = realTabs[i]!.getBoundingClientRect();
    const midScreenX = window.screenX + chromeOffsetX + rect.left + rect.width / 2;
    if (screenX < midScreenX) {
      insertIndex = i;
      break;
    }
  }
  return { overTabBar: true, insertIndex };
}

/**
 * Detached single-tab strip shown in a popped-out chat window so the user can pull or click
 * the chat right back into the main window's browser tab bar, seeing a live preview slot
 * open up in the main top bar as they drag — just like a browser window.
 */
export function PopoutChatTabBar({
  threadKey,
  title,
  isSideChat = false,
  onDockBack,
}: {
  readonly threadKey: string;
  readonly title: string;
  readonly isSideChat?: boolean;
  readonly onDockBack: (insertIndex?: number) => void;
}) {
  const gt = useGT();
  const setIncomingDockDrag = useChatTabsStore((state) => state.setIncomingDockDrag);
  const [dragOffset, setDragOffset] = useState<{ readonly x: number; readonly y: number } | null>(
    null,
  );
  const [dockArmed, setDockArmed] = useState(false);
  const [overMainTabBar, setOverMainTabBar] = useState(false);
  const originRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const pendingInsertIndexRef = useRef<number | undefined>(undefined);

  const DOCK_THRESHOLD_PX = 44;

  useEffect(() => {
    return () => {
      setIncomingDockDrag(null);
    };
  }, [setIncomingDockDrag]);

  const clearDrag = () => {
    originRef.current = null;
    pendingInsertIndexRef.current = undefined;
    setDragOffset(null);
    setDockArmed(false);
    setOverMainTabBar(false);
    setIncomingDockDrag(null);
  };

  return (
    <div
      data-chat-tab-bar=""
      data-testid="popout-chat-tab-bar"
      className="relative flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/50 px-3 [-webkit-app-region:no-drag]"
    >
      <div
        role="tab"
        aria-selected
        data-chat-tab="true"
        data-active="true"
        title={
          isSideChat
            ? gt`Drag or double-click to dock back into parent chat`
            : gt`Drag into the main window's top bar (or double-click) to dock back into tabs`
        }
        onDoubleClick={() => onDockBack()}
        onPointerDown={(event) => {
          if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
          originRef.current = { x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!originRef.current) return;
          const dx = event.clientX - originRef.current.x;
          const dy = event.clientY - originRef.current.y;
          if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
            setDragOffset({ x: dx, y: dy });
            if (isSideChat) {
              setDockArmed(Math.hypot(dx, dy) >= DOCK_THRESHOLD_PX);
              setOverMainTabBar(false);
              setIncomingDockDrag(null);
              return;
            }
            const hit = computeMainTabBarDockHit(event.screenX, event.screenY);
            const armed = hit.overTabBar;
            setDockArmed(armed);
            setOverMainTabBar(hit.overTabBar);
            pendingInsertIndexRef.current = hit.insertIndex;
            if (armed) {
              setIncomingDockDrag({
                key: threadKey,
                title,
                insertIndex: hit.insertIndex,
                overTabBar: hit.overTabBar,
              });
            } else {
              setIncomingDockDrag(null);
            }
          }
        }}
        onPointerUp={(event) => {
          if (!originRef.current) return;
          const dx = event.clientX - originRef.current.x;
          const dy = event.clientY - originRef.current.y;
          const hit = computeMainTabBarDockHit(event.screenX, event.screenY);
          const shouldDock = hit.overTabBar || Math.hypot(dx, dy) >= DOCK_THRESHOLD_PX;
          const targetIndex = hit.overTabBar ? hit.insertIndex : pendingInsertIndexRef.current;
          clearDrag();
          if (shouldDock) {
            onDockBack(targetIndex);
          }
        }}
        onPointerCancel={clearDrag}
        style={
          dragOffset
            ? {
                transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) scale(1.02)`,
                transition: "none",
                willChange: "transform",
                zIndex: 30,
              }
            : undefined
        }
        className={cn(
          "flex h-7 max-w-[16rem] min-w-[7rem] cursor-grab select-none items-center gap-1.5 rounded-[10px] border border-transparent px-2.5 text-xs text-foreground transition-colors",
          dragOffset && "cursor-grabbing border-primary/50 shadow-md ring-1 ring-primary/30",
        )}
      >
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
      </div>

      <button
        type="button"
        onClick={() => onDockBack()}
        className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-secondary/60 px-2.5 text-[11px] font-medium text-foreground/85 transition-colors hover:bg-secondary hover:text-foreground"
      >
        <PanelTopIcon className="size-3" aria-hidden />
        {isSideChat ? gt`Dock to chat` : gt`Dock to tabs`}
      </button>

      {dockArmed ? (
        <span
          role="status"
          className="pointer-events-none fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-full border border-primary/40 bg-card/95 px-3 py-1 text-xs font-medium text-foreground shadow-lg"
        >
          {isSideChat
            ? gt`Release to dock back into parent chat`
            : overMainTabBar
              ? gt`Release to drop into the highlighted top bar slot`
              : gt`Release to dock back into main window tabs`}
        </span>
      ) : null}
    </div>
  );
}
