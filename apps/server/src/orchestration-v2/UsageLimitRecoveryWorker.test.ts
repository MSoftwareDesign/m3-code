import { assert, describe, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2DomainEvent,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ProviderInstances from "../provider/ProviderInstanceRegistry.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as UsageLimitRecoveryWorker from "./UsageLimitRecoveryWorker.ts";
import {
  fallbackTargetForTurn,
  limitFallbackCommand,
  limitRecoveryCommand,
} from "./usageLimitRecovery.ts";

it.effect("claims a reset authorization once across concurrent sweeps", () =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const until = "2099-01-01T00:00:00.000Z";
    yield* settings.updateSettings({ automaticCodexResetUntil: until });
    assert.isFalse(yield* settings.claimAutomaticCodexReset("2098-01-01T00:00:00.000Z"));
    const claims = yield* Effect.all(
      [settings.claimAutomaticCodexReset(until), settings.claimAutomaticCodexReset(until)],
      { concurrency: "unbounded" },
    );
    assert.deepEqual(claims.toSorted(), [false, true]);
    assert.isNull((yield* settings.getSettings).automaticCodexResetUntil);
  }).pipe(Effect.provide(ServerSettings.layerTest())),
);

it.effect("decrements multi-reset authorization remaining count until exhausted", () =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const until = "2099-01-01T00:00:00.000Z";
    yield* settings.updateSettings({
      automaticCodexResetUntil: until,
      automaticCodexResetRemaining: 2,
    });
    assert.isTrue(yield* settings.claimAutomaticCodexReset(until));
    let current = yield* settings.getSettings;
    assert.equal(current.automaticCodexResetUntil, until);
    assert.equal(current.automaticCodexResetRemaining, 1);
    assert.isTrue(yield* settings.claimAutomaticCodexReset(until));
    current = yield* settings.getSettings;
    assert.isNull(current.automaticCodexResetUntil);
    assert.isNull(current.automaticCodexResetRemaining);
    assert.isFalse(yield* settings.claimAutomaticCodexReset(until));
  }).pipe(Effect.provide(ServerSettings.layerTest())),
);

it.effect("idle sweeps skip SQL until the next wake time or a relevant event", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-07-01T09:00:00.000Z"));
    const startMs = Date.parse("2026-07-01T09:00:00.000Z");
    const queries = yield* Queue.unbounded<number>();
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const layer = UsageLimitRecoveryWorker.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Scheduler.layer,
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getLimitRecoveryCandidates: () =>
              Clock.currentTimeMillis.pipe(
                Effect.flatMap((nowMs) => Queue.offer(queries, nowMs - startMs)),
                Effect.as([]),
              ),
            // One armed thread resets at 60s.
            getLimitRecoveryWakeAt: (now) =>
              Effect.succeed(
                DateTime.toEpochMillis(now) < startMs + 60_000 ? startMs + 60_000 : null,
              ),
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({}),
          ProviderRegistry.layerEmpty,
          Layer.mock(ProviderInstances.ProviderInstanceRegistry)({}),
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.fromQueue(events),
          }),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({
              autoResumeLimitedThreads: true,
              snoozeLimitedThreads: false,
            } as never),
            streamChanges: Stream.never,
          }),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      assert.equal(yield* Queue.take(queries), 0);
      // Eleven idle ticks before the recorded wake time, then the wake tick itself.
      yield* TestClock.adjust("60 seconds");
      assert.equal(yield* Queue.take(queries), 60_000);
      yield* Queue.offer(events, {
        type: "turn-item.updated",
        payload: { type: "assistant_message" },
      } as never);
      yield* TestClock.adjust("30 seconds");
      yield* Queue.offer(events, { type: "run.updated", payload: { status: "failed" } } as never);
      yield* TestClock.adjust("5 seconds");
      // A streaming item at 90s does not wake it; the failed run does on the 95s tick.
      assert.equal(yield* Queue.take(queries), 95_000);
    }).pipe(Effect.provide(layer));
  }),
);

const HOUR_MS = 60 * 60 * 1000;
const nowMs = Date.parse("2026-10-19T12:00:00.000Z");

const failedThread = (failedAgoMs: number, resetAgoMs: number) => {
  const failedAt = DateTime.makeUnsafe(nowMs - failedAgoMs);
  const candidate: ProjectionStore.ProjectionLimitRecoveryCandidate = {
    id: ThreadId.make("thread:limited"),
    status: "failed",
    lastErrorClass: "usage_limit",
    usageLimitResetAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs - resetAgoMs)),
    latestRunId: RunId.make("run:limited"),
    latestRunCompletedAt: failedAt,
    updatedAt: failedAt,
    archivedAt: null,
    settledOverride: null,
    pendingRuntimeRequest: null,
    limitRecovery: null,
    snoozedUntil: null,
  };
  return candidate;
};

describe("limitRecoveryCommand arming", () => {
  it("does not freshly arm a failure whose reset passed days ago", () => {
    const thread = failedThread(5 * 24 * HOUR_MS, 4 * 24 * HOUR_MS);
    assert.isNull(limitRecoveryCommand(thread, true, nowMs));
    assert.isNull(limitRecoveryCommand(thread, true, nowMs, true));
  });

  it("still arms a failure whose reset only just passed", () => {
    const thread = failedThread(6 * HOUR_MS, HOUR_MS);
    const arm = limitRecoveryCommand(thread, true, nowMs);
    assert.equal(arm?.type, "thread.metadata.update");
  });
});

it("continues a recent blocked turn once with the authorized model, including when no reset time is known", () => {
  const target = { instanceId: ProviderInstanceId.make("gemini"), model: "test-model" };
  const thread = {
    ...failedThread(HOUR_MS, -HOUR_MS),
    usageLimitResetAt: null,
    usageLimitFallback: { from: ProviderInstanceId.make("codex"), target },
  };
  const provider = {
    instanceId: target.instanceId,
    driver: ProviderDriverKind.make("antigravity"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
    models: [{ slug: target.model, name: target.model, isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
  } satisfies ServerProvider;
  const command = limitFallbackCommand(thread, [provider], nowMs);
  assert(command?.type === "message.dispatch");
  assert.equal(command.manualContinuationOfRunId, thread.latestRunId);
  assert.isTrue(command.usageLimitFallback);
  assert.deepEqual(command.modelSelection, target);
  assert.deepEqual(limitFallbackCommand(thread, [provider], nowMs + 1), command);
  assert.isNull(limitFallbackCommand(thread, [], nowMs));
  assert.isNull(
    limitFallbackCommand(thread, [{ ...provider, auth: { status: "unauthenticated" } }], nowMs),
  );
  assert.isNull(limitFallbackCommand({ ...thread, usageLimitFallback: null }, [provider], nowMs));

  const source = {
    ...provider,
    instanceId: thread.usageLimitFallback.from,
    driver: ProviderDriverKind.make("codex"),
  };
  const automatic = {
    ...thread,
    usageLimitFallback: { from: source.instanceId, target: "automatic" as const },
  };
  const backups = {
    ...provider,
    models: ["gemini-flash", "gemini-generic", "gemini-carbon"].map((slug) => ({
      slug,
      name: slug,
      isCustom: false,
      capabilities: null,
    })),
  };
  const alternate = {
    ...provider,
    instanceId: ProviderInstanceId.make("second-account"),
    auth: { status: "authenticated" as const, email: "second@example.org" },
  };
  const unavailable = { ...provider, auth: { status: "unauthenticated" as const } };
  const fallbackProviders = [source, unavailable, alternate];
  assert.isNull(limitFallbackCommand(thread, fallbackProviders, nowMs));
  const approved = { allowAutomaticBackup: true, providerOrder: [alternate.instanceId] };
  const switched = limitFallbackCommand(thread, fallbackProviders, nowMs, approved);
  assert(switched?.type === "message.dispatch");
  assert.equal(switched.modelSelection?.instanceId, alternate.instanceId);
  const preferred = limitFallbackCommand(thread, [source, alternate, provider], nowMs, approved);
  assert(preferred?.type === "message.dispatch");
  assert.deepEqual(preferred.modelSelection, target);
  const blocked = {
    ...thread,
    usageLimitFallback: { from: provider.instanceId, target: "automatic" as const },
    lastErrorClass: "provider_error" as const,
    priorHandoffLimits: [
      {
        instanceId: source.instanceId,
        resetAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs + HOUR_MS)),
      },
    ],
  };
  assert.isNull(limitFallbackCommand(blocked, fallbackProviders, nowMs, approved));
  const openFailed = { ...blocked, failedFallbackOpen: true };
  const next = limitFallbackCommand(openFailed, fallbackProviders, nowMs, approved);
  assert(next?.type === "message.dispatch");
  assert.equal(next.modelSelection?.instanceId, alternate.instanceId);
  assert.include(next.text, "could not open a session");
  assert.isNull(limitRecoveryCommand(openFailed, true, nowMs));
  assert.isNull(
    limitFallbackCommand(openFailed, fallbackProviders, nowMs, { ...approved, mode: "wait" }),
  );
  assert.isNull(limitFallbackCommand(openFailed, [source, provider], nowMs, approved));
  const restored = limitFallbackCommand(openFailed, [source, provider], nowMs + HOUR_MS, approved);
  assert(restored?.type === "message.dispatch");
  assert.equal(restored.modelSelection?.instanceId, source.instanceId);
  for (const [effort, expected] of [
    ["low", "gemini-flash"],
    ["medium", "gemini-generic"],
    ["high", "gemini-carbon"],
  ] as const) {
    const result = limitFallbackCommand(
      {
        ...automatic,
        blockedModelSelection: {
          instanceId: source.instanceId,
          model: "source",
          options: [{ id: "reasoningEffort", value: effort }],
        },
      },
      [source, backups],
      nowMs,
    );
    assert(result?.type === "message.dispatch");
    assert.equal(result.modelSelection?.model, expected);
  }
  assert.isNull(limitFallbackCommand(automatic, [source], nowMs));
  const local = {
    ...provider,
    instanceId: ProviderInstanceId.make("opencode_lm_studio"),
    driver: ProviderDriverKind.make("opencode"),
    models: [{ slug: "lmstudio/gemma", name: "Gemma", isCustom: false, capabilities: null }],
  };
  const secondFailure = {
    ...automatic,
    usageLimitFallback: { from: backups.instanceId, target: "automatic" as const },
    priorHandoffLimits: [
      {
        instanceId: source.instanceId,
        resetAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs + 60_000)),
      },
    ],
  };
  const localHandoff = limitFallbackCommand(secondFailure, [source, backups, local], nowMs);
  assert(localHandoff?.type === "message.dispatch");
  assert.equal(localHandoff.modelSelection?.model, "lmstudio/gemma");
  assert.include(localHandoff.text, "to Gemma");
  const cloudHandoff = limitFallbackCommand(
    secondFailure,
    [source, backups, local],
    nowMs + 60_000,
  );
  assert(cloudHandoff?.type === "message.dispatch");
  assert.equal(cloudHandoff.modelSelection?.instanceId, source.instanceId);
  assert.isNull(
    limitFallbackCommand(
      {
        ...secondFailure,
        blockedModelSelection: {
          instanceId: source.instanceId,
          model: "source",
          options: [{ id: "reasoningEffort", value: "high" }],
        },
      },
      [source, backups, local],
      nowMs,
    ),
  );
});

it("selects from approved tiers using the blocked turn's effort", () => {
  const from = ProviderInstanceId.make("codex");
  const instanceId = ProviderInstanceId.make("gemini");
  const target = {
    quick: { instanceId, model: "quick" },
    standard: { instanceId, model: "balanced" },
    complex: { instanceId, model: "complex" },
  };
  const fallback = { from, target };
  for (const [value, expected] of [
    ["low", target.quick],
    ["medium", target.standard],
    ["high", target.complex],
    ["ultra", target.complex],
    ["persistent", target.complex],
  ] as const) {
    assert.deepEqual(
      fallbackTargetForTurn(fallback, {
        instanceId: from,
        model: "source",
        options: [{ id: "reasoningEffort", value }],
      }),
      expected,
    );
  }
  assert.deepEqual(fallbackTargetForTurn(fallback, undefined), target.standard);
});

it("respects fallback mode (chain, wait) and allowLocalFallback preferences", () => {
  const sourceId = ProviderInstanceId.make("codex");
  const geminiId = ProviderInstanceId.make("antigravity");
  const localId = ProviderInstanceId.make("opencode_lm_studio");
  const baseProvider = {
    enabled: true,
    installed: true,
    version: null,
    status: "ready" as const,
    auth: { status: "authenticated" as const },
    checkedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
    slashCommands: [],
    skills: [],
  };
  const source: ServerProvider = {
    ...baseProvider,
    instanceId: sourceId,
    driver: ProviderDriverKind.make("codex"),
    models: [{ slug: "gpt-5", name: "GPT-5", isCustom: false, capabilities: null }],
  };
  const gemini: ServerProvider = {
    ...baseProvider,
    instanceId: geminiId,
    driver: ProviderDriverKind.make("antigravity"),
    models: [
      { slug: "gemini-helium", name: "Gemini Helium", isCustom: false, capabilities: null },
      { slug: "gemini-hydrogen", name: "Gemini Hydrogen", isCustom: false, capabilities: null },
    ],
  };
  const local: ServerProvider = {
    ...baseProvider,
    instanceId: localId,
    driver: ProviderDriverKind.make("opencode"),
    models: [{ slug: "lmstudio/gemma", name: "Gemma", isCustom: false, capabilities: null }],
  };
  const thread = {
    ...failedThread(HOUR_MS, -HOUR_MS),
    usageLimitResetAt: null,
    usageLimitFallback: { from: sourceId, target: "automatic" as const },
  };
  // wait mode disables automatic switching
  assert.isNull(limitFallbackCommand(thread, [source, gemini, local], nowMs, { mode: "wait" }));
  // chain mode picks the first available model in order
  const chainFirst = limitFallbackCommand(thread, [source, gemini, local], nowMs, {
    mode: "chain",
    chain: [
      { instanceId: geminiId, model: "missing-model" },
      { instanceId: localId, model: "lmstudio/gemma" },
      { instanceId: geminiId, model: "gemini-hydrogen" },
    ],
    allowLocalFallback: true,
  });
  assert(chainFirst?.type === "message.dispatch");
  assert.deepEqual(chainFirst.modelSelection, { instanceId: localId, model: "lmstudio/gemma" });
  // disallowing local skips local entries in chain mode
  const chainNoLocal = limitFallbackCommand(thread, [source, gemini, local], nowMs, {
    mode: "chain",
    chain: [
      { instanceId: localId, model: "lmstudio/gemma" },
      { instanceId: geminiId, model: "gemini-hydrogen" },
    ],
    allowLocalFallback: false,
  });
  assert(chainNoLocal?.type === "message.dispatch");
  assert.deepEqual(chainNoLocal.modelSelection, {
    instanceId: geminiId,
    model: "gemini-hydrogen",
  });
  // chain mode returns null rather than switching to an unlisted model
  assert.isNull(
    limitFallbackCommand(thread, [source, gemini, local], nowMs, {
      mode: "chain",
      chain: [{ instanceId: localId, model: "lmstudio/gemma" }],
      allowLocalFallback: false,
    }),
  );
  // dynamic mode skips local when allowLocalFallback is false
  assert.isNull(
    limitFallbackCommand(thread, [source, local], nowMs, {
      mode: "dynamic",
      allowLocalFallback: false,
    }),
  );
});

it("prefers switching to a separate account of the same driver before another driver", () => {
  const proId = ProviderInstanceId.make("antigravity_mgravity");
  const personalId = ProviderInstanceId.make("antigravity");
  const codexId = ProviderInstanceId.make("codex");
  const baseProvider = {
    enabled: true,
    installed: true,
    version: null,
    status: "ready" as const,
    checkedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
    slashCommands: [],
    skills: [],
  };
  const pro: ServerProvider = {
    ...baseProvider,
    instanceId: proId,
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Mgravity",
    auth: { status: "authenticated", email: "pro@example.com" },
    models: [{ slug: "gemini-carbon", name: "Gemini Carbon", isCustom: false, capabilities: null }],
  };
  const personal: ServerProvider = {
    ...baseProvider,
    instanceId: personalId,
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Antigravity",
    auth: { status: "authenticated", email: "personal@example.com" },
    models: [
      { slug: "gemini-hydrogen", name: "Gemini Hydrogen", isCustom: false, capabilities: null },
    ],
  };
  const codex: ServerProvider = {
    ...baseProvider,
    instanceId: codexId,
    driver: ProviderDriverKind.make("codex"),
    auth: { status: "authenticated", email: "personal@example.com" },
    models: [{ slug: "gpt-5", name: "GPT-5", isCustom: false, capabilities: null }],
  };
  const thread = {
    ...failedThread(HOUR_MS, -HOUR_MS),
    usageLimitResetAt: null,
    usageLimitFallback: { from: proId, target: "automatic" as const },
  };
  // Distinct account on same driver is picked first.
  const switched = limitFallbackCommand(thread, [pro, codex, personal], nowMs, {
    mode: "dynamic",
  });
  assert(switched?.type === "message.dispatch");
  assert.deepEqual(switched.modelSelection, { instanceId: personalId, model: "gemini-hydrogen" });

  // Duplicate instance sharing the exact same email is skipped.
  const duplicateLogin: ServerProvider = {
    ...personal,
    auth: { status: "authenticated", email: "PRO@example.com" },
  };
  const skippedSameAccount = limitFallbackCommand(thread, [pro, duplicateLogin, codex], nowMs, {
    mode: "dynamic",
  });
  assert(skippedSameAccount?.type === "message.dispatch");
  assert.deepEqual(skippedSameAccount.modelSelection, { instanceId: codexId, model: "gpt-5" });

  // Chain mode with preferSameProviderAccount tries alternate account of X first, then ordered Y, then local Z only if complexity allows.
  const localId = ProviderInstanceId.make("opencode_lm_studio");
  const local: ServerProvider = {
    ...baseProvider,
    instanceId: localId,
    driver: ProviderDriverKind.make("opencode"),
    auth: { status: "authenticated" },
    models: [{ slug: "lmstudio/gemma", name: "Gemma", isCustom: false, capabilities: null }],
  };
  const chainOrder = [
    { instanceId: codexId, model: "gpt-5" },
    { instanceId: localId, model: "lmstudio/gemma" },
  ];
  const chainSiblingFirst = limitFallbackCommand(thread, [pro, personal, codex, local], nowMs, {
    mode: "chain",
    chain: chainOrder,
    preferSameProviderAccount: true,
    allowLocalFallback: true,
    localMaxComplexity: "quick",
  });
  assert(chainSiblingFirst?.type === "message.dispatch");
  assert.deepEqual(chainSiblingFirst.modelSelection, {
    instanceId: personalId,
    model: "gemini-hydrogen",
  });

  // When alternate account & Y are skipped, local Z runs for quick tasks but waits for reset on standard/complex tasks.
  const localOnlyChain = [{ instanceId: localId, model: "lmstudio/gemma" }];
  const easyLocal = limitFallbackCommand(
    {
      ...thread,
      blockedModelSelection: {
        instanceId: proId,
        model: "gemini-carbon",
        options: [{ id: "thought_level", value: "low" }],
      },
    },
    [pro, local],
    nowMs,
    {
      mode: "chain",
      chain: localOnlyChain,
      preferSameProviderAccount: true,
      allowLocalFallback: true,
      localMaxComplexity: "quick",
    },
  );
  assert(easyLocal?.type === "message.dispatch");
  assert.deepEqual(easyLocal.modelSelection, { instanceId: localId, model: "lmstudio/gemma" });

  assert.isNull(
    limitFallbackCommand(
      {
        ...thread,
        blockedModelSelection: {
          instanceId: proId,
          model: "gemini-carbon",
          options: [{ id: "thought_level", value: "medium" }],
        },
      },
      [pro, local],
      nowMs,
      {
        mode: "chain",
        chain: localOnlyChain,
        preferSameProviderAccount: true,
        allowLocalFallback: true,
        localMaxComplexity: "quick",
      },
    ),
  );
});

it("honors providerOrder and disabledProviders in dynamic and chain modes", () => {
  const proId = ProviderInstanceId.make("antigravity_mgravity");
  const personalId = ProviderInstanceId.make("antigravity");
  const codexId = ProviderInstanceId.make("codex");
  const claudeId = ProviderInstanceId.make("claudeAgent");
  const baseProvider = {
    enabled: true,
    installed: true,
    version: null,
    status: "ready" as const,
    checkedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
    slashCommands: [],
    skills: [],
  };
  const pro: ServerProvider = {
    ...baseProvider,
    instanceId: proId,
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Mgravity",
    auth: { status: "authenticated", email: "pro@example.com" },
    models: [{ slug: "gemini-carbon", name: "Gemini Carbon", isCustom: false, capabilities: null }],
  };
  const personal: ServerProvider = {
    ...baseProvider,
    instanceId: personalId,
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Antigravity",
    auth: { status: "authenticated", email: "personal@example.com" },
    models: [
      { slug: "gemini-hydrogen", name: "Gemini Hydrogen", isCustom: false, capabilities: null },
    ],
  };
  const codex: ServerProvider = {
    ...baseProvider,
    instanceId: codexId,
    driver: ProviderDriverKind.make("codex"),
    auth: { status: "authenticated", email: "personal@example.com" },
    models: [{ slug: "gpt-5", name: "GPT-5", isCustom: false, capabilities: null }],
  };
  const claude: ServerProvider = {
    ...baseProvider,
    instanceId: claudeId,
    driver: ProviderDriverKind.make("claudeAgent"),
    auth: { status: "authenticated", email: "personal@example.com" },
    models: [{ slug: "claude-sonnet", name: "Sonnet", isCustom: false, capabilities: null }],
  };
  const thread = {
    ...failedThread(HOUR_MS, -HOUR_MS),
    usageLimitResetAt: null,
    usageLimitFallback: { from: proId, target: "automatic" as const },
  };

  // Explicit providerOrder puts Claude ahead of Codex when same-provider preference is off.
  const ordered = limitFallbackCommand(thread, [pro, codex, claude], nowMs, {
    mode: "dynamic",
    preferSameProviderAccount: false,
    providerOrder: [claudeId, codexId],
  });
  assert(ordered?.type === "message.dispatch");
  assert.deepEqual(ordered.modelSelection, { instanceId: claudeId, model: "claude-sonnet" });

  // Disabling the sibling account skips it and picks the next ordered provider.
  const skippedSibling = limitFallbackCommand(thread, [pro, personal, codex, claude], nowMs, {
    mode: "dynamic",
    preferSameProviderAccount: true,
    providerOrder: [personalId, codexId, claudeId],
    disabledProviders: [personalId, codexId],
  });
  assert(skippedSibling?.type === "message.dispatch");
  assert.deepEqual(skippedSibling.modelSelection, { instanceId: claudeId, model: "claude-sonnet" });

  // Disabling a provider also skips it in chain mode.
  const chainSkipped = limitFallbackCommand(thread, [pro, personal, codex, claude], nowMs, {
    mode: "chain",
    preferSameProviderAccount: true,
    chain: [
      { instanceId: codexId, model: "gpt-5" },
      { instanceId: claudeId, model: "claude-sonnet" },
    ],
    disabledProviders: [personalId, codexId],
  });
  assert(chainSkipped?.type === "message.dispatch");
  assert.deepEqual(chainSkipped.modelSelection, { instanceId: claudeId, model: "claude-sonnet" });

  // An explicit agent-configured fallback overrides disabledProviders, allowLocalFallback, and wait mode.
  const explicitOverride = limitFallbackCommand(
    {
      ...thread,
      usageLimitFallback: {
        from: proId,
        target: {
          instanceId: codexId,
          model: "gpt-5",
          options: [{ id: "reasoningEffort", value: "persistent" }],
        },
      },
    },
    [pro, codex, claude],
    nowMs,
    {
      mode: "wait",
      allowAutomaticBackup: true,
      disabledProviders: [codexId],
      providerOrder: [claudeId, codexId],
    },
  );
  assert(explicitOverride?.type === "message.dispatch");
  assert.deepEqual(explicitOverride.modelSelection, {
    instanceId: codexId,
    model: "gpt-5",
    options: [{ id: "reasoningEffort", value: "persistent" }],
  });

  // When an Antigravity third-party (Claude) pool is exhausted and no other provider is available,
  // automatic fallback switches to the distinct Gemini pool on the same account without looping.
  const agyTwoPools: ServerProvider = {
    ...pro,
    models: [
      { slug: "claude-opus-5-5", name: "Claude Opus", isCustom: false, capabilities: null },
      { slug: "gemini-4-neon", name: "Gemini Neon", isCustom: false, capabilities: null },
    ],
    usageLimits: {
      checkedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
      windows: [
        {
          id: "third-party-5h",
          kind: "session",
          label: "Third-party · 5-hour",
          usedPercent: 100,
          resetsAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs + HOUR_MS)),
        },
        {
          id: "gemini-5h",
          kind: "session",
          label: "Gemini · 5-hour",
          usedPercent: 0,
          resetsAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs + HOUR_MS)),
        },
      ],
    },
  };
  const agyThread = {
    ...thread,
    currentModelSelection: { instanceId: proId, model: "claude-opus-5-5" },
    blockedModelSelection: {
      instanceId: proId,
      model: "claude-opus-5-5",
      options: [{ id: "thought_level", value: "high" }],
    },
  };
  const crossPool = limitFallbackCommand(agyThread, [agyTwoPools], nowMs, {
    mode: "dynamic",
    allowAutomaticBackup: true,
  });
  assert(crossPool?.type === "message.dispatch");
  assert.deepEqual(crossPool.modelSelection, { instanceId: proId, model: "gemini-4-neon" });

  // Once the account already appears in priorHandoffLimits, do not bounce back into it.
  assert.isNull(
    limitFallbackCommand(
      {
        ...agyThread,
        currentModelSelection: { instanceId: proId, model: "gemini-4-neon" },
        priorHandoffLimits: [
          { instanceId: proId, resetAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs + HOUR_MS)) },
        ],
      },
      [agyTwoPools],
      nowMs,
      { mode: "dynamic", allowAutomaticBackup: true },
    ),
  );
});
