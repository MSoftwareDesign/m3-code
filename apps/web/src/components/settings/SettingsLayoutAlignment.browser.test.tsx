import "../../index.css";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { SecurityAuditSection } from "./SecurityAuditSection";
import { useLocalTokenSpeedStore } from "../../localTokenSpeedStore";
import { useLocalModelRuntimeStore } from "../../localModelRuntimeStore";
import { LocalRuntimePill } from "../chat/LocalRuntimeRow";
import { ComposerUsageRings } from "../chat/ThreadDetailsUsage";
import { ChatTabBar } from "../chat/ChatTabBar";
import { useChatTabsStore } from "../../chatTabsStore";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";

describe("Settings, Composer & Tab Bar responsive layout", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useLocalTokenSpeedStore.setState({
      showForLocalModels: true,
      showForServerModels: true,
      metricsByMessageId: {},
      activeStreamMessageId: null,
      activeServerStreamMessageId: null,
      latestServerMessageId: null,
    });
    useLocalModelRuntimeStore.setState({
      phase: "idle",
      targetModelKey: null,
      statusMessage: null,
      loadProgressPercent: null,
      errorMessage: null,
    });
    useChatTabsStore.setState({ tabs: [] });
  });

  it("keeps SecurityAuditSection heading wide and uncrushed from narrow through ultrawide widths", async () => {
    const previousBridge = window.desktopBridge;
    (window as unknown as { desktopBridge?: unknown }).desktopBridge = {
      ...(previousBridge ?? {}),
      runLocalSecurityAudit: async () => ({
        checkedAt: "2026-12-26T12:00:00Z",
        platform: "darwin",
        overallStatus: "fail",
        checks: [
          {
            id: "lmstudio-prompt-logging",
            category: "local-ai",
            title: "LM Studio prompt logging",
            status: "fail",
            summary: "2 old plaintext log files found.",
            autoFixable: true,
          },
          {
            id: "m3-userdata-permissions",
            category: "app",
            title: "Locked M3 data",
            status: "pass",
            summary: "~/.m3-code/userdata is owner-only (0700).",
            autoFixable: false,
          },
        ],
      }),
    };

    try {
      for (const width of [540, 740, 920, 1600, 2560]) {
        const screen = await render(
          <div style={{ width: `${width}px` }}>
            <SecurityAuditSection />
          </div>,
        );

        const heading = screen.getByRole("heading", { name: "Mac & Local AI Security Audit" });
        await expect.element(heading).toBeVisible();
        const rect = heading.element().getBoundingClientRect();
        expect(rect.width).toBeGreaterThanOrEqual(220);
        expect(rect.height).toBeLessThanOrEqual(48);

        const section = screen.getByTestId("security-audit-section").element() as HTMLElement;
        expect(section.scrollWidth).toBeLessThanOrEqual(section.clientWidth + 1);
        await screen.unmount();
      }
    } finally {
      (window as unknown as { desktopBridge?: unknown }).desktopBridge = previousBridge;
    }
  });

  it("keeps server tok/s pill constant width when wide and hides it gracefully on narrow composers", async () => {
    const setSpeed = (tps: number, streaming: boolean) => {
      useLocalTokenSpeedStore.setState({
        showForServerModels: true,
        metricsByMessageId: {
          "m-1": {
            messageId: "m-1",
            isLocal: false,
            startedAtMs: 1000,
            firstTokenAtMs: 1500,
            lastUpdateAtMs: 2500,
            outputTokens: 120,
            tokensPerSecond: tps,
            ttftSeconds: 0.5,
            streaming,
          },
        },
        activeServerStreamMessageId: streaming ? "m-1" : null,
        latestServerMessageId: "m-1",
      });
    };

    setSpeed(9.4, true);
    const wideScreen = await render(
      <div className="@container/composer-footer" style={{ width: "740px" }}>
        <ComposerUsageRings
          providerInstanceId={ProviderInstanceId.make("antigravity")}
          model="gemini-4-neon"
          providers={[]}
          sources={[]}
        />
      </div>,
    );

    const pill = wideScreen.getByTestId("server-composer-tps-pill").element();
    const width1 = pill.getBoundingClientRect().width;
    expect(width1).toBeGreaterThan(80);

    setSpeed(96.5, true);
    await expect.element(wideScreen.getByText("96.5 tok/s")).toBeVisible();
    const width2 = pill.getBoundingClientRect().width;

    setSpeed(142.8, false);
    await expect.element(wideScreen.getByText("142.8 tok/s")).toBeVisible();
    const width3 = pill.getBoundingClientRect().width;

    expect(Math.abs(width2 - width1)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(width3 - width1)).toBeLessThanOrEqual(0.5);
    await wideScreen.unmount();

    // On a tiny 360px composer, the tok/s pill hides so Model + Send never collide or clip
    const tinyScreen = await render(
      <div className="@container/composer-footer" style={{ width: "360px" }}>
        <ComposerUsageRings
          providerInstanceId={ProviderInstanceId.make("antigravity")}
          model="gemini-4-neon"
          providers={[]}
          sources={[]}
        />
      </div>,
    );
    const hiddenRect = tinyScreen
      .getByTestId("server-composer-tps-pill")
      .element()
      .getBoundingClientRect();
    expect(hiddenRect.width).toBe(0);
    await tinyScreen.unmount();
  });

  it("renders determinate percentage progress bar in LocalRuntimePill while loading", async () => {
    vi.stubGlobal("desktopBridge", { getLocalModelsConnection: async () => null });
    useLocalModelRuntimeStore.setState({
      phase: "loading",
      targetModelKey: "qwen4-35b-a3b-mlx",
      statusMessage: "Loading qwen4-35b-a3b…",
      loadProgressPercent: 42,
      errorMessage: null,
    });

    const screen = await render(
      <div className="@container/composer-footer" style={{ width: "740px" }}>
        <LocalRuntimePill
          environmentId={EnvironmentId.make("local")}
          model="lmstudio/qwen4-35b-a3b-mlx"
          loading
        />
      </div>,
    );

    await expect.element(screen.getByText("42%")).toBeVisible();
    const bar = screen.getByRole("progressbar").element();
    expect(bar.getAttribute("aria-valuenow")).toBe("42");
  });

  it("sizes ChatTabBar tabs uniformly across short and long titles and shrinks dynamically as tabs grow", async () => {
    const envId = EnvironmentId.make("local");
    const makeTab = (id: string, title: string) => ({
      key: `${envId}:${id}`,
      environmentId: envId,
      threadId: ThreadId.make(id),
      title,
    });

    useChatTabsStore.setState({
      tabs: [
        makeTab("t1", "Schedule"),
        makeTab("t2", "Sync Codex App Chats"),
        makeTab("t3", "Design a Rounded Plastic Enclosure for 3D Printing"),
      ],
    });

    const screen = await render(
      <div style={{ width: "900px" }}>
        <ChatTabBar
          activeThreadRef={{ environmentId: envId, threadId: ThreadId.make("t1") }}
          activeThreadTitle="Schedule"
          isServerThread
          onOpenTab={() => {}}
          onNewTab={() => {}}
        />
      </div>,
    );

    const tabs3 = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-chat-tab="true"]'),
    );
    expect(tabs3.length).toBe(3);
    const widths3 = tabs3.map((el) => el.getBoundingClientRect().width);
    expect(Math.max(...widths3) - Math.min(...widths3)).toBeLessThanOrEqual(2);

    // Add 7 more tabs (10 total) — all 10 should shrink uniformly together
    useChatTabsStore.setState({
      tabs: Array.from({ length: 10 }, (_, idx) =>
        makeTab(`t${idx + 1}`, idx % 2 === 0 ? "Short" : `Longer conversation title #${idx + 1}`),
      ),
    });
    await expect.element(screen.getByText("Longer conversation title #10")).toBeVisible();

    const tabs10 = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-chat-tab="true"]'),
    );
    expect(tabs10.length).toBe(10);
    const widths10 = tabs10.map((el) => el.getBoundingClientRect().width);
    expect(Math.max(...widths10) - Math.min(...widths10)).toBeLessThanOrEqual(2);
    expect(widths10[0]!).toBeLessThan(widths3[0]!);
  });
});
