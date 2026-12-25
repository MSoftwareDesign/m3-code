import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ExternalLinkIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import { useChatTabsStore, type OpenChatTab } from "../../chatTabsStore";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { isPreviewFocused } from "../../lib/previewFocus";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { cn, isMacPlatform } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { useThreadShells } from "../../state/entities";
import { popOutThread } from "../../threadPopoutActions";
import { threadPopoutsSupported } from "../../threadPopoutStore";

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

function isModKey(event: KeyboardEvent): boolean {
  const isMac = typeof navigator !== "undefined" && isMacPlatform(navigator.platform);
  return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/**
 * Browser-style open chat tab strip.
 * - Click tabs to switch chats instantly without needing separate windows.
 * - Drag tabs horizontally to reorder, or pull a tab downward/outward to pop it into a new window.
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

  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [popoutArmed, setPopoutArmed] = useState(false);
  const dragOriginRef = useRef<{
    readonly key: string;
    readonly tab: OpenChatTab;
    readonly startX: number;
    readonly startY: number;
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
      if (!isModKey(event) || event.altKey) return;

      const lowerKey = event.key.toLowerCase();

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

      // ⌘T: open a new chat tab in the active project (skip when focus is inside an editable input only? No, browsers allow ⌘T everywhere!)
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
          currentIndex < 0 ? 0 : (currentIndex + delta + currentTabs.length) % currentTabs.length;
        const target = currentTabs[nextIndex];
        if (target) {
          event.preventDefault();
          event.stopPropagation();
          onOpenTab(scopeThreadRef(target.environmentId, target.threadId));
        }
        return;
      }

      // ⌘1–⌘9: jump straight to tab 1..8, or last tab for ⌘9.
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
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeKey, hasActiveSideChat, onCloseSideChat, onNewTab, onOpenTab]);

  if (tabs.length === 0) return null;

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
    };
  };

  const handleTabPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    const dx = event.clientX - origin.startX;
    const dy = event.clientY - origin.startY;
    if (!draggingKey && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
      setDraggingKey(origin.key);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (draggingKey) {
      const shouldPopOut =
        threadPopoutsSupported && Math.abs(dy) >= POPOUT_DRAG_VERTICAL_THRESHOLD_PX;
      setPopoutArmed(shouldPopOut);
      if (!shouldPopOut) {
        const el = document.elementFromPoint(event.clientX, event.clientY);
        const hoveredTabKey = el?.closest<HTMLElement>("[data-chat-tab-key]")?.dataset.chatTabKey;
        if (hoveredTabKey && hoveredTabKey !== origin.key) {
          reorderTab(origin.key, hoveredTabKey);
        }
      }
    }
  };

  const handleTabPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;
    if (!origin) return;
    const dy = event.clientY - origin.startY;
    const wasDragging = draggingKey !== null;
    setDraggingKey(null);
    setPopoutArmed(false);
    if (
      wasDragging &&
      threadPopoutsSupported &&
      Math.abs(dy) >= POPOUT_DRAG_VERTICAL_THRESHOLD_PX
    ) {
      handlePopOutTab(origin.tab);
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
      className="relative flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-border/50 bg-background/75 px-3 backdrop-blur-md [-webkit-app-region:no-drag] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map((tab) => {
        const isActive = tab.key === activeKey;
        const shell = shellByKey.get(tab.key);
        const liveTitle = shell?.title?.trim() || tab.title;
        const isWorking =
          shell?.latestRun?.status === "running" || shell?.remoteWorking === true;
        const isDraggingThis = draggingKey === tab.key;

        return (
          <div
            key={tab.key}
            role="tab"
            tabIndex={isActive ? 0 : -1}
            aria-selected={isActive}
            data-chat-tab-key={tab.key}
            data-active={isActive ? "true" : "false"}
            onPointerDown={(event) => handleTabPointerDown(tab, event)}
            onPointerMove={handleTabPointerMove}
            onPointerUp={handleTabPointerUp}
            onPointerCancel={() => {
              dragOriginRef.current = null;
              setDraggingKey(null);
              setPopoutArmed(false);
            }}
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
            className={cn(
              "group/tab relative flex h-7 max-w-[13.5rem] min-w-[6.5rem] shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-all",
              isActive
                ? "border-border/80 bg-card/90 text-foreground shadow-xs"
                : "border-transparent bg-transparent text-muted-foreground hover:border-border/50 hover:bg-muted/50 hover:text-foreground",
              isDraggingThis && "opacity-75 ring-1 ring-primary/60",
            )}
          >
            {isWorking ? (
              <span aria-hidden className="size-1.5 shrink-0 animate-pulse rounded-full bg-info" />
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
          className="pointer-events-none fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-full border border-primary/40 bg-card/95 px-3 py-1 text-xs font-medium text-foreground shadow-lg backdrop-blur-xl"
        >
          {gt`Release to pop out into a separate window`}
        </span>
      ) : null}
    </div>
  );
}
