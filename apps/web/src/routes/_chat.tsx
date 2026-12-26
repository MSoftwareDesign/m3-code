import { Outlet, createFileRoute, redirect, useLocation } from "@tanstack/react-router";

import { ThreadRouteView } from "../components/ThreadRouteView";
import { GlobalVoiceInputIndicator } from "../components/chat/GlobalVoiceInputIndicator";
import { isAppModalPage, useCloseAppModal } from "../components/sidebar/mainAppLocation";
import { SidebarInset } from "../components/ui/sidebar";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { retainThreadFindForRoute } from "../components/chat/threadFindStore";
import { ThreadLinkPrompt } from "../components/promptLinks/ThreadLinkPrompt";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import {
  canUseNativeSettingsWindow,
  SettingsPopoutWindow,
} from "../components/SettingsPopoutWindow";

function ChatRouteLayout() {
  // Render both routes here so draft promotion keeps the same ChatView mounted.
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  const location = useLocation({
    select: (loc) => ({ pathname: loc.pathname, href: loc.href }),
  });
  const closeAppModal = useCloseAppModal();

  const isSettingsRoute = modalOpen && location.pathname.startsWith("/settings");
  const nativeSettingsWindowOpen = isSettingsRoute && canUseNativeSettingsWindow();

  return (
    <>
      {shownTarget?.kind === "server" && (!modalOpen || nativeSettingsWindowOpen) ? (
        <ThreadLinkPrompt threadRef={shownTarget.threadRef} />
      ) : null}
      {shownTarget ? (
        <ThreadRouteView target={shownTarget} background={modalOpen && !nativeSettingsWindowOpen} />
      ) : modalOpen ? (
        <SidebarInset className="h-dvh" />
      ) : (
        <Outlet />
      )}
      {nativeSettingsWindowOpen ? (
        <SettingsPopoutWindow locationKey={location.href} onClose={() => void closeAppModal()}>
          <Outlet />
        </SettingsPopoutWindow>
      ) : modalOpen ? (
        <Outlet />
      ) : null}
      <GlobalVoiceInputIndicator hidden={modalOpen && !nativeSettingsWindowOpen} />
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
