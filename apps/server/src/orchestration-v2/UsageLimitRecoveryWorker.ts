import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import {
  CommandId,
  MessageId,
  type OrchestrationV2DomainEvent,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ProviderInstances from "../provider/ProviderInstanceRegistry.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { routineSpan } from "@t3tools/shared/observability";
import { ensureLocalModelReady } from "./ensureLocalModelServer.ts";
import {
  isLocalFallbackModel,
  limitFallbackCommand,
  limitRecoveryCommand,
} from "./usageLimitRecovery.ts";

// Events that can make a thread a candidate or change its command; streaming items cannot.
const affectsLimitRecovery = (event: OrchestrationV2DomainEvent) =>
  event.type.startsWith("thread.") ||
  event.type === "run.created" ||
  event.type === "run.updated" ||
  event.type === "runtime-request.updated" ||
  event.type.startsWith("provider-session.") ||
  (event.type === "turn-item.updated" && event.payload.type === "error");

const makeSweep = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const providerInstances = yield* ProviderInstances.ProviderInstanceRegistry;
  const due = DueHint.make();
  let attemptedFallbacks = new Map<string, string>();
  yield* forkParked(
    Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
      affectsLimitRecovery(event) ? due.invalidate : Effect.void,
    ),
  );
  yield* forkParked(Stream.runForEach(settings.streamChanges, () => due.invalidate));
  yield* forkParked(Stream.runForEach(providerRegistry.streamChanges, () => due.invalidate));
  const redeemAuthorizedReset = Effect.fn("UsageLimitRecoveryWorker.redeemAuthorizedReset")(
    function* (
      thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
      providers: readonly ServerProvider[],
      until: string | null | undefined,
      nowMs: number,
    ) {
      const runId = thread.latestRunId;
      const selection = thread.currentModelSelection;
      if (
        thread.lastErrorClass !== "usage_limit" ||
        selection?.instanceId !== "codex" ||
        !runId ||
        !thread.usageLimitFallback ||
        !until ||
        Date.parse(until) <= nowMs ||
        (thread.snoozedUntil && DateTime.toEpochMillis(thread.snoozedUntil) > nowMs)
      )
        return false;
      const provider = providers.find(({ instanceId }) => instanceId === selection.instanceId);
      if (
        provider?.driver !== "codex" ||
        !provider.enabled ||
        provider.auth.status !== "authenticated" ||
        !provider.usageLimits?.resetCredits?.availableCount ||
        !exhaustedUsageWindow(provider, nowMs, selection.model)
      )
        return false;
      const instance = yield* providerInstances.getInstance(selection.instanceId);
      if (!instance?.consumeResetCredit) return false;
      // Claim before sending the request. If the outcome is unknown, another sweep must not spend twice.
      if (!(yield* settings.claimAutomaticCodexReset(until))) return false;
      const outcome = yield* instance.consumeResetCredit(
        provider.usageLimits.resetCredits.nextCreditId,
      );
      if (outcome !== "reset") return false;
      yield* providerRegistry.refreshUsageLimits(selection.instanceId, { fresh: true });
      const updated = (yield* providerRegistry.getProviders).find(
        ({ instanceId }) => instanceId === selection.instanceId,
      );
      if (
        !updated?.usageLimits?.windows.length ||
        updated.usageLimits.checkedAt === provider.usageLimits.checkedAt ||
        updated.usageLimits.unavailable ||
        updated.usageLimits.credentialFingerprint !== provider.usageLimits.credentialFingerprint ||
        exhaustedUsageWindow(updated, nowMs, selection.model)
      )
        return false;
      const id = `automatic-codex-reset:${thread.id}:${runId}`;
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(id),
        messageId: MessageId.make(id),
        threadId: thread.id,
        manualContinuationOfRunId: runId,
        modelSelection: selection,
        text: "M3 used one preauthorized Codex reset credit.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "agent",
        creationSource: "server",
      });
      return true;
    },
  );
  return Effect.fn("UsageLimitRecoveryWorker.sweep", { attributes: routineSpan })(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    if (yield* due.isIdle(nowMs)) return;
    const readVersion = yield* due.version;
    const preferences = yield* settings.getSettings;
    const candidates = yield* projections.getLimitRecoveryCandidates({
      now,
      autoResume: preferences.autoResumeLimitedThreads,
      snooze: preferences.snoozeLimitedThreads,
      includeProviderFallback: true,
    });
    const providers = candidates.some((thread) => thread.usageLimitFallback)
      ? yield* providerRegistry.getProviders
      : [];
    const currentAttempts = new Map<string, string>();
    let acted = false;
    let nextHandoffReset = Infinity;
    for (const thread of candidates) {
      for (const limit of thread.priorHandoffLimits ?? []) {
        const reset = Date.parse(limit.resetAt ?? "");
        if (reset > nowMs) nextHandoffReset = Math.min(nextHandoffReset, reset);
      }
      const tryFallback = Effect.gen(function* () {
        if (!thread.usageLimitFallback) return false;
        const disabled = new Set<ProviderInstanceId>(preferences.usageLimitDisabledProviders);
        // Bound this sweep to one try per instance. A session that fails to open
        // after dispatch is handled by the next sweep from the persisted run.
        for (let i = 0; i < providers.length; i++) {
          const fallback = limitFallbackCommand(thread, providers, nowMs, {
            mode: preferences.usageLimitFallbackMode,
            allowAutomaticBackup: preferences.autoResumeLimitedThreads,
            chain: preferences.usageLimitFallbackChain,
            providerOrder: preferences.usageLimitProviderOrder,
            disabledProviders: [...disabled],
            preferSameProviderAccount: preferences.usageLimitPreferSameProviderAccount,
            allowLocalFallback: preferences.usageLimitAllowLocalFallback,
            localMaxComplexity: preferences.usageLimitLocalMaxComplexity,
          });
          if (fallback?.type !== "message.dispatch" || !fallback.modelSelection) return false;
          const selection = fallback.modelSelection;
          const attempt = `${fallback.commandId}:${selection.instanceId}:${selection.model}:${(selection.options ?? []).map((option) => `${option.id}=${String(option.value)}`).join(",")}`;
          if (attemptedFallbacks.get(thread.id) === attempt) {
            currentAttempts.set(thread.id, attempt);
            return false;
          }
          const ready = isLocalFallbackModel(selection.instanceId, selection.model)
            ? ensureLocalModelReady(selection.model)
            : Effect.void;
          const result = yield* ready.pipe(
            Effect.andThen(threads.dispatch(fallback)),
            Effect.result,
          );
          if (result._tag === "Success") {
            currentAttempts.set(thread.id, attempt);
            return true;
          }
          yield* Effect.logWarning("orchestration-v2.limit-fallback.dispatch-failed", {
            threadId: thread.id,
            instanceId: selection.instanceId,
            error: result.failure,
          });
          disabled.add(selection.instanceId);
          // Transient local startup or provider configuration failures should
          // not strand an otherwise idle chain behind a cached infinite wake.
          nextHandoffReset = Math.min(nextHandoffReset, nowMs + 60_000);
        }
        return false;
      });
      const tryAuthorizedReset = redeemAuthorizedReset(
        thread,
        providers,
        preferences.autoResumeLimitedThreads ? preferences.automaticCodexResetUntil : null,
        nowMs,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.automatic-reset.failed", {
            threadId: thread.id,
            cause,
          }).pipe(Effect.as(false)),
        ),
      );
      if (preferences.automaticCodexResetWhen === "always_first") {
        if (yield* tryAuthorizedReset) {
          acted = true;
          continue;
        }
        if (yield* tryFallback) {
          acted = true;
          continue;
        }
      } else {
        if (yield* tryFallback) {
          acted = true;
          continue;
        }
        if (yield* tryAuthorizedReset) {
          acted = true;
          continue;
        }
      }
      const command = limitRecoveryCommand(
        thread,
        preferences.autoResumeLimitedThreads,
        nowMs,
        preferences.snoozeLimitedThreads,
      );
      if (command === null) continue;
      acted = true;
      yield* Effect.gen(function* () {
        if (command.type === "thread.metadata.update" && command.limitRecovery != null) {
          yield* orchestrator.autoArmLimitRecovery({
            commandId: command.commandId,
            threadId: command.threadId,
            limitRecovery: command.limitRecovery,
          });
        } else {
          yield* threads.dispatch(command);
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.limit-recovery.dispatch-failed", {
            threadId: thread.id,
            cause,
          }),
        ),
      );
    }
    attemptedFallbacks = currentAttempts;
    // A sweep that acted, or failed to, re-checks on the next tick.
    if (acted) return;
    const wakeAt = yield* projections.getLimitRecoveryWakeAt(now);
    yield* due.record(readVersion, Math.min(wakeAt ?? Infinity, nextHandoffReset), nowMs);
  });
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* makeSweep;
    const scheduler = yield* Scheduler.Scheduler;
    yield* scheduler.register("usage-limit-recovery", sweep());
  }),
);
