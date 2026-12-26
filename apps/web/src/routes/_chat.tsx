import { Outlet, createFileRoute, redirect, useLocation } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { ThreadRouteView } from "../components/ThreadRouteView";
import { GlobalVoiceInputIndicator } from "../components/chat/GlobalVoiceInputIndicator";
import { isAppModalPage } from "../components/sidebar/mainAppLocation";
import { SidebarInset } from "../components/ui/sidebar";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { retainThreadFindForRoute } from "../components/chat/threadFindStore";
import { ThreadLinkPrompt } from "../components/promptLinks/ThreadLinkPrompt";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import {
  MAX_SETTINGS_SPLIT_WIDTH,
  MIN_SETTINGS_SPLIT_WIDTH,
  useSettingsLayoutStore,
} from "../settingsLayoutStore";

function useIsWideForSettingsSplit(): boolean {
  const [wide, setWide] = useState(() =>
    typeof window === "undefined" ? true : window.innerWidth >= 960,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks desktop viewport width for side-by-side Settings split
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mql = window.matchMedia("(min-width: 960px)");
    const update = () => setWide(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);
  return wide;
}

function ChatRouteLayout() {
  // Render both routes here so draft promotion keeps the same ChatView mounted.
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  const pathname = useLocation({ select: (location) => location.pathname });
  const settingsMode = useSettingsLayoutStore((state) => state.mode);
  const settingsWidthPx = useSettingsLayoutStore((state) => state.widthPx);
  const setSettingsWidthPx = useSettingsLayoutStore((state) => state.setWidthPx);
  const isWideForSplit = useIsWideForSettingsSplit();
  const dragStateRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const isSettingsRoute = modalOpen && pathname.startsWith("/settings");
  const splitSettingsOpen =
    isSettingsRoute && shownTarget !== null && settingsMode === "split" && isWideForSplit;

  const effectiveSplitWidth =
    typeof window === "undefined"
      ? settingsWidthPx
      : Math.max(
          MIN_SETTINGS_SPLIT_WIDTH,
          Math.min(settingsWidthPx, Math.round(window.innerWidth * 0.58), MAX_SETTINGS_SPLIT_WIDTH),
        );

  return (
    <>
      {shownTarget?.kind === "server" && (!modalOpen || splitSettingsOpen) ? (
        <ThreadLinkPrompt threadRef={shownTarget.threadRef} />
      ) : null}
      {shownTarget ? (
        <ThreadRouteView target={shownTarget} background={modalOpen && !splitSettingsOpen} />
      ) : modalOpen ? (
        <SidebarInset className="h-dvh" />
      ) : (
        <Outlet />
      )}
      {splitSettingsOpen ? (
        <aside
          data-settings-split-pane="true"
          data-app-modal=""
          style={{ width: `${effectiveSplitWidth}px` }}
          className="relative z-30 flex h-svh shrink-0 flex-col border-l border-border bg-background text-foreground shadow-2xl/20 md:h-dvh"
        >
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize Settings pane"
            onPointerDown={(event) => {
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              dragStateRef.current = {
                startX: event.clientX,
                startWidth: effectiveSplitWidth,
              };
            }}
            onPointerMove={(event) => {
              const drag = dragStateRef.current;
              if (!drag) return;
              const deltaX = drag.startX - event.clientX;
              setSettingsWidthPx(drag.startWidth + deltaX);
            }}
            onPointerUp={() => {
              dragStateRef.current = null;
            }}
            onPointerCancel={() => {
              dragStateRef.current = null;
            }}
            className="absolute inset-y-0 -left-1 z-40 w-2 cursor-col-resize transition-colors hover:bg-primary/35 active:bg-primary/50"
          />
          <Outlet />
        </aside>
      ) : modalOpen ? (
        <Outlet />
      ) : null}
      <GlobalVoiceInputIndicator hidden={modalOpen && !splitSettingsOpen} />
    </>
  );
}

export const Route = createFileRoute("/_chat")({
  beforeLoad: async ({ context, location }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
    return { appModalPage: isAppModalPage(location.pathname) };
  },
  component: ChatRouteLayout,
  // Every match carries the whole location's params, so this layout sees the thread route's too.
  onEnter: ({ context, params }) => retainThreadFindForRouteMatch(context.appModalPage, params),
  onStay: ({ context, params }) => retainThreadFindForRouteMatch(context.appModalPage, params),
  onLeave: () => retainThreadFindForRoute({ modalPage: false, threadRef: null }),
});

function retainThreadFindForRouteMatch(
  modalPage: boolean,
  params: Partial<Record<"environmentId" | "threadId", string>>,
) {
  const target = resolveThreadRouteTarget(params);
  retainThreadFindForRoute({
    modalPage,
    threadRef: target?.kind === "server" ? target.threadRef : null,
  });
}
