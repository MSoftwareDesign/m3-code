import "../../index.css";
import { DriveAccess } from "../rooms/DriveAccess";
import { useRooms } from "../rooms/rooms";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { usePrivateThreadsStore } from "../../privateThreadsStore";
import {
  GuestShareDialog,
  GuestShareDialogHost,
  ShareChatHeaderButton,
} from "../chat/GuestShareControls";
import { DEFAULT_SHARE_PREFERENCES, updateSharePreferences } from "../chat/threadShare.logic";
import {
  requestRevealOrReopenSettingsPopout,
  SETTINGS_POPOUT_FRAME_NAME,
  SettingsPopoutWindow,
} from "../SettingsPopoutWindow";
import {
  getAttentionSound,
  getEffectiveCompletionSound,
  isCompletionSound,
  previewCompletionSound,
  setAttentionSound,
  setEffectiveCompletionSound,
} from "../../threadNotifications";
import { SidebarProjectFolderHeader } from "../sidebar/SidebarProjectFolderHeader";
import { NotificationSettings } from "./NotificationSettings";
import { ProjectIconPickerDialog } from "./ProjectIconPickerDialog";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { T3UpstreamSyncSection } from "./T3UpstreamSyncSection";

describe("End-to-end click-through audit of M3 features", () => {
  it("selects and tests Pop (WAV asset) and Tap (synth) with zero Telegram mentions", async () => {
    window.localStorage.removeItem("m3.completionSound.v1");
    window.localStorage.removeItem("m3.attentionSound.v1");

    expect(isCompletionSound("pop")).toBe(true);
    expect(isCompletionSound("tap")).toBe(true);
    expect(isCompletionSound("bogus")).toBe(false);

    // Track real Web Audio playback: BufferSource for Pop WAV, Oscillator for Tap synth.
    let bufferSourceStartCount = 0;
    let oscillatorCount = 0;
    const prevAudioCtx = window.AudioContext;
    class MockAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      resume = async () => {
        this.state = "running";
      };
      decodeAudioData = async () => ({ duration: 0.08 }) as unknown as AudioBuffer;
      createBufferSource() {
        return {
          buffer: null,
          connect: () => {},
          start: () => {
            bufferSourceStartCount += 1;
          },
        };
      }
      createBiquadFilter() {
        return {
          type: "lowpass",
          frequency: { setValueAtTime: () => {} },
          Q: { setValueAtTime: () => {} },
          connect: () => {},
        };
      }
      createOscillator() {
        oscillatorCount += 1;
        return {
          type: "sine",
          frequency: {
            setValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          connect: () => {},
          start: () => {},
          stop: () => {},
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: () => {},
            linearRampToValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          connect: () => {},
        };
      }
    }
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: MockAudioContext,
    });

    try {
      await using screen = await render(
        <SettingsScopeProvider search={{}} onChange={() => {}}>
          <NotificationSettings />
        </SettingsScopeProvider>,
      );

      // Click Completion sound dropdown -> confirm Pop & Tap labels with ZERO mention of Telegram.
      const completionTrigger = screen.getByRole("combobox", { name: "Completion sound" });
      await userEvent.click(completionTrigger);
      await vi.waitFor(() => {
        expect(document.querySelectorAll('[role="option"]').length).toBeGreaterThanOrEqual(7);
      });
      expect(document.body.textContent ?? "").not.toMatch(/telegram/i);
      const popOption = page.getByRole("option", { name: "Pop", exact: true });
      await userEvent.click(popOption);

      await vi.waitFor(() => {
        expect(getEffectiveCompletionSound()).toBe("pop");
        expect(completionTrigger.element().textContent).toContain("Pop");
        expect(bufferSourceStartCount).toBeGreaterThanOrEqual(1);
      });
      const popStartsAfterSelect = bufferSourceStartCount;

      // Click Test button right next to Completion sound — must immediately play Pop WAV again!
      const testButtons = screen.getByRole("button", { name: "Test" }).elements();
      expect(testButtons.length).toBeGreaterThanOrEqual(2);
      await userEvent.click(testButtons[0]!);
      await vi.waitFor(() => {
        expect(bufferSourceStartCount).toBeGreaterThan(popStartsAfterSelect);
      });

      // Click Attention sound dropdown and pick Tap (previous pitch-sweep synth).
      const attentionTrigger = screen.getByRole("combobox", { name: "Attention sound" });
      await userEvent.click(attentionTrigger);
      const tapAttentionOption = page.getByRole("option", { name: "Tap", exact: true });
      await userEvent.click(tapAttentionOption);

      await vi.waitFor(() => {
        expect(getAttentionSound()).toBe("tap");
        expect(attentionTrigger.element().textContent).toContain("Tap");
        expect(oscillatorCount).toBeGreaterThanOrEqual(2);
      });

      // Direct preview call works cleanly for both Pop and Tap.
      const beforeDirectPop = bufferSourceStartCount;
      await previewCompletionSound("pop", "completion", window);
      expect(bufferSourceStartCount).toBeGreaterThan(beforeDirectPop);
    } finally {
      setEffectiveCompletionSound("glass");
      setAttentionSound("default");
      window.localStorage.removeItem("m3.completionSound.v1");
      window.localStorage.removeItem("m3.attentionSound.v1");
      Object.defineProperty(window, "AudioContext", { configurable: true, value: prevAudioCtx });
    }
  });

  it("opens ProjectIconPickerDialog on the tab matching the currently applied icon", async () => {
    // 1. Automatic monogram (current = null) -> opens on Monogram tab!
    await using monoScreen = await render(
      <ProjectIconPickerDialog
        open
        current={null}
        projectName="M3 Code"
        onOpenChange={() => {}}
        onSelect={() => {}}
      />,
    );
    await vi.waitFor(() => {
      expect(
        page.getByRole("button", { name: "Monogram" }).element().getAttribute("aria-pressed"),
      ).toBe("true");
    });
    await monoScreen.unmount();

    // 2. Lucide icon -> opens on Icons tab!
    await using iconScreen = await render(
      <ProjectIconPickerDialog
        open
        current={{ kind: "lucide", name: "layers", color: "blue" }}
        projectName="M3 Code"
        onOpenChange={() => {}}
        onSelect={() => {}}
      />,
    );
    await vi.waitFor(() => {
      expect(
        page.getByRole("button", { name: "Icons" }).element().getAttribute("aria-pressed"),
      ).toBe("true");
    });
    await iconScreen.unmount();

    // 3. Emoji icon -> opens on Emoji tab!
    await using emojiScreen = await render(
      <ProjectIconPickerDialog
        open
        current={{ kind: "emoji", emoji: "🚀" }}
        projectName="M3 Code"
        onOpenChange={() => {}}
        onSelect={() => {}}
      />,
    );
    await vi.waitFor(() => {
      expect(
        page.getByRole("button", { name: "Emoji" }).element().getAttribute("aria-pressed"),
      ).toBe("true");
    });
    await emojiScreen.unmount();
  });

  it("reveals an open SettingsPopoutWindow and reopens it cleanly if its native window was closed", async () => {
    const prevBridge = window.desktopBridge;
    const prevOpen = window.open;
    const revealCalls: string[] = [];
    const openedChildren: Array<{ closed: boolean; focusCount: number }> = [];

    const makeFakeChildWindow = () => {
      const doc = document.implementation.createHTMLDocument("Settings");
      const listeners = new Map<string, Array<() => void>>();
      const state = { closed: false, focusCount: 0 };
      openedChildren.push(state);
      return {
        get closed() {
          return state.closed;
        },
        document: doc,
        focus: () => {
          state.focusCount += 1;
        },
        close: () => {
          state.closed = true;
        },
        addEventListener: (name: string, fn: () => void) => {
          const list = listeners.get(name) ?? [];
          list.push(fn);
          listeners.set(name, list);
        },
        removeEventListener: () => {},
      } as unknown as Window;
    };

    Object.defineProperty(window, "desktopBridge", {
      configurable: true,
      value: {
        ...prevBridge,
        allowThreadPopout: async () => {},
        revealThreadPopout: async (name: string) => {
          revealCalls.push(name);
        },
      },
    });
    window.open = (() => makeFakeChildWindow()) as typeof window.open;

    try {
      await using _screen = await render(
        <SettingsPopoutWindow locationKey="/settings/general" onClose={() => {}}>
          <div>Settings Body</div>
        </SettingsPopoutWindow>,
      );

      await vi.waitFor(() => {
        expect(openedChildren.length).toBe(1);
        expect(revealCalls).toContain(SETTINGS_POPOUT_FRAME_NAME);
      });

      // Pressing ⌘, or clicking Settings gear while open reveals & focuses the existing window.
      const revealsBefore = revealCalls.length;
      requestRevealOrReopenSettingsPopout();
      expect(revealCalls.length).toBeGreaterThan(revealsBefore);
      expect(openedChildren[0]!.focusCount).toBeGreaterThanOrEqual(1);

      // Simulate native OS window closed without unmounting route -> requesting reveal immediately reopens it!
      openedChildren[0]!.closed = true;
      requestRevealOrReopenSettingsPopout();
      await vi.waitFor(() => {
        expect(openedChildren.length).toBe(2);
      });
    } finally {
      window.open = prevOpen;
      Object.defineProperty(window, "desktopBridge", { configurable: true, value: prevBridge });
    }
  });

  it("only renames a project folder when clicking its left icon, while clicking the row expands/collapses", async () => {
    const onToggle = vi.fn();
    const onStartRename = vi.fn();
    const group = {
      projectKey: "proj:m3",
      id: ProjectId.make("proj-m3"),
      environmentId: EnvironmentId.make("local"),
      displayName: "M3 Code",
      title: "M3 Code",
      workspaceRoot: "/Users/me/Developer/m3-code",
      isScratch: false,
      pinned: false,
      archived: false,
      faviconPath: null,
      projectIcon: null,
      memberProjects: [],
    } as never;

    await using screen = await render(
      <ul>
        <SidebarProjectFolderHeader
          group={group}
          collapsed={false}
          hiddenThreads={[]}
          onToggle={onToggle}
          onNewThread={() => {}}
          onContextMenu={() => {}}
          onStartRename={onStartRename}
        />
      </ul>,
    );

    // Clicking the folder title bar ONLY toggles expand/collapse, never renames.
    await userEvent.click(screen.getByText("M3 Code"));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onStartRename).not.toHaveBeenCalled();

    // Clicking ONLY the left folder rename icon starts inline rename without toggling collapse!
    const renameIconBtn = document.querySelector<HTMLButtonElement>(
      '[data-folder-rename-icon="true"]',
    );
    expect(renameIconBtn).not.toBeNull();
    await userEvent.click(renameIconBtn!);
    expect(onStartRename).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("analyzes intertwined vs clean T3 upstream updates, selects features, and generates a copyable AI merge prompt", async () => {
    let mode: "intertwined" | "clean" = "intertwined";
    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("m3-upstream-status/status.json")) {
        return new Response(
          JSON.stringify(
            mode === "intertwined"
              ? {
                  checkedAt: "2026-12-28T08:00:00Z",
                  mergeBaseSha: "64fe9a63cd58",
                  upstreamSha: "b52a185901aa",
                  commitsAhead: 42,
                  status: "conflicts",
                  conflictingFiles: [
                    "apps/web/src/components/Sidebar.tsx",
                    "packages/shared/src/themePalettes.ts",
                  ],
                  upstreamFilesChangedCount: 90,
                  highlights: [
                    {
                      sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                      title: "feat(web): live diff minimap (#68101)",
                      category: "feature",
                    },
                    {
                      sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                      title: "fix(server): faster reconnect retry (#68102)",
                      category: "fix",
                    },
                  ],
                }
              : {
                  checkedAt: "2026-12-28T08:05:00Z",
                  mergeBaseSha: "64fe9a63cd58",
                  upstreamSha: "cccccccccc11",
                  commitsAhead: 3,
                  status: "clean_pr_ready",
                  prUrl: "https://github.com/MSoftwareDesign/m3-code/pull/101",
                  conflictingFiles: [],
                  upstreamFilesChangedCount: 4,
                  highlights: [
                    {
                      sha: "cccccccccccccccccccccccccccccccccccccccc",
                      title: "feat(web): quick theme preview (#68110)",
                      category: "feature",
                    },
                  ],
                },
          ),
          { status: 200 },
        );
      }
      // Return 403 on live GitHub API so component deterministically uses the exact Actions payload.
      return new Response("Rate limited", { status: 403 });
    }) as typeof fetch;

    const copiedTexts: string[] = [];
    const clipboardSpy = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockImplementation(async (text) => {
        copiedTexts.push(text);
      });

    try {
      await using screen = await render(
        <T3UpstreamSyncSection
          fetchImpl={fakeFetch}
          localRepoPathOverride="/Users/alex/workspace/m3-code"
        />,
      );

      // Wait for intertwined report to render.
      await vi.waitFor(() => {
        expect(
          document.querySelector('[data-testid="t3-upstream-status-badge"]')?.textContent,
        ).toContain("Intertwined T3 Updates");
      });

      // Verify Feature & Fix category badges render with identical uniform width & height!
      const categoryBadges = Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="t3-upstream-category-badge"]'),
      );
      expect(categoryBadges.length).toBe(2);
      const rect0 = categoryBadges[0]!.getBoundingClientRect();
      const rect1 = categoryBadges[1]!.getBoundingClientRect();
      expect(Math.round(rect0.width)).toBe(Math.round(rect1.width));
      expect(Math.round(rect0.height)).toBe(Math.round(rect1.height));

      // Expand overlapping M3 files and confirm conflicting files are displayed.
      await userEvent.click(screen.getByTestId("t3-upstream-conflicts-toggle"));
      await vi.waitFor(() => {
        const list = document.querySelector('[data-testid="t3-upstream-conflicts-list"]');
        expect(list?.textContent).toContain("apps/web/src/components/Sidebar.tsx");
        expect(list?.textContent).toContain("packages/shared/src/themePalettes.ts");
      });

      // Filter to Features only, select the diff minimap feature, and click Copy AI Merge Prompt.
      await userEvent.click(screen.getByTestId("t3-upstream-filter-features"));
      const checkbox = screen.getByRole("checkbox", { name: /live diff minimap/i });
      await userEvent.click(checkbox);

      const copyBtn = screen.getByTestId("t3-upstream-copy-prompt-btn");
      expect(copyBtn.element().textContent).toContain("1 selected");
      await userEvent.click(copyBtn);

      await vi.waitFor(() => {
        expect(copyBtn.element().textContent).toContain("Prompt Copied");
        const preview = document.querySelector('[data-testid="t3-upstream-prompt-preview"]');
        expect(preview?.textContent).toContain("live diff minimap (#68101)");
        expect(preview?.textContent).toContain("apps/web/src/components/Sidebar.tsx");
        expect(preview?.textContent).toContain("/Users/alex/workspace/m3-code");
        expect(preview?.textContent).not.toMatch(/telegram/i);
      });
      expect(copiedTexts[0]).toContain("/Users/alex/workspace/m3-code");

      // Switch backend payload to a clean T3 Upstream Update and click Check now!
      mode = "clean";
      await userEvent.click(screen.getByTestId("t3-upstream-check-btn"));
      await vi.waitFor(() => {
        expect(
          document.querySelector('[data-testid="t3-upstream-status-badge"]')?.textContent,
        ).toContain("Clean T3 Upstream Update");
        expect(screen.getByText("Open Clean Sync PR ↗").element()).toBeTruthy();
      });
    } finally {
      clipboardSpy.mockRestore();
    }
  });

  it("opens Share Chat dialog from header button, switches tabs, round-trips handoff code, and enforces Private Mode guard", async () => {
    updateSharePreferences(DEFAULT_SHARE_PREFERENCES);
    const threadRef = scopeThreadRef(
      EnvironmentId.make("local"),
      ThreadId.make("thread-share-audit"),
    );
    const copied: string[] = [];
    const clipboardSpy = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockImplementation(async (text) => {
        copied.push(text);
      });

    try {
      // 1. Clicking ShareChatHeaderButton opens the unified Share Chat dialog via GuestShareDialogHost!
      await using headerScreen = await render(
        <AppAtomRegistryProvider>
          <ShareChatHeaderButton threadRef={threadRef} />
          <GuestShareDialogHost />
        </AppAtomRegistryProvider>,
      );

      await userEvent.click(headerScreen.getByTestId("chat-header-share-btn"));
      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="share-chat-dialog"]')).not.toBeNull();
      });

      await userEvent.click(page.getByTestId("share-tab-live"));
      await userEvent.click(page.getByTestId("share-tab-machines"));
      expect(page.getByRole("button", { name: "Manage access" }).element()).toBeTruthy();
      expect(page.getByRole("button", { name: "Connections" }).element()).toBeTruthy();
      // 2. Copy M3 Handoff Code on Hand Off tab, then paste it into Import tab and verify parsing!
      await userEvent.click(page.getByTestId("share-tab-handoff"));
      await userEvent.click(page.getByTestId("share-copy-handoff-code-btn"));
      await vi.waitFor(() => {
        expect(copied.length).toBe(1);
        expect(copied[0]?.startsWith("m3chat:v1:")).toBe(true);
      });

      // Toggle Share Preferences and confirm persistence.
      await userEvent.click(page.getByTestId("share-preferences-toggle"));
      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="share-preferences-panel"]')).not.toBeNull();
      });

      // Switch to Export tab & toggle preview.
      await userEvent.click(page.getByTestId("share-tab-export"));
      await userEvent.click(page.getByTestId("share-copy-markdown-btn"));
      await vi.waitFor(() => {
        expect(copied.length).toBe(2);
        expect(copied[1]).toContain("# Shared Chat");
      });

      // Switch to Import tab, paste copied M3 Handoff Code -> Continue in New Chat button appears!
      await userEvent.click(page.getByTestId("share-tab-import"));
      const textarea = page.getByTestId("share-import-textarea");
      await userEvent.fill(textarea, copied[0]!);
      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="share-import-preview"]')).not.toBeNull();
        expect(document.querySelector('[data-testid="share-import-continue-btn"]')).not.toBeNull();
      });
      await headerScreen.unmount();

      // 3. Private Mode guard disables share buttons until explicitly confirmed.
      usePrivateThreadsStore.setState({ privateThreadIds: new Set([threadRef.threadId]) });
      await using privateScreen = await render(
        <GuestShareDialog threadRef={threadRef} onClose={() => {}} />,
      );

      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="share-private-warning"]')).not.toBeNull();
      });
      await userEvent.click(page.getByTestId("share-tab-handoff"));
      const copyPromptBtn = page
        .getByTestId("share-copy-handoff-prompt-btn")
        .element() as HTMLButtonElement;
      expect(copyPromptBtn.disabled).toBe(true);

      await userEvent.click(page.getByTestId("share-private-confirm-checkbox"));
      await vi.waitFor(() => {
        expect(copyPromptBtn.disabled).toBe(false);
      });
      await privateScreen.unmount();
    } finally {
      usePrivateThreadsStore.setState({ privateThreadIds: new Set() });
      updateSharePreferences(DEFAULT_SHARE_PREFERENCES);
      clipboardSpy.mockRestore();
    }
  });
});

it("shares with one email, keeps links restricted by default and never creates a share for invalid input", async () => {
  const previous = window.desktopBridge;
  const initial = useRooms.getState();
  const send = vi.fn(async () => ({
    entries: [],
    folder: "drive:test",
    unchanged: true,
    permissions: [{ label: "Other member", role: "writer" }],
  }));
  const ensure = vi.fn(async () => ({ room: "room", chat: "chat" }));
  try {
    Object.defineProperty(window, "desktopBridge", {
      configurable: true,
      value: { sharedRooms: send },
    });
    useRooms.setState({ folder: null, driveEmail: "" });
    await using screen = await render(
      <div style={{ width: "380px" }}>
        <DriveAccess sharedRoomId={null} ensureDriveSharedRoom={ensure} />
      </div>,
    );
    await expect
      .element(screen.getByRole("link", { name: "Privacy policy" }))
      .toHaveAttribute("href", "https://msoftwaredesign.github.io/m3-code/privacy.html");
    expect(send).not.toHaveBeenCalled();
    useRooms.setState({ folder: "drive:test", driveEmail: "owner@example.com" });
    const input = screen.getByTestId("share-email-input");
    const share = screen.getByTestId("share-email-submit-btn");
    await input.fill("invalid");
    await share.click();
    expect(ensure).not.toHaveBeenCalled();
    await input.fill("member@example.com");
    await share.click();
    await expect.element(screen.getByText("Other member")).toBeVisible();
    expect(send).toHaveBeenCalledExactlyOnceWith({
      action: "shareEmail",
      email: "member@example.com",
      role: "writer",
      folder: "drive:test",
      room: "room",
    });
    const accessTrigger = screen.getByTestId("share-link-access-trigger");
    await expect.element(accessTrigger).toHaveTextContent("Restricted");
    await accessTrigger.click();
    const readerOption = page.getByTestId("share-link-access-reader");
    await expect.element(readerOption).toBeVisible();
    const triggerRect = accessTrigger.element().getBoundingClientRect();
    const popupEl = document.querySelector<HTMLElement>('[data-slot="menu-popup"]');
    expect(popupEl).not.toBeNull();
    const popupRect = popupEl!.getBoundingClientRect();
    expect(popupRect.top).toBeGreaterThanOrEqual(triggerRect.bottom - 2);
    await readerOption.click();
    expect(send).toHaveBeenLastCalledWith({
      action: "setLinkAccess",
      anyone: true,
      role: "reader",
      folder: "drive:test",
      room: "room",
    });
  } finally {
    useRooms.setState(initial, true);
    Object.defineProperty(window, "desktopBridge", { configurable: true, value: previous });
  }
});
