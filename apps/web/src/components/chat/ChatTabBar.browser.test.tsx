import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useChatTabsStore } from "../../chatTabsStore";
import { render } from "../../../test/render";
import { ChatTabBar } from "./ChatTabBar";
import { ComputerUsePreview } from "./ComputerUsePreview";

const ENV = EnvironmentId.make("env-browser-test");

describe("ChatTabBar browser interactions", () => {
  beforeEach(() => {
    useChatTabsStore.getState().resetTabsForTests();
  });

  it("switches tabs on click and closes active side chat first on Cmd/Ctrl+W, then active tab", async () => {
    const refA = scopeThreadRef(ENV, ThreadId.make("thread-a"));
    const refB = scopeThreadRef(ENV, ThreadId.make("thread-b"));
    useChatTabsStore.getState().openTab(refA, { title: "Alpha Design" });
    useChatTabsStore.getState().openTab(refB, { title: "Beta Debug" });

    const opened: string[] = [];
    const closedSide = vi.fn();
    const newTab = vi.fn();

    await using screen = await render(
      <ChatTabBar
        activeThreadRef={refB}
        activeThreadTitle="Beta Debug"
        isServerThread
        hasActiveSideChat
        onOpenTab={(ref) => opened.push(ref.threadId)}
        onCloseSideChat={closedSide}
        onNewTab={newTab}
      />,
    );

    const tabs = screen.getByRole("tab");
    await expect.element(tabs.nth(0)).toHaveTextContent("Alpha Design");
    await expect.element(tabs.nth(1)).toHaveTextContent("Beta Debug");

    // Clicking tab 0 opens thread-a.
    await tabs.nth(0).click();
    expect(opened).toEqual(["thread-a"]);

    // Cmd/Ctrl+W closes active side chat first when one is open.
    const isMac = /Mac|iPhone|iPad/i.test(navigator.platform);
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "w",
        code: "KeyW",
        metaKey: isMac,
        ctrlKey: !isMac,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(closedSide).toHaveBeenCalledTimes(1);
    expect(useChatTabsStore.getState().tabs.length).toBe(2);

    // Rerender without active side chat: Cmd/Ctrl+W now closes the active tab (thread-b) and activates thread-a.
    await screen.rerender(
      <ChatTabBar
        activeThreadRef={refB}
        activeThreadTitle="Beta Debug"
        isServerThread
        hasActiveSideChat={false}
        onOpenTab={(ref) => opened.push(ref.threadId)}
        onNewTab={newTab}
      />,
    );
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "w",
        code: "KeyW",
        metaKey: isMac,
        ctrlKey: !isMac,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(useChatTabsStore.getState().tabs.map((t) => t.threadId)).toEqual(["thread-a"]);
    expect(opened[opened.length - 1]).toBe("thread-a");

    // Cmd/Ctrl+T triggers new tab.
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "t",
        code: "KeyT",
        metaKey: isMac,
        ctrlKey: !isMac,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(newTab).toHaveBeenCalledTimes(1);
  });

  it("shows a live preview tab at the exact insertion slot while dragging a popped-out chat back into the top bar", async () => {
    const refA = scopeThreadRef(ENV, ThreadId.make("thread-a"));
    const refB = scopeThreadRef(ENV, ThreadId.make("thread-b"));
    const refC = scopeThreadRef(ENV, ThreadId.make("thread-c"));
    useChatTabsStore.getState().openTab(refA, { title: "Alpha Design" });
    useChatTabsStore.getState().openTab(refB, { title: "Beta Debug" });

    await using _screen = await render(
      <ChatTabBar
        activeThreadRef={refA}
        activeThreadTitle="Alpha Design"
        isServerThread
        hasActiveSideChat={false}
        onOpenTab={() => {}}
      />,
    );

    useChatTabsStore.getState().setIncomingDockDrag({
      key: `${ENV}:thread-c`,
      title: "Gamma Popout",
      insertIndex: 1,
      overTabBar: true,
    });

    await vi.waitFor(() => {
      const tabBar = document.querySelector('[data-testid="chat-tab-bar"]');
      expect(tabBar?.getAttribute("data-dock-target")).toBe("active");
      const preview = document.querySelector('[data-testid="chat-tab-dock-preview"]');
      expect(preview?.textContent).toContain("Gamma Popout");
      const allTabElements = Array.from(tabBar?.querySelectorAll('[data-chat-tab="true"]') ?? []);
      expect(allTabElements.length).toBe(3);
      expect(allTabElements[1]?.getAttribute("data-testid")).toBe("chat-tab-dock-preview");
    });

    // Dropping at insertIndex 1 places Gamma Popout between Alpha Design and Beta Debug.
    useChatTabsStore.getState().setIncomingDockDrag(null);
    useChatTabsStore.getState().openTab(refC, { title: "Gamma Popout", insertIndex: 1 });
    expect(useChatTabsStore.getState().tabs.map((t) => t.threadId)).toEqual([
      "thread-a",
      "thread-c",
      "thread-b",
    ]);
  });
});

describe("ComputerUsePreview FaceTime corner PiP", () => {
  it("mounts as a single floating corner PiP portal with zero stacked static screenshots", async () => {
    const fakeObservation = {
      sourceThreadId: ThreadId.make("thread-pip"),
      sourceItemId: "item-1",
      item: {
        type: "dynamic_tool",
        toolName: "mcp__peekaboo__see",
        toolSurface: "computer",
        input: { app: "Safari" },
      },
    } as never;

    await using _screen = await render(
      <ComputerUsePreview
        environmentId={ENV}
        observation={fakeObservation}
        observations={[fakeObservation]}
      />,
    );

    const pip = document.querySelector('[data-testid="facetime-live-pip"]');
    expect(pip).not.toBeNull();
    expect(pip?.getAttribute("data-pip-corner")).toBe("bottom-right");
    // Ensure zero static <img> screenshot tiles are rendered inside the PiP.
    expect(pip?.querySelectorAll("img").length).toBe(0);
    expect(pip?.querySelector("video")).not.toBeNull();
  });
});
