import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useChatTabsStore } from "./chatTabsStore";

const ENV = EnvironmentId.make("env-local");

describe("useChatTabsStore", () => {
  beforeEach(() => {
    useChatTabsStore.getState().resetTabsForTests();
  });

  it("opens, deduplicates, updates titles, and reorders browser-style chat tabs", () => {
    const refA = scopeThreadRef(ENV, ThreadId.make("thread-a"));
    const refB = scopeThreadRef(ENV, ThreadId.make("thread-b"));
    const refC = scopeThreadRef(ENV, ThreadId.make("thread-c"));

    const store = useChatTabsStore.getState();
    store.openTab(refA, { title: "Alpha chat", projectTitle: "M3 Code" });
    store.openTab(refB, { title: "Beta chat" });
    store.openTab(refC, { title: "Gamma chat" });
    store.openTab(refA, { title: "Alpha chat renamed" });

    let tabs = useChatTabsStore.getState().tabs;
    expect(tabs.map((t) => t.title)).toEqual(["Alpha chat renamed", "Beta chat", "Gamma chat"]);

    useChatTabsStore.getState().reorderTab(scopedThreadKey(refC), scopedThreadKey(refA));
    tabs = useChatTabsStore.getState().tabs;
    expect(tabs.map((t) => t.threadId)).toEqual(["thread-c", "thread-a", "thread-b"]);
  });

  it("returns the adjacent tab when closing the active tab and supports closing other tabs", () => {
    const refA = scopeThreadRef(ENV, ThreadId.make("thread-a"));
    const refB = scopeThreadRef(ENV, ThreadId.make("thread-b"));
    const refC = scopeThreadRef(ENV, ThreadId.make("thread-c"));
    const keyA = scopedThreadKey(refA);
    const keyB = scopedThreadKey(refB);
    const keyC = scopedThreadKey(refC);

    useChatTabsStore.getState().openTab(refA, { title: "A" });
    useChatTabsStore.getState().openTab(refB, { title: "B" });
    useChatTabsStore.getState().openTab(refC, { title: "C" });

    const nextActive = useChatTabsStore.getState().closeTab(keyB, keyB);
    expect(nextActive?.key).toBe(keyC);
    expect(useChatTabsStore.getState().tabs.map((t) => t.key)).toEqual([keyA, keyC]);

    useChatTabsStore.getState().closeOtherTabs(keyC);
    expect(useChatTabsStore.getState().tabs.map((t) => t.key)).toEqual([keyC]);
  });
});
