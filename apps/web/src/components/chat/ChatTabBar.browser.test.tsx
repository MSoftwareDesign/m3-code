import "../../index.css";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { useChatTabsStore } from "../../chatTabsStore";
import { render } from "../../../test/render";
import { ChatTabBar } from "./ChatTabBar";
import { ComputerUsePreview } from "./ComputerUsePreview";

const ENV = EnvironmentId.make("env-browser-test");

describe("ChatTabBar browser interactions", () => {
  beforeEach(() => {
    useChatTabsStore.getState().resetTabsForTests();
  });

  it("switches tabs on click and closes the active main tab with Cmd/Ctrl+W", async () => {
    const refA = scopeThreadRef(ENV, ThreadId.make("thread-a"));
    const refB = scopeThreadRef(ENV, ThreadId.make("thread-b"));
    useChatTabsStore.getState().openTab(refA, { title: "Alpha Design" });
    useChatTabsStore.getState().openTab(refB, { title: "Beta Debug" });

    const opened: string[] = [];
    const newTab = vi.fn();

    await using screen = await render(
      <ChatTabBar
        activeThreadRef={refB}
        activeThreadTitle="Beta Debug"
        isServerThread
        onOpenTab={(ref) => opened.push(ref.threadId)}
        onNewTab={newTab}
      />,
    );

    const tabs = screen.getByRole("tab");
    await expect.element(tabs.nth(0)).toHaveTextContent("Alpha Design");
    await expect.element(tabs.nth(1)).toHaveTextContent("Beta Debug");

    // Clicking tab 0 opens thread-a.
    await tabs.nth(0).click();
    expect(opened).toEqual(["thread-a"]);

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
    const press = (key: string, options: KeyboardEventInit) =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          metaKey: isMac,
          ctrlKey: !isMac,
          cancelable: true,
          ...options,
        }),
      );
    press("T", { shiftKey: true });
    expect(useChatTabsStore.getState().tabs.map((tab) => tab.threadId)).toEqual([
      "thread-a",
      "thread-b",
    ]);
    expect(opened.at(-1)).toBe("thread-b");
    press("ArrowRight", { altKey: true });
    press("ArrowLeft", { altKey: true });
    expect(opened.slice(-2)).toEqual(["thread-a", "thread-a"]);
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

  it("shows ⌘1–⌘9 badges only while holding ⌘ and collapses crowded tabs to shortcut-only", async () => {
    const refs = Array.from({ length: 7 }, (_, i) =>
      scopeThreadRef(ENV, ThreadId.make(`tab-${i + 1}`)),
    );
    for (const [i, ref] of refs.entries()) {
      useChatTabsStore.getState().openTab(ref, { title: `Long Conversation Title ${i + 1}` });
    }

    await page.viewport(500, 600);
    await using _screen = await render(
      <ChatTabBar
        activeThreadRef={refs[0]!}
        activeThreadTitle="Long Conversation Title 1"
        isServerThread
        onOpenTab={() => {}}
      />,
    );

    // At rest (⌘ not held), no shortcut badges appear.
    expect(document.querySelector('[data-testid="chat-tab-shortcut-1"]')).toBeNull();

    // Hold Meta/Control depending on test platform.
    const holdKey = /mac/i.test(navigator.platform) ? "Meta" : "Control";
    // Quick combo (⌘+C) must NOT flash badges.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: holdKey, bubbles: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true }));
    window.dispatchEvent(new KeyboardEvent("keyup", { key: holdKey, bubbles: true }));
    expect(document.querySelector('[data-testid="chat-tab-shortcut-1"]')).toBeNull();

    // Holding ⌘ past the brief hold threshold reveals ⌘1–⌘7 badges.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: holdKey, bubbles: true }));
    await vi.waitFor(
      () => {
        expect(document.querySelector('[data-testid="chat-tab-shortcut-1"]')).not.toBeNull();
        expect(document.querySelector('[data-testid="chat-tab-shortcut-7"]')).not.toBeNull();
      },
      { timeout: 1500 },
    );

    // On crowded 500px bar with 7 tabs (~65px avg), title text collapses so only the badge shows.
    const firstTab = document.querySelector('[data-chat-tab="true"]')!;
    expect(firstTab.textContent).not.toContain("Long Conversation Title 1");

    // Release ⌘ -> badges vanish and titles return.
    window.dispatchEvent(new KeyboardEvent("keyup", { key: holdKey, bubbles: true }));
    await vi.waitFor(() => {
      expect(document.querySelector('[data-testid="chat-tab-shortcut-1"]')).toBeNull();
      expect(firstTab.textContent).toContain("Long Conversation Title 1");
    });
    await page.viewport(1280, 800);
  });

  it("maps ⌘9 to the last tab when 10+ tabs are open and never leaves middle tabs blank", async () => {
    const refs = Array.from({ length: 10 }, (_, i) =>
      scopeThreadRef(ENV, ThreadId.make(`many-tab-${i + 1}`)),
    );
    for (const [i, ref] of refs.entries()) {
      useChatTabsStore.getState().openTab(ref, { title: `Chat ${i + 1}` });
    }
    const opened: string[] = [];

    await page.viewport(500, 600);
    await using _screen = await render(
      <ChatTabBar
        activeThreadRef={refs[0]!}
        activeThreadTitle="Chat 1"
        isServerThread
        onOpenTab={(ref) => opened.push(ref.threadId)}
      />,
    );

    const holdKey = /mac/i.test(navigator.platform) ? "Meta" : "Control";
    const isMac = /mac/i.test(navigator.platform);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: holdKey, bubbles: true }));
    await vi.waitFor(
      () => {
        expect(document.querySelector('[data-testid="chat-tab-shortcut-9"]')).not.toBeNull();
      },
      { timeout: 1500 },
    );

    const allTabs = Array.from(document.querySelectorAll('[data-chat-tab="true"]'));
    expect(allTabs.length).toBe(10);
    // ⌘9 badge sits on the 10th (last) tab, not the 9th!
    expect(allTabs[8]!.querySelector('[data-testid="chat-tab-shortcut-9"]')).toBeNull();
    expect(allTabs[8]!.textContent).toContain("Chat 9");
    expect(allTabs[9]!.querySelector('[data-testid="chat-tab-shortcut-9"]')).not.toBeNull();

    // Pressing ⌘9 jumps to the 10th (last) tab.
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "9",
        metaKey: isMac,
        ctrlKey: !isMac,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(opened).toEqual(["many-tab-10"]);

    window.dispatchEvent(new KeyboardEvent("keyup", { key: holdKey, bubbles: true }));
    await page.viewport(1280, 800);
  });

  it("reorders tabs smoothly across multiple slots left-to-right and right-to-left without sinking below the bar", async () => {
    const refA = scopeThreadRef(ENV, ThreadId.make("drag-a"));
    const refB = scopeThreadRef(ENV, ThreadId.make("drag-b"));
    const refC = scopeThreadRef(ENV, ThreadId.make("drag-c"));
    const refD = scopeThreadRef(ENV, ThreadId.make("drag-d"));
    useChatTabsStore.getState().openTab(refA, { title: "Alpha" });
    useChatTabsStore.getState().openTab(refB, { title: "Beta" });
    useChatTabsStore.getState().openTab(refC, { title: "Gamma" });
    useChatTabsStore.getState().openTab(refD, { title: "Delta" });

    await page.viewport(1000, 600);
    await using _screen = await render(
      <ChatTabBar
        activeThreadRef={refA}
        activeThreadTitle="Alpha"
        isServerThread
        onOpenTab={() => {}}
      />,
    );

    const bar = document.querySelector<HTMLElement>('[data-testid="chat-tab-bar"]')!;
    const tabA = document.querySelector<HTMLElement>(`[data-chat-tab-key="${ENV}:drag-a"]`)!;
    const tabC = document.querySelector<HTMLElement>(`[data-chat-tab-key="${ENV}:drag-c"]`)!;
    const barRect = bar.getBoundingClientRect();
    const rectA = tabA.getBoundingClientRect();
    const rectC = tabC.getBoundingClientRect();

    // Drag Alpha left-to-right across Beta AND Gamma in one continuous drag (even with downward drift).
    const startX = rectA.left + rectA.width / 2;
    const startY = rectA.top + rectA.height / 2;
    tabA.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        buttons: 1,
        clientX: startX,
        clientY: startY,
        pointerId: 1,
      }),
    );
    // Step 1: drag past Beta
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        buttons: 1,
        clientX: startX + rectA.width,
        clientY: startY + 20,
        pointerId: 1,
      }),
    );
    // Step 2: keep dragging past Gamma (must NOT stop after 1 swap!)
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        buttons: 1,
        clientX: rectC.left + rectC.width * 0.8,
        clientY: startY + 25,
        pointerId: 1,
      }),
    );

    // Tab must stay strictly inside the horizontal rail (never sink below the bar's bottom border).
    expect(tabA.getBoundingClientRect().bottom).toBeLessThanOrEqual(barRect.bottom + 1);

    window.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        buttons: 0,
        clientX: rectC.left + rectC.width * 0.8,
        clientY: startY + 25,
        pointerId: 1,
      }),
    );

    expect(useChatTabsStore.getState().tabs.map((t) => t.threadId)).toEqual([
      "drag-b",
      "drag-c",
      "drag-a",
      "drag-d",
    ]);

    // Now drag Delta right-to-left all the way to index 0 in one continuous drag.
    const tabD = document.querySelector<HTMLElement>(`[data-chat-tab-key="${ENV}:drag-d"]`)!;
    const tabB = document.querySelector<HTMLElement>(`[data-chat-tab-key="${ENV}:drag-b"]`)!;
    const rectD = tabD.getBoundingClientRect();
    const rectB = tabB.getBoundingClientRect();
    tabD.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        buttons: 1,
        clientX: rectD.left + rectD.width / 2,
        clientY: startY,
        pointerId: 2,
      }),
    );
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        buttons: 1,
        clientX: rectB.left + 10,
        clientY: startY,
        pointerId: 2,
      }),
    );
    window.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        buttons: 0,
        clientX: rectB.left + 10,
        clientY: startY,
        pointerId: 2,
      }),
    );

    expect(useChatTabsStore.getState().tabs.map((t) => t.threadId)).toEqual([
      "drag-d",
      "drag-b",
      "drag-c",
      "drag-a",
    ]);
    await page.viewport(1280, 800);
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
    expect(pip?.getAttribute("data-pip-dock")).toBe("island");
    expect(pip?.getAttribute("data-pip-corner")).toBe("bottom-right");
    // Ensure zero static <img> screenshot tiles are rendered inside the PiP.
    expect(pip?.querySelectorAll("img").length).toBe(0);
    expect(pip?.querySelector("video")).not.toBeNull();
    // Single-window turns should not render the multi-window pill strip.
    expect(document.querySelector('[data-testid="pip-window-switcher"]')).toBeNull();
  });

  it("switches between multiple Codex & Peekaboo windows, focuses any selected window, and collapses cleanly", async () => {
    const calls: Array<{ appId: string; action: "focus" | "source" }> = [];
    const prevBridge = window.desktopBridge;
    const prevMediaDevices = navigator.mediaDevices;

    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 40;
    canvas.getContext("2d")?.fillRect(0, 0, 64, 40);
    const fakeStream = canvas.captureStream(5);

    Object.defineProperty(window, "desktopBridge", {
      configurable: true,
      value: {
        ...(prevBridge ?? {}),
        computerWindow: async (input: { appId: string; action: "focus" | "source" }) => {
          calls.push(input);
          return input.action === "source" ? `window:42:${input.appId}` : "focused";
        },
        getSnapShotState: async () => ({ macPermissions: { screenRecording: true } }),
      },
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => fakeStream.clone(),
      },
    });

    try {
      const obsBambu = {
        sourceThreadId: ThreadId.make("thread-pip-multi"),
        sourceItemId: "item-1",
        item: {
          type: "dynamic_tool",
          toolName: "peekaboo.see",
          toolSource: { key: "mcp:peekaboo", name: "peekaboo", kind: "integration" },
          input: { app_target: "BambuStudio" },
        },
      } as never;
      const obsFinder = {
        sourceThreadId: ThreadId.make("thread-pip-multi"),
        sourceItemId: "item-2",
        item: {
          type: "dynamic_tool",
          toolName: "cua_repl.js",
          toolSurface: "computer",
          toolSource: { key: "native-app:com.apple.finder", name: "Finder", kind: "computer" },
          toolIcon: { _tag: "native-app", app: { _tag: "app-id", appId: "com.apple.finder" } },
        },
      } as never;

      await using _screen = await render(
        <ComputerUsePreview
          environmentId={ENV}
          observation={obsFinder}
          observations={[obsBambu, obsFinder]}
        />,
      );

      // Wait for <video> to begin playing so the expanded PiP + multi-window strip render.
      await vi.waitFor(() => {
        expect(
          document
            .querySelector('[data-testid="facetime-live-pip"]')
            ?.getAttribute("data-pip-status"),
        ).toBe("playing");
      });

      const switcher = document.querySelector('[data-testid="pip-window-switcher"]');
      expect(switcher).not.toBeNull();
      const bambuPill = document.querySelector<HTMLButtonElement>(
        '[data-testid="pip-window-pill-app:bambustudio"]',
      );
      const finderPill = document.querySelector<HTMLButtonElement>(
        '[data-testid="pip-window-pill-app:finder"]',
      );
      expect(bambuPill?.textContent).toContain("Bambu Studio");
      expect(finderPill?.textContent).toContain("Finder");
      expect(finderPill?.getAttribute("data-window-active")).toBe("true");
      expect(finderPill?.getAttribute("data-window-selected")).toBe("true");

      // Focus arrow is always visible and focuses the currently displayed window (Finder).
      const focusBtn = document.querySelector<HTMLButtonElement>(
        '[data-testid="pip-focus-window"]',
      );
      expect(focusBtn).not.toBeNull();
      focusBtn?.click();
      await vi.waitFor(() => {
        expect(calls).toContainEqual({ appId: "com.apple.finder", action: "focus" });
      });

      // Clicking Bambu Studio pins the preview to Bambu Studio and streams it.
      bambuPill?.click();
      await vi.waitFor(() => {
        expect(bambuPill?.getAttribute("data-window-selected")).toBe("true");
        expect(calls).toContainEqual({ appId: "name:BambuStudio", action: "source" });
      });

      // Clicking the Focus arrow now focuses Bambu Studio!
      focusBtn?.click();
      await vi.waitFor(() => {
        expect(calls).toContainEqual({ appId: "name:BambuStudio", action: "focus" });
      });

      // Minimizing collapses to the pill, stops ScreenCaptureKit (<video> unmounted), and keeps focus arrow.
      const minimizeBtn = document.querySelector<HTMLButtonElement>('[data-testid="pip-minimize"]');
      minimizeBtn?.click();
      await vi.waitFor(() => {
        expect(document.querySelector("video")).toBeNull();
        expect(
          document.querySelector('[data-testid="pip-collapsed-toggle"]')?.textContent,
        ).toContain("Bambu Studio · 2 windows");
        expect(document.querySelector('[data-testid="pip-collapsed-focus"]')).not.toBeNull();
      });

      // Test across MacBook full-screen, Magnet half, quarter, narrow, and external ultrawide viewports.
      const expandPill = document.querySelector<HTMLButtonElement>(
        '[data-testid="pip-collapsed-toggle"]',
      );
      expandPill?.click();
      await vi.waitFor(() => {
        expect(
          document
            .querySelector('[data-testid="facetime-live-pip"]')
            ?.getAttribute("data-pip-status"),
        ).toBe("playing");
      });

      const viewports = [
        { width: 1512, height: 982 }, // MacBook Pro full screen
        { width: 756, height: 982 }, // Magnet left/right half
        { width: 500, height: 520 }, // Magnet quarter screen
        { width: 360, height: 640 }, // Ultra-narrow window
        { width: 2560, height: 1080 }, // External ultrawide monitor
      ];

      for (const vp of viewports) {
        await page.viewport(vp.width, vp.height);
        window.dispatchEvent(new Event("resize"));
        await vi.waitFor(() => {
          const pip = document.querySelector<HTMLElement>('[data-testid="facetime-live-pip"]');
          expect(pip).not.toBeNull();
          const rect = pip!.getBoundingClientRect();
          expect(rect.left).toBeGreaterThanOrEqual(0);
          expect(rect.right).toBeLessThanOrEqual(vp.width + 1);
          expect(rect.top).toBeGreaterThanOrEqual(0);
          expect(rect.bottom).toBeLessThanOrEqual(vp.height + 1);
          expect(getComputedStyle(pip!).zIndex).toBe("60");
        });

        // Verify all top-right controls stay visible (opacity 1) with no hidden hover disappearance.
        for (const testId of ["pip-toggle-expand", "pip-minimize", "pip-focus-window"]) {
          const btn = document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
          expect(btn).not.toBeNull();
          expect(Number(getComputedStyle(btn!).opacity)).toBe(1);
          const btnRect = btn!.getBoundingClientRect();
          expect(btnRect.width).toBeGreaterThanOrEqual(20);
          expect(btnRect.height).toBeGreaterThanOrEqual(20);
        }
      }

      // Reset viewport to normal laptop size and test dragging from collapsed pill + re-docking.
      await page.viewport(1280, 800);
      window.dispatchEvent(new Event("resize"));
      document.querySelector<HTMLButtonElement>('[data-testid="pip-minimize"]')?.click();
      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="pip-collapsed-toggle"]')).not.toBeNull();
      });

      const pip = document.querySelector<HTMLElement>('[data-testid="facetime-live-pip"]')!;
      const collapsedBtn = document.querySelector<HTMLButtonElement>(
        '[data-testid="pip-collapsed-toggle"]',
      )!;
      // Simulate dragging the minimized pill toward bottom-left corner.
      collapsedBtn.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          button: 0,
          clientX: 640,
          clientY: 20,
          pointerId: 1,
        }),
      );
      pip.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: 120,
          clientY: 700,
          pointerId: 1,
        }),
      );
      pip.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          clientX: 120,
          clientY: 700,
          pointerId: 1,
        }),
      );

      await vi.waitFor(() => {
        expect(pip.getAttribute("data-pip-dock")).toBe("corner");
        expect(pip.getAttribute("data-pip-corner")).toBe("bottom-left");
      });

      // Expand and verify 1-click re-dock to top-bar Dynamic Island.
      collapsedBtn.click();
      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="pip-dock-island"]')).not.toBeNull();
      });
      document.querySelector<HTMLButtonElement>('[data-testid="pip-dock-island"]')?.click();
      await vi.waitFor(() => {
        expect(pip.getAttribute("data-pip-dock")).toBe("island");
      });
    } finally {
      for (const track of fakeStream.getTracks()) track.stop();
      window.localStorage.removeItem("m3.facetimePipDock.v1");
      window.localStorage.removeItem("m3.facetimePipCorner.v1");
      Object.defineProperty(window, "desktopBridge", { configurable: true, value: prevBridge });
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: prevMediaDevices,
      });
    }
  });
});
