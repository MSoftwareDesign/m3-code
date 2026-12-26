import "../../index.css";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { SecurityAuditSection } from "./SecurityAuditSection";
import { useLocalTokenSpeedStore } from "../../localTokenSpeedStore";
import { useLocalModelRuntimeStore } from "../../localModelRuntimeStore";
import { LocalRuntimePill } from "../chat/LocalRuntimeRow";
import { ComposerUsageRings } from "../chat/ThreadDetailsUsage";
import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";

describe("Settings & Composer layout alignment", () => {
  afterEach(() => {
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
  });

  it("keeps SecurityAuditSection heading wide and uncrushed at narrow, medium, and wide widths", async () => {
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

  it("keeps server tok/s composer pill width constant as digits change from 1 to 3 digits", async () => {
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
    const screen = await render(
      <ComposerUsageRings
        providerInstanceId={ProviderInstanceId.make("antigravity")}
        model="gemini-4-neon"
        providers={[]}
        sources={[]}
      />,
    );

    const pill = screen.getByTestId("server-composer-tps-pill").element();
    const width1 = pill.getBoundingClientRect().width;

    setSpeed(96.5, true);
    await expect.element(screen.getByText("96.5 tok/s")).toBeVisible();
    const width2 = pill.getBoundingClientRect().width;

    setSpeed(142.8, false);
    await expect.element(screen.getByText("142.8 tok/s")).toBeVisible();
    const width3 = pill.getBoundingClientRect().width;

    expect(Math.abs(width2 - width1)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(width3 - width1)).toBeLessThanOrEqual(0.5);
  });

  it("renders determinate percentage progress bar in LocalRuntimePill while loading", async () => {
    useLocalModelRuntimeStore.setState({
      phase: "loading",
      targetModelKey: "qwen4-35b-a3b-mlx",
      statusMessage: "Loading qwen4-35b-a3b…",
      loadProgressPercent: 42,
      errorMessage: null,
    });

    const screen = await render(
      <LocalRuntimePill
        environmentId={EnvironmentId.make("local")}
        model="lmstudio/qwen4-35b-a3b-mlx"
        loading
      />,
    );

    await expect.element(screen.getByText("42%")).toBeVisible();
    const bar = screen.getByRole("progressbar").element();
    expect(bar.getAttribute("aria-valuenow")).toBe("42");
  });
});
