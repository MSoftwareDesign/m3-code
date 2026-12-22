import {
  EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import {
  antigravityWindowAppliesToModel,
  collectLimitAccounts,
  collectLimitPools,
  collectProviderUsageLimits,
  displayLimitWindows,
  hubRoutes,
  instanceHubs,
  sortUsageWindows,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";

export type ThreadDetailsLimits =
  | { readonly kind: "instance"; readonly limits: ServerProviderUsageLimits }
  | { readonly kind: "pool"; readonly windows: readonly LimitPoolWindow[] };

// collectLimitAccounts keys its input by environment; the card reads one, so any id serves.
const CARD_ENVIRONMENT = EnvironmentId.make("thread-details");

export function resolveThreadDetailsLimits(
  providerInstanceId: ProviderInstanceId | null,
  model: string | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): ThreadDetailsLimits | null {
  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  if (!provider) return null;
  const report = collectProviderUsageLimits(provider.instanceId, providers, sources, now, model);
  // Only this instance's data: the report keeps one instance per login, and any other entry may be
  // a different login or workspace, so fall back to the instance's own snapshot.
  const fallbackOwn = provider.usageLimits;
  const fallbackWindows = fallbackOwn
    ? sortUsageWindows(provider.driver, fallbackOwn.windows)
    : undefined;
  const instanceLimits =
    report?.accounts.find((entry) => entry.instanceId === provider.instanceId)?.limits ??
    (fallbackOwn && fallbackWindows !== fallbackOwn.windows
      ? { ...fallbackOwn, windows: fallbackWindows! }
      : fallbackOwn);
  if (!instanceLimits) return null;
  const own =
    provider.driver === "antigravity" && model !== null
      ? {
          ...instanceLimits,
          windows: instanceLimits.windows.filter((window) =>
            antigravityWindowAppliesToModel(provider, window, model),
          ),
        }
      : instanceLimits;
  const hubs = instanceHubs(provider, sources);
  if (limitsNotice(own) === null || hubs.length === 0) return { kind: "instance", limits: own };
  // An instance sent to a hub reads no limits of its own; its hub pools the accounts it spends.
  return hubPool(provider.driver, model, providers, hubs, now) ?? { kind: "instance", limits: own };
}

export function resolveThreadHttpQuotas(
  providerInstanceId: ProviderInstanceId | null,
  sources: UsageLimitSourceSnapshots,
) {
  if (providerInstanceId === null) return [];
  return sources.flatMap((source) =>
    source.kind === "http"
      ? (source.quotaAccounts ?? []).flatMap((account) =>
          account.providerInstanceId === providerInstanceId
            ? account.windows.map((window) => ({
                key: JSON.stringify([source.id, account.id, window.id]),
                accountLabel: account.label,
                window,
              }))
            : [],
        )
      : [],
  );
}

export function nextPoolReset(window: LimitPoolWindow, now: number) {
  const pooled = window.members.length > 1;
  return (
    window.resets.find((reset) => reset.at > now && (!pooled || reset.restoresPercent > 0)) ?? null
  );
}

function hubPool(
  driver: ServerProvider["driver"],
  model: string | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): ThreadDetailsLimits | null {
  const routes = hubRoutes(sources, driver, model);
  const routed = sources.map((source) => ({
    ...source,
    accounts: source.accounts.filter(routes),
  }));
  const readable = routed
    .flatMap((source) => source.accounts)
    .filter((account) => limitsNotice(account.usageLimits) === null);
  if (readable.length === 0) return null;
  // A signed-in login joins the pool only as a fresher reading of an account the hub routes to.
  const signedIn = providers.filter((provider) =>
    readable.some(
      (account) =>
        account.driver === provider.driver &&
        account.workspaceId === provider.auth.workspaceId &&
        account.email !== undefined &&
        account.email.toLowerCase() === provider.auth.email?.toLowerCase(),
    ),
  );
  const presentations = new Map([
    [
      CARD_ENVIRONMENT,
      {
        entry: { target: { label: "" } },
        serverConfig: { providers: signedIn, usageLimitSources: routed },
      },
    ],
  ]);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  return pools.length > 0 ? { kind: "pool", windows: pools.flatMap(displayLimitWindows) } : null;
}

export function compactGlassWindowLabel(window: {
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  readonly windowDurationMins?: number | undefined;
}): string {
  const mins = window.windowDurationMins;
  if (typeof mins === "number" && Number.isFinite(mins) && mins > 0) {
    if (mins >= 24 * 60 && mins % (24 * 60) === 0) {
      const days = mins / (24 * 60);
      return `${days} ${days === 1 ? "day" : "days"}`;
    }
    if (mins >= 60 && mins % 60 === 0) {
      const hours = mins / 60;
      return `${hours} ${hours === 1 ? "hour" : "hours"}`;
    }
    if (mins >= 60) {
      const hours = Math.round((mins / 60) * 10) / 10;
      return `${hours} hours`;
    }
    return `${mins} ${mins === 1 ? "min" : "mins"}`;
  }
  const separator = window.label.indexOf(" · ");
  const suffix = separator >= 0 ? window.label.slice(separator + 3).trim() : window.label.trim();
  if (/^5-?hour$/i.test(suffix) || (window.kind === "session" && /^session$/i.test(suffix))) {
    return "5 hours";
  }
  if (/^weekly$/i.test(suffix) || window.kind === "weekly") {
    return "7 days";
  }
  if (/^monthly$/i.test(suffix)) {
    return "30 days";
  }
  return suffix;
}

export function poolSources(window: LimitPoolWindow) {
  const hubs = window.members.flatMap(({ account }) =>
    account.environments.length === 0 && account.sourceLabel ? [account.sourceLabel] : [],
  );
  const signedIn = window.members.some(({ account }) => account.environments.length > 0);
  return { hubs: [...new Set(hubs)], signedIn };
}

export const USAGE_LIMITS_REFRESH_INTERVAL_MS = 60_000;
export const USAGE_LIMITS_RESET_RETRY_COOLDOWN_MS = 15_000;
export const USAGE_LIMITS_RESET_GRACE_MS = 2_000;
export const USAGE_LIMITS_MAX_EXPIRED_RETRIES = 4;

/** Computes when the visible usage bars should next request a fresh limits probe. */
export function resolveUsageLimitsRefreshDelayMs(input: {
  readonly resetTimesMs: readonly number[];
  readonly checkedAtMs: number | null;
  readonly lastAttemptMs: number | null;
  readonly expiredRetryCount: number;
  readonly nowMs: number;
  readonly intervalMs?: number;
  readonly resetCooldownMs?: number;
  readonly resetGraceMs?: number;
  readonly maxExpiredRetries?: number;
}): number {
  const intervalMs = input.intervalMs ?? USAGE_LIMITS_REFRESH_INTERVAL_MS;
  const resetCooldownMs = input.resetCooldownMs ?? USAGE_LIMITS_RESET_RETRY_COOLDOWN_MS;
  const resetGraceMs = input.resetGraceMs ?? USAGE_LIMITS_RESET_GRACE_MS;
  const maxExpiredRetries = input.maxExpiredRetries ?? USAGE_LIMITS_MAX_EXPIRED_RETRIES;

  const hasExpiredUncheckedReset = input.resetTimesMs.some(
    (resetMs) =>
      Number.isFinite(resetMs) &&
      resetMs <= input.nowMs &&
      (input.checkedAtMs === null || input.checkedAtMs <= resetMs + resetGraceMs),
  );
  if (hasExpiredUncheckedReset && input.expiredRetryCount < maxExpiredRetries) {
    if (input.lastAttemptMs === null) return 0;
    return Math.max(0, input.lastAttemptMs + resetCooldownMs - input.nowMs);
  }

  const baselineMs = Math.max(input.checkedAtMs ?? 0, input.lastAttemptMs ?? 0);
  let nextDueMs = baselineMs === 0 ? input.nowMs : baselineMs + intervalMs;
  for (const resetMs of input.resetTimesMs) {
    if (Number.isFinite(resetMs) && resetMs > input.nowMs) {
      nextDueMs = Math.min(nextDueMs, resetMs + resetGraceMs);
    }
  }
  return Math.max(0, nextDueMs - input.nowMs);
}
