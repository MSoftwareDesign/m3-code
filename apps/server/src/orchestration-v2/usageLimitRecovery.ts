import {
  CommandId,
  MessageId,
  type ModelSelection,
  type OrchestrationV2AppThread,
  type OrchestrationV2Command,
  type OrchestrationV2Run,
  type OrchestrationV2UsageLimitFallback,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import type * as ProjectionStore from "./ProjectionStore.ts";

export const MAX_OVERDUE_ARM_MS = 24 * 60 * 60 * 1000;
export const FALLBACK_MESSAGE_PREFIX = "limit-fallback:";

export function isLocalFallbackModel(instanceId: string, model: string) {
  return model.startsWith("lmstudio/") || instanceId === "acp_open_interpreter_lm_studio";
}

export interface UsageLimitFallbackPreferences {
  readonly mode?: "dynamic" | "chain" | "wait";
  readonly chain?: ReadonlyArray<ModelSelection>;
  readonly providerOrder?: ReadonlyArray<ProviderInstanceId>;
  readonly disabledProviders?: ReadonlyArray<ProviderInstanceId>;
  readonly preferSameProviderAccount?: boolean;
  readonly allowLocalFallback?: boolean;
  readonly localMaxComplexity?: "quick" | "standard" | "any";
}

export function effectiveUsageLimitFallback(
  thread: OrchestrationV2AppThread,
  run: OrchestrationV2Run | undefined,
  autoResume: boolean,
  fallbackMode: "dynamic" | "chain" | "wait" = "dynamic",
): OrchestrationV2UsageLimitFallback | undefined {
  if (
    !run ||
    run.providerInstanceId !== thread.providerInstanceId ||
    (thread.limitRecovery?.runId === run.id && thread.limitRecovery.autoResume === false)
  )
    return undefined;
  const configured = thread.usageLimitFallback;
  if (configured?.from === run.providerInstanceId) return configured;
  if (
    configured === null ||
    !autoResume ||
    fallbackMode === "wait" ||
    thread.lineage?.relationshipToParent === "subagent"
  )
    return undefined;
  return { from: run.providerInstanceId, target: "automatic" };
}

function fallbackTier(source: ModelSelection | undefined) {
  const effort = source?.options?.find(
    ({ id }) =>
      id === "reasoningEffort" ||
      id === "thinkingLevel" ||
      id === "thought_level" ||
      id === "effort",
  )?.value;
  switch (typeof effort === "string" ? effort.toLowerCase() : undefined) {
    case "none":
    case "minimal":
    case "instant":
    case "light":
    case "low":
      return "quick";
    case "high":
    case "xhigh":
    case "extra-high":
    case "max":
    case "ultra":
    case "pro":
      return "complex";
    default:
      return "standard";
  }
}

export function fallbackTargetForTurn(
  fallback: OrchestrationV2UsageLimitFallback,
  source: ModelSelection | undefined,
): ModelSelection | undefined {
  const target = fallback.target;
  if (target === "automatic") return undefined;
  return "instanceId" in target ? target : target[fallbackTier(source)];
}

function availableProvider(provider: ServerProvider) {
  return (
    provider.enabled &&
    provider.installed &&
    provider.status !== "error" &&
    provider.status !== "disabled" &&
    provider.availability !== "unavailable" &&
    provider.auth.status !== "unauthenticated"
  );
}

const tierRank = { quick: 0, standard: 1, complex: 2 };

function localAllowedForComplexity(
  tier: number,
  maxComplexity: "quick" | "standard" | "any",
): boolean {
  if (maxComplexity === "any") return true;
  if (maxComplexity === "quick") return tier <= tierRank.quick;
  return tier <= tierRank.standard;
}

function pickBestModelForTier(
  provider: ServerProvider,
  tier: number,
  nowMs: number,
): ModelSelection | undefined {
  let best: { selection: ModelSelection; score: number } | undefined;
  for (const model of provider.models) {
    const name = `${model.slug} ${model.name}`.toLowerCase();
    const local = isLocalFallbackModel(provider.instanceId, model.slug);
    const subProvider = provider.subProviders?.find(({ name }) => name === model.subProvider);
    if (
      model.isLegacy ||
      local ||
      subProvider?.unavailableReason ||
      /embed|rerank|transcrib/.test(name) ||
      exhaustedUsageWindow(provider, nowMs, model.slug)
    )
      continue;
    const rank = /\b(?:flash|haiku|mini|lite|luna|helium|hydrogen)\b/.test(name)
      ? tierRank.quick
      : /\b(?:opus|astra|carbon|neon|pro)\b/.test(name)
        ? tierRank.complex
        : tierRank.standard;
    const score = Math.abs(rank - tier) * 4 + (rank > tier ? 2 : 0) + (model.isDefault ? 0 : 1);
    if (best === undefined || score < best.score) {
      best = { selection: { instanceId: provider.instanceId, model: model.slug }, score };
    }
  }
  return best?.selection;
}

function providerOrderIndex(
  instanceId: ProviderInstanceId,
  providerOrder: ReadonlyArray<ProviderInstanceId>,
): number {
  const index = providerOrder.indexOf(instanceId);
  return index === -1 ? providerOrder.length : index;
}

function sameProviderAccountFallbackTarget(
  fallback: OrchestrationV2UsageLimitFallback,
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  providers: readonly ServerProvider[],
  nowMs: number,
  providerOrder: ReadonlyArray<ProviderInstanceId> = [],
  disabledProviders: ReadonlySet<ProviderInstanceId> = new Set(),
): ModelSelection | undefined {
  const source = providers.find((provider) => provider.instanceId === fallback.from);
  if (!source) return undefined;
  const tier = tierRank[fallbackTier(thread.blockedModelSelection)];
  const candidates = providers
    .filter(
      (provider) =>
        provider.driver === source.driver &&
        provider.instanceId !== source.instanceId &&
        !disabledProviders.has(provider.instanceId) &&
        !sameProviderAccount(source, provider) &&
        availableProvider(provider) &&
        !reachedLimitInHandoff(thread, provider, nowMs) &&
        (thread.fallbackRuntimeMode === undefined ||
          !provider.supportedRuntimeModes ||
          provider.supportedRuntimeModes.includes(thread.fallbackRuntimeMode)),
    )
    .toSorted(
      (a, b) =>
        providerOrderIndex(a.instanceId, providerOrder) -
        providerOrderIndex(b.instanceId, providerOrder),
    );
  for (const provider of candidates) {
    const chosen = pickBestModelForTier(provider, tier, nowMs);
    if (chosen) return chosen;
  }
  return undefined;
}

function chainFallbackTarget(
  fallback: OrchestrationV2UsageLimitFallback,
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  providers: readonly ServerProvider[],
  nowMs: number,
  chain: ReadonlyArray<ModelSelection>,
  preferSameProviderAccount: boolean,
  allowLocalFallback: boolean,
  localMaxComplexity: "quick" | "standard" | "any",
  providerOrder: ReadonlyArray<ProviderInstanceId>,
  disabledProviders: ReadonlySet<ProviderInstanceId>,
): ModelSelection | undefined {
  if (preferSameProviderAccount) {
    const sibling = sameProviderAccountFallbackTarget(
      fallback,
      thread,
      providers,
      nowMs,
      providerOrder,
      disabledProviders,
    );
    if (sibling) return sibling;
  }
  const tier = tierRank[fallbackTier(thread.blockedModelSelection)];
  const source = providers.find((provider) => provider.instanceId === fallback.from);
  for (const entry of chain) {
    if (entry.instanceId === fallback.from) continue;
    if (disabledProviders.has(entry.instanceId)) continue;
    const local = isLocalFallbackModel(entry.instanceId, entry.model);
    if (local && (!allowLocalFallback || !localAllowedForComplexity(tier, localMaxComplexity)))
      continue;
    const provider = providers.find((candidate) => candidate.instanceId === entry.instanceId);
    if (
      !provider ||
      (source && sameProviderAccount(source, provider)) ||
      !availableProvider(provider) ||
      reachedLimitInHandoff(thread, provider, nowMs) ||
      (thread.fallbackRuntimeMode !== undefined &&
        provider.supportedRuntimeModes &&
        !provider.supportedRuntimeModes.includes(thread.fallbackRuntimeMode))
    )
      continue;
    const model = provider.models.find(({ slug }) => slug === entry.model);
    const subProvider = provider.subProviders?.find(({ name }) => name === model?.subProvider);
    if (
      !model ||
      subProvider?.unavailableReason ||
      exhaustedUsageWindow(provider, nowMs, model.slug)
    )
      continue;
    return { instanceId: provider.instanceId, model: model.slug };
  }
  return undefined;
}

function sameProviderAccount(source: ServerProvider, candidate: ServerProvider): boolean {
  if (source.instanceId === candidate.instanceId) return true;
  if (source.driver !== candidate.driver) return false;
  const sourceEmail = source.auth.email?.trim().toLowerCase();
  const candidateEmail = candidate.auth.email?.trim().toLowerCase();
  if (sourceEmail && candidateEmail) return sourceEmail === candidateEmail;
  const sourceFp = source.usageLimits?.credentialFingerprint;
  const candidateFp = candidate.usageLimits?.credentialFingerprint;
  if (sourceFp && candidateFp) return sourceFp === candidateFp;
  return false;
}

function automaticFallbackTarget(
  fallback: OrchestrationV2UsageLimitFallback,
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  providers: readonly ServerProvider[],
  nowMs: number,
  preferSameProviderAccount = true,
  allowLocalFallback = true,
  localMaxComplexity: "quick" | "standard" | "any" = "standard",
  providerOrder: ReadonlyArray<ProviderInstanceId> = [],
  disabledProviders: ReadonlySet<ProviderInstanceId> = new Set(),
): ModelSelection | undefined {
  const source = providers.find((provider) => provider.instanceId === fallback.from);
  if (!source) return undefined;
  const tier = tierRank[fallbackTier(thread.blockedModelSelection)];
  const hasExplicitOrder = providerOrder.length > 0;
  let best: { selection: ModelSelection; score: number } | undefined;
  for (const provider of providers) {
    if (
      provider.instanceId === source.instanceId ||
      disabledProviders.has(provider.instanceId) ||
      !availableProvider(provider) ||
      reachedLimitInHandoff(thread, provider, nowMs) ||
      (thread.fallbackRuntimeMode !== undefined &&
        provider.supportedRuntimeModes &&
        !provider.supportedRuntimeModes.includes(thread.fallbackRuntimeMode))
    )
      continue;
    const isSameDriverDifferentAccount =
      preferSameProviderAccount &&
      provider.driver === source.driver &&
      !sameProviderAccount(source, provider);
    const orderRank = hasExplicitOrder ? providerOrderIndex(provider.instanceId, providerOrder) : 0;
    for (const model of provider.models) {
      const name = `${model.slug} ${model.name}`.toLowerCase();
      const local = isLocalFallbackModel(provider.instanceId, model.slug);
      const subProvider = provider.subProviders?.find(({ name }) => name === model.subProvider);
      if (
        model.isLegacy ||
        (provider.driver === source.driver && !local && !isSameDriverDifferentAccount) ||
        (provider.instanceId === "opencode_lm_studio" && !local) ||
        (local && (!allowLocalFallback || !localAllowedForComplexity(tier, localMaxComplexity))) ||
        subProvider?.unavailableReason ||
        /embed|rerank|transcrib/.test(name) ||
        exhaustedUsageWindow(provider, nowMs, model.slug)
      )
        continue;
      const rank = /\b(?:flash|haiku|mini|lite|luna|helium|hydrogen)\b/.test(name)
        ? tierRank.quick
        : /\b(?:opus|astra|carbon|neon|pro)\b/.test(name)
          ? tierRank.complex
          : tierRank.standard;
      const orderPenalty = hasExplicitOrder ? orderRank * 100 : local ? 20 : 0;
      const sameAccountBonus = isSameDriverDifferentAccount ? -10_000 : 0;
      const score =
        sameAccountBonus +
        orderPenalty +
        Math.abs(rank - tier) * 4 +
        (rank > tier ? 2 : 0) +
        (model.isDefault ? 0 : 1) +
        (local && model.slug === "default" ? 2 : 0);
      if (best === undefined || score < best.score) {
        best = { selection: { instanceId: provider.instanceId, model: model.slug }, score };
      }
    }
  }
  return best?.selection;
}

function reachedLimitInHandoff(
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  provider: ServerProvider,
  nowMs: number,
) {
  return thread.priorHandoffLimits?.some(
    ({ instanceId, resetAt }) =>
      instanceId === provider.instanceId && (resetAt === null || Date.parse(resetAt) > nowMs),
  );
}

export function limitFallbackCommand(
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  providers: readonly ServerProvider[],
  nowMs: number,
  preferences?: UsageLimitFallbackPreferences,
): OrchestrationV2Command | null {
  const fallback = thread.usageLimitFallback;
  if (
    !fallback ||
    thread.status !== "failed" ||
    thread.lastErrorClass !== "usage_limit" ||
    !thread.latestRunId ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    thread.pendingRuntimeRequest !== null ||
    nowMs - DateTime.toEpochMillis(thread.latestRunCompletedAt ?? thread.updatedAt) >
      MAX_OVERDUE_ARM_MS ||
    (thread.snoozedUntil != null && DateTime.toEpochMillis(thread.snoozedUntil) > nowMs)
  )
    return null;
  const preferSameProviderAccount = preferences?.preferSameProviderAccount ?? true;
  const allowLocalFallback = preferences?.allowLocalFallback ?? true;
  const localMaxComplexity = preferences?.localMaxComplexity ?? "standard";
  const providerOrder = preferences?.providerOrder ?? [];
  const disabledProviders = new Set(preferences?.disabledProviders ?? []);
  const mode = preferences?.mode ?? "dynamic";
  const target =
    fallback.target === "automatic"
      ? mode === "wait"
        ? undefined
        : mode === "chain"
          ? chainFallbackTarget(
              fallback,
              thread,
              providers,
              nowMs,
              preferences?.chain ?? [],
              preferSameProviderAccount,
              allowLocalFallback,
              localMaxComplexity,
              providerOrder,
              disabledProviders,
            )
          : automaticFallbackTarget(
              fallback,
              thread,
              providers,
              nowMs,
              preferSameProviderAccount,
              allowLocalFallback,
              localMaxComplexity,
              providerOrder,
              disabledProviders,
            )
      : fallbackTargetForTurn(fallback, thread.blockedModelSelection);
  if (!target || fallback.from === target.instanceId) return null;
  const provider = providers.find((entry) => entry.instanceId === target.instanceId);
  if (
    !provider ||
    !availableProvider(provider) ||
    reachedLimitInHandoff(thread, provider, nowMs) ||
    !provider.models.some(({ slug }) => slug === target.model) ||
    exhaustedUsageWindow(provider, nowMs, target.model)
  )
    return null;
  const id = `${FALLBACK_MESSAGE_PREFIX}${thread.id}:${thread.latestRunId}`;
  const sourceProvider = providers.find(({ instanceId }) => instanceId === fallback.from);
  const sourceLabel =
    sourceProvider?.models.find(
      ({ slug }) => slug === (thread.currentModelSelection ?? thread.blockedModelSelection)?.model,
    )?.name ??
    (thread.currentModelSelection ?? thread.blockedModelSelection)?.model ??
    fallback.from;
  const targetLabel =
    provider.models.find(({ slug }) => slug === target.model)?.name ?? target.model;
  const sourceTitle = sourceProvider?.displayName
    ? `${sourceProvider.displayName} · ${sourceLabel}`
    : sourceLabel;
  const targetTitle = provider.displayName
    ? `${provider.displayName} · ${targetLabel}`
    : targetLabel;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(id),
    messageId: MessageId.make(id),
    threadId: thread.id,
    manualContinuationOfRunId: thread.latestRunId,
    usageLimitFallback: true,
    modelSelection: target,
    text: `M3 switched from ${sourceTitle} to ${targetTitle} after a usage limit.`,
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}

export function limitRecoveryCommand(
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  autoResume: boolean,
  nowMs: number,
  snooze = false,
): OrchestrationV2Command | null {
  if (
    thread.status !== "failed" ||
    thread.lastErrorClass !== "usage_limit" ||
    !thread.latestRunId ||
    !thread.usageLimitResetAt ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    thread.pendingRuntimeRequest !== null
  )
    return null;
  const resetMs = Date.parse(thread.usageLimitResetAt);
  // An already-expired window reported with a fresh failure cannot start a retry loop.
  if (
    !Number.isFinite(resetMs) ||
    resetMs <= DateTime.toEpochMillis(thread.latestRunCompletedAt ?? thread.updatedAt)
  )
    return null;
  const identity = `${thread.id}:${thread.latestRunId}:${resetMs}`;
  const recovery = thread.limitRecovery;
  if (recovery?.runId !== thread.latestRunId || recovery.resetAt !== thread.usageLimitResetAt) {
    if (nowMs - resetMs > MAX_OVERDUE_ARM_MS) return null;
    if (!autoResume && (!snooze || resetMs <= nowMs)) return null;
    return {
      type: "thread.metadata.update",
      commandId: CommandId.make(`limit-arm:${identity}`),
      threadId: thread.id,
      limitRecovery: {
        runId: thread.latestRunId,
        resetAt: thread.usageLimitResetAt,
        autoResume,
        snooze: snooze && resetMs > nowMs,
      },
    };
  }
  if (
    !recovery.autoResume ||
    resetMs > nowMs ||
    (thread.snoozedUntil != null && DateTime.toEpochMillis(thread.snoozedUntil) > nowMs)
  )
    return null;
  const deliveryIdentity = `${identity}:${recovery.requestId ?? "legacy"}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(`limit-resume:${deliveryIdentity}`),
    messageId: MessageId.make(`limit-resume:${deliveryIdentity}`),
    threadId: thread.id,
    usageLimitContinuationOfRunId: thread.latestRunId,
    ...(recovery.requestId === undefined
      ? {}
      : { usageLimitRecoveryRequestId: recovery.requestId }),
    text: "Continue where you left off.",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}
