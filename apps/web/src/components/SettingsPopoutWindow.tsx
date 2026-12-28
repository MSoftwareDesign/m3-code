import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { OwnerWindowContext } from "../lib/ownerWindow";
import { startWorkspaceFocusIn } from "../lib/workspaceFocus";
import { usePanelAnimationSettings } from "../panelAnimations";
import {
  createPopoutContainer,
  makeNodesWithThisDocument,
  mirrorDocumentStyles,
  stylesLoaded,
} from "../threadPopoutStore";
import { ConfirmDialogHost } from "./ConfirmDialogHost";
import { PortalContainerContext } from "./ui/portal-container";
import { SharedTooltipProvider } from "./ui/shared-tooltip";

export const SETTINGS_POPOUT_FRAME_NAME = "t3-settings-popout";

const revealSettingsListeners = new Set<() => void>();

/**
 * Brings an open native Settings window to the front—or reopens it if its OS window
 * was closed while the router remained on `/settings`.
 */
export function requestRevealOrReopenSettingsPopout(): void {
  for (const listener of revealSettingsListeners) {
    listener();
  }
}

interface SettingsPopoutHandle {
  readonly window: Window;
  readonly root: HTMLElement;
  readonly popups: HTMLElement;
  readonly stopMirroringStyles: () => void;
}

export function canUseNativeSettingsWindow(): boolean {
  return (
    typeof window !== "undefined" && typeof window.desktopBridge?.allowThreadPopout === "function"
  );
}

/**
 * Portals Settings into its own native Electron BrowserWindow centered on top of the main app
 * window, keeping the active chat completely uncovered and interactive.
 */
export function SettingsPopoutWindow({
  children,
  locationKey,
  onClose,
}: {
  readonly children: ReactNode;
  readonly locationKey: string;
  readonly onClose: () => void;
}) {
  const [handle, setHandle] = useState<SettingsPopoutHandle | null>(null);
  const [fallbackModal, setFallbackModal] = useState(false);
  const [reopenNonce, setReopenNonce] = useState(0);
  const handleRef = useRef<SettingsPopoutHandle | null>(null);
  const openingRef = useRef(false);
  handleRef.current = handle;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const panelAnimations = usePanelAnimationSettings();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens and cleans up the native Electron Settings window lifecycle
  useEffect(() => {
    let cancelled = false;
    let opened: SettingsPopoutHandle | null = null;
    let closingFromUnmount = false;
    let closeReported = false;
    let stopFocus = () => {};

    const reportClosed = () => {
      if (closeReported) return;
      closeReported = true;
      stopFocus();
      opened?.stopMirroringStyles();
      if (!cancelled) {
        setHandle(null);
      }
      if (!closingFromUnmount) {
        onCloseRef.current();
      }
    };

    const onMainWindowFocus = () => {
      if (opened && opened.window.closed) {
        reportClosed();
      }
    };

    const open = async () => {
      openingRef.current = true;
      try {
        await window.desktopBridge?.allowThreadPopout(SETTINGS_POPOUT_FRAME_NAME);
        if (cancelled) return;
        const child = window.open("about:blank", SETTINGS_POPOUT_FRAME_NAME, "popup");
        if (child === null) {
          if (!cancelled) setFallbackModal(true);
          return;
        }
        makeNodesWithThisDocument(child.document);
        const stopMirroringStyles = mirrorDocumentStyles(child.document);
        const closed = new Promise<"closed">((resolve) => {
          child.addEventListener("pagehide", () => resolve("closed"), { once: true });
          child.addEventListener("unload", () => resolve("closed"), { once: true });
        });
        const ready = await Promise.race([stylesLoaded(child.document), closed]);
        if (ready === "closed" || cancelled || child.closed) {
          stopMirroringStyles();
          if (!child.closed) child.close();
          if (!cancelled && !closingFromUnmount) onCloseRef.current();
          return;
        }
        const root = createPopoutContainer(child.document);
        const popups = createPopoutContainer(child.document);
        opened = { window: child, root, popups, stopMirroringStyles };

        stopFocus = startWorkspaceFocusIn(child.document);
        child.addEventListener("pagehide", reportClosed, { once: true });
        child.addEventListener("unload", reportClosed, { once: true });
        window.addEventListener("focus", onMainWindowFocus);

        setHandle(opened);
        void window.desktopBridge?.revealThreadPopout(SETTINGS_POPOUT_FRAME_NAME);
      } catch {
        if (!cancelled) setFallbackModal(true);
      } finally {
        openingRef.current = false;
      }
    };

    void open();

    return () => {
      cancelled = true;
      closingFromUnmount = true;
      window.removeEventListener("focus", onMainWindowFocus);
      stopFocus();
      if (opened) {
        opened.stopMirroringStyles();
        if (!opened.window.closed) {
          opened.window.close();
        }
      }
    };
  }, [reopenNonce]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- responds to Cmd+, or Settings button clicks even when already on /settings
  useEffect(() => {
    const onRevealRequest = () => {
      if (openingRef.current) return;
      const current = handleRef.current;
      if (current && !current.window.closed) {
        void window.desktopBridge?.revealThreadPopout(SETTINGS_POPOUT_FRAME_NAME);
        try {
          current.window.focus();
        } catch {
          // Ignore focus errors if window is transitioning.
        }
        return;
      }
      setHandle(null);
      setFallbackModal(false);
      setReopenNonce((n) => n + 1);
    };
    revealSettingsListeners.add(onRevealRequest);
    return () => {
      revealSettingsListeners.delete(onRevealRequest);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- brings the open Settings window back on top whenever Settings is navigated to again
  useEffect(() => {
    if (!handle) return;
    if (handle.window.closed) {
      setHandle(null);
      setReopenNonce((n) => n + 1);
      return;
    }
    void window.desktopBridge?.revealThreadPopout(SETTINGS_POPOUT_FRAME_NAME);
  }, [handle, locationKey]);

  if (fallbackModal) {
    return <>{children}</>;
  }

  if (!handle) {
    return null;
  }

  return createPortal(
    <div
      data-settings-popout-window="true"
      data-app-modal=""
      className="flex h-dvh min-h-0 w-full flex-col bg-background text-foreground"
      data-panel-animations={panelAnimations.active ? "true" : "false"}
      style={{ "--panel-animation-duration": `${panelAnimations.durationMs}ms` } as CSSProperties}
    >
      <title>Settings</title>
      <OwnerWindowContext value={handle.window}>
        <PortalContainerContext value={handle.popups}>
          <ConfirmDialogHost />
          <SharedTooltipProvider>{children}</SharedTooltipProvider>
        </PortalContainerContext>
      </OwnerWindowContext>
    </div>,
    handle.root,
  );
}
