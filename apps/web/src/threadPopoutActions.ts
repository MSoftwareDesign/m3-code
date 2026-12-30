import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg } from "gt-react";

import { findSharedRouteForThread } from "./components/rooms/rooms";
import { readPrimaryEnvironmentId } from "./state/environments";
import { useChatTabsStore } from "./chatTabsStore";
import { useRightPanelStore } from "./rightPanelStore";
import { toastManager } from "./components/ui/toast";
import { m } from "./i18n/messages";
import { useOwnerWindow } from "./lib/ownerWindow";
import { closeThreadPopout, openThreadPopout, useThreadPopoutStore } from "./threadPopoutStore";
import { buildThreadRouteParams } from "./threadRoutes";

/** Opens the thread in its own window. A failure leaves the thread where it is and says so. */
export function popOutThread(
  threadRef: ScopedThreadRef,
  drop?: { x: number; y: number },
  onOpened?: () => void,
): void {
  const reportFailure = (error?: unknown) => {
    toastManager.add({
      type: "error",
      title: m(msg("Could not open the thread window")),
      ...(error instanceof Error ? { description: error.message } : {}),
    });
  };
  void openThreadPopout(threadRef, undefined, drop).then((opened) => {
    if (!opened) reportFailure();
    else onOpened?.();
  }, reportFailure);
}

/**
 * For the chat a thread pop-out shows: closes the window and shows its thread in the main window,
 * which comes to the front. Null in the main window, which has nowhere to return to.
 */
export function useReturnToMainWindow():
  | ((
      title?: string | null,
      insertIndex?: number,
      sideChatParentRef?: ScopedThreadRef | null,
    ) => void)
  | null {
  const view = useOwnerWindow();
  // In a pop-out this is the pop-out's router, which brings the main window forward.
  const navigate = useNavigate();
  const threadRef = useThreadPopoutStore(
    (state) => state.popouts.find((popout) => popout.window === view)?.threadRef,
  );
  if (threadRef === undefined) return null;
  return (
    title?: string | null,
    insertIndex?: number,
    sideChatParentRef?: ScopedThreadRef | null,
  ) => {
    useChatTabsStore.getState().setIncomingDockDrag(null);
    if (sideChatParentRef) {
      // Side chats dock back into their parent conversation's right panel, never the main tab strip.
      useRightPanelStore.getState().openThread(sideChatParentRef, threadRef.threadId);
      closeThreadPopout(threadRef);
      void window.desktopBridge?.revealWindow();
      const sharedParent =
        sideChatParentRef.environmentId === readPrimaryEnvironmentId()
          ? findSharedRouteForThread(sideChatParentRef.threadId)
          : null;
      if (sharedParent) void navigate({ to: "/shared/$room/$chat", params: sharedParent });
      else
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(sideChatParentRef),
        });
      return;
    }
    useChatTabsStore.getState().openTab(threadRef, {
      title: title?.trim() || undefined,
      insertIndex,
    });
    closeThreadPopout(threadRef);
    void window.desktopBridge?.revealWindow();
    const shared =
      threadRef.environmentId === readPrimaryEnvironmentId()
        ? findSharedRouteForThread(threadRef.threadId)
        : null;
    if (shared) void navigate({ to: "/shared/$room/$chat", params: shared });
    else
      void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });
  };
}
