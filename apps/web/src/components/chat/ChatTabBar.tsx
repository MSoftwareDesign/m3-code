import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ExternalLinkIcon, PanelTopIcon, PlusIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { useChatTabsStore, type OpenChatTab } from "../../chatTabsStore";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { isPreviewFocused } from "../../lib/previewFocus";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { cn, isMacPlatform } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { useThreadShells } from "../../state/entities";
import { popOutThread } from "../../threadPopoutActions";
import { threadPopoutsSupported } from "../../threadPopoutStore";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";

interface ChatTabBarProps {
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly activeThreadTitle: string | null;
  readonly activeProjectTitle?: string | undefined;
  readonly isServerThread: boolean;
  readonly hasActiveSideChat: boolean;
  readonly onOpenTab: (ref: ScopedThreadRef) => void;
  readonly onCloseSideChat?: (() => void) | undefined;
  readonly onNewTab?: (() => void) | undefined;
}

const POPOUT_DRAG_VERTICAL_THRESHOLD_PX = 54;
const TAB_SLIDE_TRANSITION = "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)";

const TAB_DOT_CLASS_NAME = {
  working: "animate-pulse bg-info",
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
 * - Supports ⌘W (close active side chat first, else active tab), ⌘T (new chat tab),
 *   ⌘1–⌘9 (jump to tab), and ⌘⇧[ / ⌘⇧] (previous / next tab).
 */
export function ChatTabBar({
  activeThreadRef,
  activeThreadTitle,
  activeProjectTitle,
  isServerThread,
  hasActiveSideChat,
  onOpenTab,
  onCloseSideChat,
  onNewTab,
}: ChatTabBarProps) {
  const gt = useGT();
  const tabs = useChatTabsStore((state) => state.tabs);
  const openTab = useChatTabsStore((state) => state.openTab);
  const closeTab = useChatTabsStore((state) => state.closeTab);
  const closeOtherTabs = useChatTabsStore((state) => state.closeOtherTabs);
  const reorderTab = useChatTabsStore((state) => state.reorderTab);
  const threadShells = useThreadShells();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);

  const [dragState, setDragState] = useState<{
    readonly key: string;
    readonly dx: number;
    readonly dy: number;
  } | null>(null);
  const [popoutArmed, setPopoutArmed] = useState(false);

  const tabNodesRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const dragOriginRef = useRef<{
    readonly key: string;
    readonly tab: OpenChatTab;
    startX: number;
    startY: number;
    lastClientX: number;
    lastClientY: number;
    active: boolean;
    didDrag: boolean;
  } | null>(null);

  const activeKey = activeThreadRef ? scopedThreadKey(activeThreadRef) : null;

  // Automatically track any opened server thread in the browser tab bar and keep its title live.
  useEffect(() => {
    if (!isServerThread || !activeThreadRef) return;
    openTab(activeThreadRef, {
      title: activeThreadTitle ?? undefined,
      projectTitle: activeProjectTitle,
    });
  }, [activeProjectTitle, activeThreadRef, activeThreadTitle, isServerThread, openTab]);

  // FLIP-animate neighboring tabs smoothly when tab order changes (and keep dragged tab glued to pointer).
  useLayoutEffect(() => {
    const prevRects = prevRectsRef.current;
    if (prevRects.size === 0) return;

    const origin = dragOriginRef.current;
    for (const [key, node] of tabNodesRef.current.entries()) {
      const prev = prevRects.get(key);
      if (!prev) continue;
      const next = node.getBoundingClientRect();

      if (origin && origin.active && origin.key === key) {
        // Compensate origin.startX for the new DOM slot so the dragged tab never jumps.
        const prevSlotLeft = prev.left - (origin.lastClientX - origin.startX);
        const nextSlotLeft = next.left - (origin.lastClientX - origin.startX);
        const slotDelta = nextSlotLeft - prevSlotLeft;
        if (Math.abs(slotDelta) > 0.5) {
          origin.startX += slotDelta;
          setDragState({
            key: origin.key,
            dx: origin.lastClientX - origin.startX,
            dy: origin.lastClientY - origin.startY,
          });
        }
        continue;
      }

      const deltaX = prev.left - next.left;
      if (Math.abs(deltaX) > 0.5) {
        node.style.transition = "none";
        node.style.transform = `translate3d(${deltaX}px, 0, 0)`;
        // Force synchronous reflow so the browser starts the transition from deltaX -> 0.
        void node.getBoundingClientRect();
        node.style.transition = TAB_SLIDE_TRANSITION;
        node.style.transform = "translate3d(0, 0, 0)";
      }
    }
    prevRectsRef.current = new Map();
  }, [tabs]);

  // Build quick status/title lookup from live thread shells.
  const shellByKey = new Map<string, (typeof threadShells)[number]>();
  for (const shell of threadShells) {
    shellByKey.set(scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id)), shell);
  }

  const handleCloseTab = (tab: OpenChatTab) => {
    const nextTab = closeTab(tab.key, activeKey);
    if (tab.key === activeKey && nextTab) {
      onOpenTab(scopeThreadRef(nextTab.environmentId, nextTab.threadId));
    }
  };

  const handlePopOutTab = (tab: OpenChatTab) => {
    const ref = scopeThreadRef(tab.environmentId, tab.threadId);
    popOutThread(ref);
    const nextTab = closeTab(tab.key, activeKey);
    if (tab.key === activeKey && nextTab) {
      onOpenTab(scopeThreadRef(nextTab.environmentId, nextTab.threadId));
    }
  };

  // Browser-style keyboard shortcuts: ⌘W, ⌘T, ⌘1–⌘9, ⌘⇧[ / ⌘⇧]
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("[data-keybinding-capture]")
      ) {
        return;
      }
      if (isTerminalFocused() || isPreviewFocused()) return;

      // Ctrl+Tab / Ctrl+Shift+Tab: cycle open chat tabs like a browser.
      if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === "Tab") {
        const currentTabs = useChatTabsStore.getState().tabs;
        if (currentTabs.length < 2) return;
        const currentIndex = activeKey ? currentTabs.findIndex((t) => t.key === activeKey) : -1;
        const delta = event.shiftKey ? -1 : 1;
        const nextIndex =
          currentIndex < 0
            ? 0
            : (currentIndex + delta + currentTabs.length) % currentTabs.length;
        const target = currentTabs[nextIndex];
        if (target) {
          event.preventDefault();
          event.stopPropagation();
          onOpenTab(scopeThreadRef(target.environmentId, target.threadId));
        }
        return;
      }

      if (!isModKey(event)) return;

      const lowerKey = event.key.toLowerCase();

      // ⌘⌥1–⌘⌥9: jump directly to browser tab 1..8 (or last tab for 9), leaving ⌘1–⌘9 for sidebar badges.
      if (event.altKey && !event.shiftKey && /^Digit[1-9]$/.test(event.code)) {
        const currentTabs = useChatTabsStore.getState().tabs;
        if (currentTabs.length < 2) return;
        const digit = Number(event.code.slice("Digit".length));
        const target =
          digit === 9 ? currentTabs[currentTabs.length - 1] : currentTabs[digit - 1];
        if (target) {
          event.preventDefault();
          event.stopPropagation();
          onOpenTab(scopeThreadRef(target.environmentId, target.threadId));
        }
        return;
      }

      if (event.altKey) return;

      // ⌘W: close active side chat first, else close current chat tab (when >1 tab is open).
      if (!event.shiftKey && lowerKey === "w") {
        if (hasActiveSideChat && onCloseSideChat) {
          event.preventDefault();
          event.stopPropagation();
          onCloseSideChat();
          return;
        }
        const currentTabs = useChatTabsStore.getState().tabs;
        if (activeKey && currentTabs.length > 1) {
          const activeTab = currentTabs.find((tab) => tab.key === activeKey);
          if (activeTab) {
            event.preventDefault();
            event.stopPropagation();
            const nextTab = useChatTabsStore.getState().closeTab(activeTab.key, activeKey);
            if (nextTab) {
              onOpenTab(scopeThreadRef(nextTab.environmentId, nextTab.threadId));
            }
          }
        }
        return;
      }

      // ⌘T: open a new chat tab in the active project.
      if (!event.shiftKey && lowerKey === "t" && onNewTab) {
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
          currentIndex < 0
            ? 0
            : (currentIndex + delta + currentTabs.length) % currentTabs.length;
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
  }, [activeKey, hasActiveSideChat, onCloseSideChat, onNewTab, onOpenTab]);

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
    dragOriginRef.current = {
      key: tab.key,
      tab,
      startX: event.clientX,
      startY: event.clientY,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      active: false,
      didDrag: false,
    };
  };

  const handleTabPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    origin.lastClientX = event.clientX;
    origin.lastClientY = event.clientY;
    const dx = event.clientX - origin.startX;
    const dy = event.clientY - origin.startY;

    if (!origin.active && (Math.abs(dx) > 5 || Math.abs(dy) > 5)) {
      origin.active = true;
      origin.didDrag = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (!origin.active) return;

    const shouldPopOut =
      threadPopoutsSupported && Math.abs(dy) >= POPOUT_DRAG_VERTICAL_THRESHOLD_PX;
    setPopoutArmed(shouldPopOut);
    setDragState({
      key: origin.key,
      dx,
      // Dampen tiny vertical wobble while reordering horizontally so tabs feel locked to the rail like Brave.
      dy: shouldPopOut ? dy : Math.abs(dy) > 14 ? dy * 0.45 : 0,
    });

    if (!shouldPopOut) {
      const currentTabs = useChatTabsStore.getState().tabs;
      const fromIndex = currentTabs.findIndex((t) => t.key === origin.key);
      if (fromIndex < 0) return;
      const draggedNode = tabNodesRef.current.get(origin.key);
      if (!draggedNode) return;
      const draggedRect = draggedNode.getBoundingClientRect();
      const draggedCenterX = draggedRect.left + draggedRect.width / 2;

      for (let i = 0; i < currentTabs.length; i += 1) {
        if (i === fromIndex) continue;
        const candidate = currentTabs[i]!;
        const node = tabNodesRef.current.get(candidate.key);
        if (!node) continue;
        const rect = node.getBoundingClientRect();
        const midX = rect.left + rect.width / 2;
        if ((i < fromIndex && draggedCenterX < midX) || (i > fromIndex && draggedCenterX > midX)) {
          snapshotTabRects();
          reorderTab(origin.key, candidate.key);
          break;
        }
      }
    }
  };

  const finishTabDrag = (event?: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;
    if (!origin) return;

    const dy = event ? event.clientY - origin.startY : 0;
    const wasActive = origin.active;
    const releasedOffset = dragState;
    setDragState(null);
    setPopoutArmed(false);

    if (
      wasActive &&
      event &&
      threadPopoutsSupported &&
      Math.abs(dy) >= POPOUT_DRAG_VERTICAL_THRESHOLD_PX
    ) {
      handlePopOutTab(origin.tab);
      return;
    }

    // Smoothly settle the released tab back into its final slot from its exact drop offset.
    if (wasActive && releasedOffset && (Math.abs(releasedOffset.dx) > 0.5 || Math.abs(releasedOffset.dy) > 0.5)) {
      const node = tabNodesRef.current.get(origin.key);
      if (node) {
        node.style.transition = "none";
        node.style.transform = `translate3d(${releasedOffset.dx}px, ${releasedOffset.dy}px, 0)`;
        void node.getBoundingClientRect();
        node.style.transition = TAB_SLIDE_TRANSITION;
        node.style.transform = "translate3d(0, 0, 0)";
      }
    }
  };

  const handleTabContextMenu = (tab: OpenChatTab, event: React.MouseEvent<HTMLDivElement>) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    const items = [
      ...(threadPopoutsSupported ? [{ id: "popout", label: gt`Pop out to window` }] : []),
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

  return (
    <div
      role="tablist"
      aria-label={gt`Open chats`}
      data-testid="chat-tab-bar"
      data-chat-tab-bar=""
      className="relative flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-border/50 px-3 [-webkit-app-region:no-drag] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map((tab) => {
        const isActive = tab.key === activeKey;
        const shell = shellByKey.get(tab.key);
        const liveTitle = shell?.title?.trim() || tab.title;
        const rawDot = shell
          ? resolveSidebarFolderDot([
              {
                ...shell,
                lastVisitedAt: resolveThreadLastVisitedAt(
                  shell.lastVisitedAt,
                  localLastVisitedAtById[tab.key],
                ),
              },
            ])
          : null;
        // Show blue dot while working, green dot when Done (unread), amber/red for attention/failed.
        const tabDot = isActive && rawDot === "unread" ? null : rawDot;
        const isDraggingThis = dragState?.key === tab.key;

        return (
          <div
            key={tab.key}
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
            onPointerMove={handleTabPointerMove}
            onPointerUp={(event) => finishTabDrag(event)}
            onPointerCancel={() => finishTabDrag()}
            onContextMenu={(event) => handleTabContextMenu(tab, event)}
            onClick={(event) => {
              if ((event.target as HTMLElement).closest("button")) return;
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
                    transform: `translate3d(${dragState.dx}px, ${dragState.dy}px, 0) scale(1.02)`,
                    transition: "none",
                    willChange: "transform",
                    zIndex: 30,
                  }
                : undefined
            }
            className={cn(
              "group/tab relative flex h-7 max-w-[13.5rem] min-w-[6.5rem] shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-[10px] border px-2.5 text-xs transition-colors",
              isActive
                ? "border-transparent text-foreground"
                : "border-transparent bg-transparent text-muted-foreground hover:text-foreground",
              isDraggingThis &&
                "cursor-grabbing border-primary/50 bg-card/95 text-foreground shadow-md ring-1 ring-primary/30",
            )}
          >
            {tabDot ? (
              <span
                aria-hidden
                data-tab-status-dot={tabDot}
                className={cn("size-1.5 shrink-0 rounded-full", TAB_DOT_CLASS_NAME[tabDot])}
              />
            ) : null}
            <span className="min-w-0 flex-1 truncate font-medium">{liveTitle}</span>
            <div className="flex shrink-0 items-center gap-0.5">
              {threadPopoutsSupported ? (
                <button
                  type="button"
                  aria-label={gt`Pop out ${{ title: liveTitle }} to window`}
                  title={gt`Pop out to window (or drag tab out)`}
                  onClick={() => handlePopOutTab(tab)}
                  className="hidden size-4 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground group-hover/tab:inline-flex"
                >
                  <ExternalLinkIcon className="size-2.5" aria-hidden />
                </button>
              ) : null}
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
          </div>
        );
      })}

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

      {popoutArmed ? (
        <span
          role="status"
          className="pointer-events-none fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-full border border-primary/40 bg-card/95 px-3 py-1 text-xs font-medium text-foreground shadow-lg"
        >
          {gt`Release to pop out into a separate window`}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Detached single-tab strip shown in a popped-out chat window so the user can pull or click
 * the chat right back into the main window's browser tab bar, just like a browser window.
 */
export function PopoutChatTabBar({
  title,
  onDockBack,
}: {
  readonly title: string;
  readonly onDockBack: () => void;
}) {
  const gt = useGT();
  const [dragOffset, setDragOffset] = useState<{ readonly x: number; readonly y: number } | null>(
    null,
  );
  const [dockArmed, setDockArmed] = useState(false);
  const originRef = useRef<{ readonly x: number; readonly y: number } | null>(null);

  const DOCK_THRESHOLD_PX = 44;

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
        title={gt`Drag or double-click to dock back into main window tabs`}
        onDoubleClick={onDockBack}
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
            setDockArmed(Math.hypot(dx, dy) >= DOCK_THRESHOLD_PX);
          }
        }}
        onPointerUp={(event) => {
          if (!originRef.current) return;
          const dx = event.clientX - originRef.current.x;
          const dy = event.clientY - originRef.current.y;
          originRef.current = null;
          setDragOffset(null);
          setDockArmed(false);
          if (Math.hypot(dx, dy) >= DOCK_THRESHOLD_PX) {
            onDockBack();
          }
        }}
        onPointerCancel={() => {
          originRef.current = null;
          setDragOffset(null);
          setDockArmed(false);
        }}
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
        onClick={onDockBack}
        className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-secondary/60 px-2.5 text-[11px] font-medium text-foreground/85 transition-colors hover:bg-secondary hover:text-foreground"
      >
        <PanelTopIcon className="size-3" aria-hidden />
        {gt`Dock to tabs`}
      </button>

      {dockArmed ? (
        <span
          role="status"
          className="pointer-events-none fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-full border border-primary/40 bg-card/95 px-3 py-1 text-xs font-medium text-foreground shadow-lg"
        >
          {gt`Release to dock back into main window tabs`}
        </span>
      ) : null}
    </div>
  );
}
