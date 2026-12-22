import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type UsageLimitSourceSnapshot,
  UsageLimitSourceId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  compactGlassWindowLabel,
  poolSources,
  resolveThreadDetailsLimits,
  resolveUsageLimitsRefreshDelayMs,
} from "./ThreadDetailsUsage.logic";

const now = Date.parse("2026-10-30T12:00:00.000Z");
const checkedAt = "2026-10-30T11:59:00.000Z";
const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("claudeAgent");

function limitsAt(usedPercent: number): ServerProviderUsageLimits {
  return {
    checkedAt,
    windows: [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent,
        windowDurationMins: 300,
        resetsAt: "2026-10-30T13:17:00.000Z",
      },
    ],
  };
}

const unsupported: ServerProviderUsageLimits = {
  checkedAt,
  windows: [],
  unavailable: { reason: "unsupported" },
};

function claudeInstance(usageLimits: ServerProviderUsageLimits): ServerProvider {
  return {
    instanceId,
    driver: claude,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: {
      status: "authenticated",
      type: "customEndpoint",
      label: "Custom API endpoint",
      endpoint: "http://127.0.0.1:8317",
    },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits,
  };
}

interface HubAccountInput {
  readonly id: string;
  readonly driver?: ProviderDriverKind;
  readonly models?: readonly string[];
  readonly limits: ServerProviderUsageLimits;
}

function hub(
  label: string,
  accounts: readonly HubAccountInput[],
  origin = "http://127.0.0.1:8317",
): UsageLimitSourceSnapshot {
  return {
    id: UsageLimitSourceId.make(label),
    kind: "cliproxy",
    label,
    origin,
    checkedAt,
    accounts: accounts.map((account) => ({
      id: account.id,
      driver: account.driver ?? claude,
      ...(account.models ? { models: account.models } : {}),
      usageLimits: account.limits,
    })),
  };
}

function shown(
  own: ServerProviderUsageLimits,
  sources: readonly UsageLimitSourceSnapshot[],
  model: string | null,
) {
  const resolved = resolveThreadDetailsLimits(
    instanceId,
    model,
    [claudeInstance(own)],
    sources,
    now,
  );
  if (resolved?.kind !== "pool") return resolved;
  return {
    kind: resolved.kind,
    rows: resolved.windows.map((window) => ({
      label: window.label,
      left: window.remainingPercent,
      accounts: window.members.length,
      from: poolSources(window),
    })),
  };
}

describe("resolveThreadDetailsLimits", () => {
  it.each([
    ["gemini-4-carbon", "gemini-5h"],
    ["claude-opus-5-5", "3p-5h"],
  ])("shows only the Antigravity quota pool for %s", (model, expectedWindow) => {
    const base = limitsAt(25).windows[0]!;
    const provider = {
      ...claudeInstance({
        checkedAt,
        windows: [
          { ...base, id: "gemini-5h", label: "Gemini Models · 5 hours" },
          { ...base, id: "3p-5h", label: "Third-party Models · 5 hours" },
        ],
      }),
      driver: ProviderDriverKind.make("antigravity"),
    };
    const result = resolveThreadDetailsLimits(instanceId, model, [provider], [], now);

    expect(
      result?.kind === "instance" && result.limits.windows.map((window) => window.id),
    ).toEqual([expectedWindow]);
  });

  it("pools only the accounts the hub routes the model to, even of another driver", () => {
    const sources = [
      hub("Hub", [
        { id: "a.json", models: ["claude-opus-5-5"], limits: limitsAt(10) },
        { id: "c.json", driver: codex, models: ["gpt-5.6-sol"], limits: limitsAt(30) },
      ]),
    ];
    expect(shown(unsupported, sources, "gpt-5.6-sol[1m]")).toEqual({
      kind: "pool",
      rows: [{ label: "Session", left: 70, accounts: 1, from: { hubs: ["Hub"], signedIn: false } }],
    });
  });
});

describe("compactGlassWindowLabel", () => {
  it("uses quoted hours and days and drops provider/model prefixes", () => {
    expect(
      compactGlassWindowLabel({
        kind: "session",
        label: "Gemini Models · 5-hour",
        windowDurationMins: 300,
      }),
    ).toBe("5 hours");
    expect(
      compactGlassWindowLabel({
        kind: "weekly",
        label: "Gemini Models · Weekly",
        windowDurationMins: 10080,
      }),
    ).toBe("7 days");
    expect(
      compactGlassWindowLabel({
        kind: "other",
        label: "Claude and GPT models · 1-day",
        windowDurationMins: 1440,
      }),
    ).toBe("1 day");
    expect(
      compactGlassWindowLabel({
        kind: "weekly",
        label: "Gemini Models · Weekly",
      }),
    ).toBe("7 days");
    expect(
      compactGlassWindowLabel({
        kind: "monthly",
        label: "Monthly spend",
      }),
    ).toBe("Monthly spend");
  });
});

describe("resolveUsageLimitsRefreshDelayMs", () => {
  it("refreshes immediately when a reset timestamp has already passed without a fresh check", () => {
    const resetAt = Date.parse("2026-10-30T12:00:00.000Z");
    expect(
      resolveUsageLimitsRefreshDelayMs({
        resetTimesMs: [resetAt],
        checkedAtMs: resetAt - 60_000,
        lastAttemptMs: null,
        expiredRetryCount: 0,
        nowMs: resetAt + 500,
      }),
    ).toBe(0);
  });

  it("caps expired-reset retries cleanly and backs off to the normal interval", () => {
    const resetAt = Date.parse("2026-10-30T12:00:00.000Z");
    const lastAttemptMs = resetAt + 20_000;
    expect(
      resolveUsageLimitsRefreshDelayMs({
        resetTimesMs: [resetAt],
        checkedAtMs: resetAt - 60_000,
        lastAttemptMs,
        expiredRetryCount: 4,
        nowMs: lastAttemptMs + 5_000,
      }),
    ).toBe(55_000);
  });

  it("schedules right after the earliest upcoming reset when sooner than the 60s cadence", () => {
    const nowMs = Date.parse("2026-10-30T12:00:00.000Z");
    expect(
      resolveUsageLimitsRefreshDelayMs({
        resetTimesMs: [nowMs + 10_000, nowMs + 86_400_000],
        checkedAtMs: nowMs,
        lastAttemptMs: nowMs,
        expiredRetryCount: 0,
        nowMs,
      }),
    ).toBe(12_000);
  });
});
