import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import {
  type LimitPace,
  type LimitPoolWindow,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { formatDuration, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import { useId, useEffect, useState, type ReactNode } from "react";

import { useAtomCommand } from "../../state/use-atom-command";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useEnvironmentScope } from "../../state/session";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { UsageAccessDialog } from "../usage/UsageAccessDialog";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { LocalRuntimePill, LocalRuntimeRow } from "./LocalRuntimeRow";
import {
  selectServerComposerTokenSpeed,
  useLocalTokenSpeedStore,
} from "../../localTokenSpeedStore";
import { isLocalProviderOrModel } from "./localModelRuntime.logic";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  compactGlassWindowLabel,
  nextPoolReset,
  poolSources,
  resolveThreadDetailsLimits,
  resolveThreadHttpQuotas,
  resolveUsageLimitsRefreshDelayMs,
} from "./ThreadDetailsUsage.logic";

interface UsageRefreshTracker {
  lastAttemptMs: number | null;
  expiredResetKey: string;
  expiredRetryCount: number;
}

const usageRefreshTrackers = new Map<string, UsageRefreshTracker>();

function getUsageRefreshTracker(key: string): UsageRefreshTracker {
  let tracker = usageRefreshTrackers.get(key);
  if (!tracker) {
    tracker = { lastAttemptMs: null, expiredResetKey: "", expiredRetryCount: 0 };
    usageRefreshTrackers.set(key, tracker);
  }
  return tracker;
}

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

export interface ThreadDetailsUsageInput {
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
  readonly contextWindow: ContextWindowSnapshot | null;
}

export type UsageTone = "error" | "warning" | null;

function limitTone(left: number, showCritical: boolean): UsageTone {
  if (showCritical && left <= 10) return "error";
  if (left <= 20) return "warning";
  return null;
}

/** The selected provider's limit windows. */
export function ThreadDetailsUsage({
  environmentId,
  providerInstanceId,
  model,
  providers,
  sources,
  glass = false,
  localLoading = false,
  onOpenUsage,
}: Omit<ThreadDetailsUsageInput, "contextWindow"> & {
  readonly environmentId: EnvironmentId;
  readonly glass?: boolean;
  readonly localLoading?: boolean;
  readonly onOpenUsage?: (() => void) | undefined;
}) {
  const gt = useGT();
  const headingId = useId();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const quotas = resolveThreadHttpQuotas(providerInstanceId, sources);
  const activeProvider =
    providerInstanceId === null
      ? undefined
      : providers.find((entry) => entry.instanceId === providerInstanceId);
  const hasSiblingInstance =
    activeProvider !== undefined &&
    providers.filter((entry) => entry.driver === activeProvider.driver && entry.enabled).length > 1;
  const activeAccountLabel =
    hasSiblingInstance && activeProvider !== undefined
      ? [
          activeProvider.displayName?.trim() || activeProvider.instanceId,
          activeProvider.auth.email?.trim() || null,
        ]
          .filter((part): part is string => part !== null)
          .join(" · ")
      : undefined;
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });

  const refreshEnabled =
    providerInstanceId !== null &&
    (resolved !== null || quotas.length > 0) &&
    !(
      resolved?.kind === "instance" &&
      (resolved.limits.needsUsageAccess || resolved.limits.unavailable?.reason === "unsupported")
    );
  const checkedAtMs =
    resolved?.kind === "instance" && Number.isFinite(Date.parse(resolved.limits.checkedAt))
      ? Date.parse(resolved.limits.checkedAt)
      : null;
  const resetTimesMs: number[] = [];
  if (resolved?.kind === "pool") {
    for (const window of resolved.windows) {
      for (const reset of window.resets) {
        if (Number.isFinite(reset.at)) resetTimesMs.push(reset.at);
      }
    }
  } else if (resolved?.kind === "instance") {
    for (const window of resolved.limits.windows) {
      const parsed = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
      if (Number.isFinite(parsed)) resetTimesMs.push(parsed);
    }
  }
  for (const quota of quotas) {
    const parsed = quota.window.resetsAt ? Date.parse(quota.window.resetsAt) : Number.NaN;
    if (Number.isFinite(parsed)) resetTimesMs.push(parsed);
  }
  const resetTimesKey = resetTimesMs.join(",");
  const targetInstanceId =
    resolved?.kind === "pool" ? undefined : (providerInstanceId ?? undefined);

  useEffect(() => {
    if (!refreshEnabled || providerInstanceId === null) return;
    const trackerKey = `${environmentId}:${targetInstanceId ?? "*"}`;
    const parsedResetTimes = resetTimesKey
      ? resetTimesKey.split(",").map((entry) => Number(entry))
      : [];
    let timerId: number | null = null;
    let cancelled = false;

    const clearTimer = () => {
      if (timerId !== null) {
        globalThis.window.clearTimeout(timerId);
        timerId = null;
      }
    };

    const scheduleNext = () => {
      clearTimer();
      if (cancelled || document.visibilityState !== "visible") return;
      const tracker = getUsageRefreshTracker(trackerKey);
      const nowMs = Date.now();
      const expiredResets = parsedResetTimes.filter(
        (resetMs) => resetMs <= nowMs && (checkedAtMs === null || checkedAtMs <= resetMs + 2_000),
      );
      const expiredKey = expiredResets.join(",");
      if (expiredKey !== tracker.expiredResetKey) {
        tracker.expiredResetKey = expiredKey;
        tracker.expiredRetryCount = 0;
      }
      const delayMs = resolveUsageLimitsRefreshDelayMs({
        resetTimesMs: parsedResetTimes,
        checkedAtMs,
        lastAttemptMs: tracker.lastAttemptMs,
        expiredRetryCount: tracker.expiredRetryCount,
        nowMs,
      });
      timerId = globalThis.window.setTimeout(() => {
        timerId = null;
        if (cancelled || document.visibilityState !== "visible") return;
        const presentation = appAtomRegistry
          .get(environmentPresentations.presentationsAtom)
          .get(environmentId);
        if (presentation?.connection.phase === "connected" && presentation.serverConfig !== null) {
          tracker.lastAttemptMs = Date.now();
          if (tracker.expiredResetKey.length > 0) {
            tracker.expiredRetryCount += 1;
          }
          void refreshProviders({
            environmentId,
            input: {
              ...(targetInstanceId === undefined ? {} : { instanceId: targetInstanceId }),
              limitsOnly: true,
              fresh: true,
            },
          }).finally(() => {
            if (!cancelled) scheduleNext();
          });
          return;
        }
        tracker.lastAttemptMs = Date.now();
        scheduleNext();
      }, delayMs);
    };

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        scheduleNext();
      } else {
        clearTimer();
      }
    };

    scheduleNext();
    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    globalThis.window.addEventListener("focus", onVisibilityOrFocus);
    return () => {
      cancelled = true;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      globalThis.window.removeEventListener("focus", onVisibilityOrFocus);
    };
  }, [
    checkedAtMs,
    environmentId,
    providerInstanceId,
    refreshEnabled,
    refreshProviders,
    resetTimesKey,
    targetInstanceId,
  ]);

  if (!resolved && quotas.length === 0) return null;

  const isUnsupportedLocal =
    isLocalProviderOrModel(providerInstanceId, model) &&
    resolved?.kind === "instance" &&
    resolved.limits.unavailable?.reason === "unsupported" &&
    quotas.length === 0;

  if (isUnsupportedLocal) {
    return (
      <ThreadDetailsSection
        headingId={headingId}
        title={gt`Local runtime`}
        showHeading={false}
        data-thread-details-compact-rows
      >
        <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-xs">
          <LocalRuntimeRow
            environmentId={environmentId}
            model={model}
            glass={glass}
            loading={localLoading}
          />
        </div>
      </ThreadDetailsSection>
    );
  }

  return (
    <ThreadDetailsSection
      headingId={headingId}
      title={gt`Usage limits`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-xs">
        {resolved?.kind === "pool" ? (
          resolved.windows.map((window) => (
            <PoolRow
              key={window.id}
              window={window}
              now={now}
              glass={glass}
              onOpenUsage={onOpenUsage}
            />
          ))
        ) : resolved?.limits.needsUsageAccess && providerInstanceId !== null ? (
          <UsageAccessRow
            environmentId={environmentId}
            instanceId={providerInstanceId}
            providers={providers}
          />
        ) : (
          resolved &&
          (quotas.length === 0 || limitsNotice(resolved.limits) === null) && (
            <InstanceRows
              limits={resolved.limits}
              now={now}
              accountLabel={activeAccountLabel}
              glass={glass}
              onOpenUsage={onOpenUsage}
            />
          )
        )}
        {quotas.map(({ key, accountLabel, window }) => (
          <LimitRow
            key={key}
            window={window}
            now={now}
            accountLabel={accountLabel}
            glass={glass}
            onOpenUsage={onOpenUsage}
          />
        ))}
      </div>
    </ThreadDetailsSection>
  );
}

function InstanceRows({
  limits,
  now,
  accountLabel,
  glass,
  onOpenUsage,
}: {
  readonly limits: ServerProviderUsageLimits;
  readonly accountLabel?: string | undefined;
  readonly glass: boolean;
  readonly onOpenUsage?: (() => void) | undefined;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const notice = limitsNotice(limits, m);
  if (notice) {
    return (
      <UsageRow
        label={gt({ context: "usage limits row label" })`Limits`}
        fill={null}
        tone={null}
        value={gt`Unavailable`}
        description={[notice]}
        tooltip={<span className="text-foreground">{notice}</span>}
        opensUsage
        glass={glass}
        onOpenUsage={onOpenUsage}
      />
    );
  }
  return limits.windows.map((window) => (
    <LimitRow
      key={window.id}
      window={window}
      now={now}
      accountLabel={accountLabel}
      glass={glass}
      onOpenUsage={onOpenUsage}
    />
  ));
}

/** Limits that need T3 to read the agent's sign-in, which the user has not allowed yet. */
function UsageAccessRow({
  environmentId,
  instanceId,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly providers: readonly ServerProvider[];
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const canAnswer = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  if (provider === undefined) return null;
  return (
    <>
      <div className="col-span-3 grid min-h-6 grid-cols-subgrid items-center px-2.5">
        <span className="text-muted-foreground">
          {gt({ context: "usage limits row label" })`Limits`}
        </span>
        <span className="col-span-2 text-end">
          {canAnswer ? (
            <Button size="micro" variant="outline" onClick={() => setOpen(true)}>
              {gt({ context: "allow reading an agent's usage limits" })`Set up`}
            </Button>
          ) : (
            <span className="text-muted-foreground">{gt`Unavailable`}</span>
          )}
        </span>
      </div>
      {open ? (
        <UsageAccessDialog
          prompts={[
            {
              environmentId,
              environmentLabel: "",
              instanceId,
              driver: provider.driver,
            },
          ]}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}

/** The thread's context window. The bar fills as context is used; the tick marks auto-compaction. */
export function ThreadDetailsContext({ usage }: { readonly usage: ContextWindowSnapshot }) {
  const maxTokens = usage.maxTokens != null && usage.maxTokens > 0 ? usage.maxTokens : null;
  const used =
    maxTokens !== null && usage.usedPercentage !== null
      ? Math.round(Math.max(0, Math.min(100, usage.usedPercentage)))
      : null;
  const threshold = usage.autoCompactThreshold ?? null;
  const { inputTokens = null, cachedInputTokens = null, outputTokens = null } = usage;
  const tick =
    maxTokens !== null && threshold !== null && threshold > 0 && threshold < maxTokens
      ? (threshold / maxTokens) * 100
      : null;
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const usedTokens = formatContextWindowTokens(usage.usedTokens, locale);
  return (
    <ThreadDetailsSection
      headingId="thread-details-context-heading"
      title={gt`Context window`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-xs">
        <UsageRow
          label={gt({ context: "context window row label" })`Context`}
          fill={used}
          tone={used === null ? null : used >= 90 ? "error" : used >= 80 ? "warning" : null}
          tick={tick}
          muted
          value={
            maxTokens !== null
              ? `${usedTokens} / ${formatContextWindowTokens(maxTokens, locale)}`
              : usedTokens
          }
          ariaValue={used !== null ? gt`${{ used }}% used` : gt`${{ usedTokens }} tokens used`}
          tooltip={
            <>
              <span className="text-foreground">
                {used !== null
                  ? gt`Context: ${{ used }}% used`
                  : gt`Context: ${{ usedTokens }} tokens used`}
              </span>
              {maxTokens !== null ? (
                <span className="text-muted-foreground">
                  {gt`${{ used: usage.usedTokens.toLocaleString(locale) }} of ${{ max: maxTokens.toLocaleString(locale) }} tokens`}
                </span>
              ) : null}
              {inputTokens !== null ? (
                <span className="text-muted-foreground">
                  {cachedInputTokens !== null && cachedInputTokens > 0
                    ? gt`Input: ${{ tokens: inputTokens.toLocaleString(locale) }}, ${{ cached: cachedInputTokens.toLocaleString(locale) }} cached`
                    : gt`Input: ${{ tokens: inputTokens.toLocaleString(locale) }}`}
                </span>
              ) : null}
              {outputTokens !== null ? (
                <span className="text-muted-foreground">
                  {gt`Output: ${{ tokens: outputTokens.toLocaleString(locale) }}`}
                </span>
              ) : null}
              {threshold !== null && threshold > 0 ? (
                <span className="text-muted-foreground">
                  {formatContextWindowCompactionMessage(threshold, m, locale)}
                </span>
              ) : null}
            </>
          }
        />
      </div>
    </ThreadDetailsSection>
  );
}

function LimitRow({
  window,
  now,
  accountLabel,
  glass,
  onOpenUsage,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
  readonly accountLabel?: string | undefined;
  readonly glass: boolean;
  readonly onOpenUsage?: (() => void) | undefined;
}) {
  const preferUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const showUsed = preferUsed;
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const left = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(left, showUsed);
  const pace = paceOf(window, now);
  const timeLeft = paceRemainingPercent(window, now);
  const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  const resetTime =
    window.resetsAt && resetsAt > now
      ? formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)
      : null;
  const countdown = Number.isFinite(resetsAt) ? formatDuration(resetsAt - now, m) : null;
  const details = [
    accountLabel || null,
    pace && timeLeft !== null
      ? `${m(PACE_LABEL[pace])} · ${gt`${{ timeLeft }}% of the window left`}`
      : null,
    resetTime ? gt`Resets in ${{ duration: countdown }} · ${{ time: resetTime }}` : null,
  ].filter((detail) => detail !== null);
  return (
    <UsageRow
      label={glass ? compactGlassWindowLabel(window) : window.label}
      fill={displayed}
      tone={limitTone(left, !glass)}
      tick={timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed)}
      value={`${displayed}%`}
      ariaValue={showUsed ? gt`${{ used: displayed }}% used` : gt`${{ left }}% left`}
      resetLabel={glass ? countdown : null}
      description={details}
      opensUsage
      glass={glass}
      onOpenUsage={onOpenUsage}
      tooltip={
        <>
          <span className="text-foreground">
            {showUsed
              ? gt`${{ label: window.label }}: ${{ used: displayed }}% used`
              : gt`${{ label: window.label }}: ${{ left }}% left`}
          </span>
          {details.map((detail) => (
            <span key={detail} className="text-muted-foreground">
              {detail}
            </span>
          ))}
        </>
      }
    />
  );
}

function PoolRow({
  window,
  now,
  glass,
  onOpenUsage,
}: {
  readonly window: LimitPoolWindow;
  readonly now: number;
  readonly glass: boolean;
  readonly onOpenUsage?: (() => void) | undefined;
}) {
  const preferUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const showUsed = preferUsed;
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const left = window.remainingPercent;
  const displayed = usageLimitDisplayPercent(left, showUsed);
  const accounts = window.members.length;
  const from = poolSources(window);
  const sourceLabels = [...from.hubs, ...(from.signedIn ? [gt`Signed-in accounts`] : [])];
  const next = nextPoolReset(window, now);
  const resetsAt = next?.member.window.resetsAt;
  const reset =
    next && resetsAt
      ? {
          duration: formatDuration(next.at - now, m),
          time: formatUpcomingTimestamp(resetsAt, timestampFormat, now, undefined, m),
        }
      : null;
  const details = [
    window.pace ? m(PACE_LABEL[window.pace]) : null,
    next && reset
      ? accounts > 1
        ? gt`+${{ percent: next.restoresPercent }}% in ${{ duration: reset.duration }} · ${{ time: reset.time }}`
        : gt`Resets in ${{ duration: reset.duration }} · ${{ time: reset.time }}`
      : null,
    sourceLabels.length > 0 ? gt`From ${{ sources: sourceLabels.join(", ") }}` : null,
  ].filter((detail) => detail !== null);
  return (
    <UsageRow
      label={
        glass
          ? compactGlassWindowLabel({
              kind: window.kind,
              label: window.label,
              windowDurationMins: window.members[0]?.window.windowDurationMins,
            })
          : window.label
      }
      fill={displayed}
      tone={limitTone(left, !glass)}
      tick={
        window.paceRemainingPercent === null
          ? null
          : usageLimitDisplayPercent(window.paceRemainingPercent, showUsed)
      }
      value={`${displayed}%`}
      ariaValue={showUsed ? gt`${{ used: displayed }}% used` : gt`${{ left }}% left`}
      resetLabel={glass ? reset?.duration : null}
      description={details}
      opensUsage
      glass={glass}
      onOpenUsage={onOpenUsage}
      tooltip={
        <>
          <span className="text-foreground">
            {showUsed
              ? accounts > 1
                ? gt`${{ label: window.label }}: ${{ used: displayed }}% used across ${{ accounts }} accounts`
                : gt`${{ label: window.label }}: ${{ used: displayed }}% used`
              : accounts > 1
                ? gt`${{ label: window.label }}: ${{ left }}% left across ${{ accounts }} accounts`
                : gt`${{ label: window.label }}: ${{ left }}% left`}
          </span>
          {details.map((detail) => (
            <span key={detail} className="text-muted-foreground">
              {detail}
            </span>
          ))}
        </>
      }
    />
  );
}

/** One label, hairline, and value row; the whole row opens the details tooltip. With `opensUsage` it links to the usage page. */
export function UsageRow({
  label,
  fill,
  tone,
  tick = null,
  value,
  ariaValue = value,
  resetLabel,
  glass = false,
  description = [],
  tooltip,
  muted = false,
  opensUsage = false,
  onOpenUsage,
}: {
  readonly label: string;
  /** Bar fill from 0 to 100. Null hides the bar. */
  readonly fill: number | null;
  readonly tone: UsageTone;
  /** A marker on the bar, from 0 to 100. */
  readonly tick?: number | null;
  readonly value: string;
  readonly ariaValue?: string;
  readonly resetLabel?: string | null | undefined;
  readonly glass?: boolean;
  /** Tooltip details a screen reader announces after the row's name. */
  readonly description?: readonly string[];
  readonly tooltip: ReactNode;
  readonly muted?: boolean;
  readonly opensUsage?: boolean;
  readonly onOpenUsage?: (() => void) | undefined;
}) {
  const gt = useGT();
  const descriptionId = useId();
  const rowProps = {
    "aria-label": gt`${{ label }}: ${{ value: ariaValue }}`,
    "aria-describedby": description.length > 0 ? descriptionId : undefined,
    className: cn(
      "col-span-3 grid min-h-6 grid-cols-subgrid items-center rounded-lg px-2.5 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]",
      opensUsage
        ? "group cursor-pointer active:bg-black/[0.06] dark:active:bg-white/[0.12]"
        : "cursor-default",
      glass && "rounded-full",
    ),
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          onOpenUsage ? (
            <button type="button" onClick={onOpenUsage} {...rowProps} />
          ) : opensUsage ? (
            <Link to="/usage" {...rowProps} />
          ) : (
            <div tabIndex={0} {...rowProps} />
          )
        }
      >
        <span className="max-w-28 truncate text-muted-foreground group-hover:text-foreground">
          {label}
        </span>
        {fill !== null ? (
          <span
            data-glass-usage-track={glass || undefined}
            className={cn(
              "relative rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20 forced-colors:outline",
              glass ? "h-2.5" : "h-[3px]",
            )}
          >
            {fill > 0 ? (
              <span
                data-glass-usage-fill={glass || undefined}
                className={cn(
                  "absolute inset-y-0 left-0 rounded-full",
                  "forced-colors:bg-[Highlight]",
                  tone === "error"
                    ? "bg-error"
                    : tone === "warning"
                      ? "bg-warning"
                      : muted
                        ? "bg-muted-foreground"
                        : "bg-foreground/80",
                )}
                style={{ width: `max(${fill}%, 6px)` }}
              />
            ) : null}
            {tick !== null ? (
              <span
                aria-hidden
                className={cn(
                  "absolute w-px -translate-x-1/2 bg-foreground/75",
                  glass ? "inset-y-0.5" : "-top-[3px] h-[9px]",
                )}
                style={{ left: `clamp(0.5px, ${tick}%, calc(100% - 0.5px))` }}
              />
            ) : null}
          </span>
        ) : null}
        <span
          className={cn(
            "flex min-w-0 flex-wrap items-baseline justify-end gap-x-2",
            fill === null && "col-span-2",
          )}
        >
          <span
            className={cn(
              "text-end font-medium whitespace-nowrap tabular-nums",
              tone === "error"
                ? "text-error-foreground"
                : tone === "warning"
                  ? "text-warning-foreground"
                  : fill === null
                    ? "text-muted-foreground"
                    : "text-foreground/80",
            )}
          >
            {value}
          </span>
          {glass && fill !== null ? (
            <span
              aria-hidden
              className="min-w-12 text-end whitespace-nowrap tabular-nums text-muted-foreground"
            >
              {resetLabel}
            </span>
          ) : null}
        </span>
        {description.length > 0 ? (
          <span id={descriptionId} hidden>
            {description.join(". ")}
          </span>
        ) : null}
      </TooltipTrigger>
      {/* Rows sit 8px inside the card; clear its edge instead of overlapping it. */}
      <TooltipPopup side="left" sideOffset={16}>
        <div className="flex flex-col gap-0.5">
          {tooltip}
          {opensUsage ? (
            <span className="text-muted-foreground">
              {onOpenUsage ? gt`Show reset credits` : gt`Open usage`}
            </span>
          ) : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

interface UsageRingItem {
  readonly id: string;
  readonly shortLabel: string;
  readonly fullLabel: string;
  readonly fill: number;
  readonly left: number;
  readonly tone: UsageTone;
  readonly resetDuration: string | null;
  readonly resetText: string | null;
}

const RING_RADIUS = 6;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/** Compact two-ring usage ellipses (5h + Weekly) or local runtime pill in the composer footer. */
export function ComposerUsageRings({
  environmentId,
  providerInstanceId,
  model,
  providers,
  sources,
  loading = false,
  onOpenUsage,
}: {
  readonly environmentId?: EnvironmentId | undefined;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
  readonly loading?: boolean | undefined;
  readonly onOpenUsage?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const serverTokenSpeed = useLocalTokenSpeedStore(selectServerComposerTokenSpeed);

  if (isLocalProviderOrModel(providerInstanceId, model) && environmentId) {
    return <LocalRuntimePill environmentId={environmentId} model={model} loading={loading} />;
  }

  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const quotas = resolveThreadHttpQuotas(providerInstanceId, sources);

  const items: UsageRingItem[] = [];

  if (resolved?.kind === "pool") {
    for (const window of resolved.windows) {
      if (items.length >= 2) break;
      const left = window.remainingPercent;
      const fill = usageLimitDisplayPercent(left, showUsed);
      const next = nextPoolReset(window, now);
      const resetsAt = next?.member.window.resetsAt;
      const resetDuration = next && resetsAt ? formatDuration(next.at - now, m) : null;
      const resetText =
        resetDuration && resetsAt
          ? gt`Resets in ${{ duration: resetDuration }} · ${{
              time: formatUpcomingTimestamp(resetsAt, timestampFormat, now, undefined, m),
            }}`
          : null;
      items.push({
        id: window.id,
        shortLabel: compactGlassWindowLabel({
          kind: window.kind,
          label: window.label,
          windowDurationMins: window.members[0]?.window.windowDurationMins,
        }),
        fullLabel: window.label,
        fill,
        left,
        tone: limitTone(left, false),
        resetDuration,
        resetText,
      });
    }
  } else if (
    resolved?.kind === "instance" &&
    !resolved.limits.needsUsageAccess &&
    limitsNotice(resolved.limits) === null
  ) {
    for (const window of resolved.limits.windows) {
      if (items.length >= 2) break;
      const left = remainingPercent(window);
      const fill = usageLimitDisplayPercent(left, showUsed);
      const resetAtMs = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
      const resetDuration =
        window.resetsAt && Number.isFinite(resetAtMs) ? formatDuration(resetAtMs - now, m) : null;
      const resetText =
        resetDuration && window.resetsAt
          ? gt`Resets in ${{ duration: resetDuration }} · ${{
              time: formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m),
            }}`
          : null;
      items.push({
        id: window.id,
        shortLabel: compactGlassWindowLabel({
          kind: window.kind,
          label: window.label,
          windowDurationMins: window.windowDurationMins,
        }),
        fullLabel: window.label,
        fill,
        left,
        tone: limitTone(left, false),
        resetDuration,
        resetText,
      });
    }
  }

  for (const quota of quotas) {
    if (items.length >= 2) break;
    const left = remainingPercent(quota.window);
    const fill = usageLimitDisplayPercent(left, showUsed);
    const resetAtMs = quota.window.resetsAt ? Date.parse(quota.window.resetsAt) : Number.NaN;
    const resetDuration =
      quota.window.resetsAt && Number.isFinite(resetAtMs)
        ? formatDuration(resetAtMs - now, m)
        : null;
    const resetText =
      resetDuration && quota.window.resetsAt
        ? gt`Resets in ${{ duration: resetDuration }} · ${{
            time: formatUpcomingTimestamp(
              quota.window.resetsAt,
              timestampFormat,
              now,
              undefined,
              m,
            ),
          }}`
        : null;
    items.push({
      id: quota.key,
      shortLabel: compactGlassWindowLabel({
        kind: quota.window.kind,
        label: quota.window.label,
      }),
      fullLabel: quota.window.label,
      fill,
      left,
      tone: limitTone(left, false),
      resetDuration,
      resetText,
    });
  }

  if (items.length === 0 && serverTokenSpeed === null) return null;

  return (
    <div
      data-composer-usage-rings="visible"
      className="hidden shrink-0 items-center gap-1.5 @min-[28rem]/composer-footer:flex"
    >
      {items.map((item, index) => {
        const clamped = Math.max(0, Math.min(100, item.fill));
        const dashOffset = RING_CIRCUMFERENCE * (1 - clamped / 100);
        const isWarning = item.tone === "warning";
        const triggerClassName = cn(
          "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          index > 0 && "hidden @min-[35rem]/composer-footer:inline-flex",
          isWarning
            ? "border-warning/35 bg-warning-surface text-warning-foreground hover:bg-warning/15"
            : "border-border/70 bg-secondary/60 text-foreground/85 hover:bg-secondary",
        );
        const ariaLabel = showUsed
          ? gt`${{ label: item.fullLabel }}: ${{ used: item.fill }}% used`
          : gt`${{ label: item.fullLabel }}: ${{ left: item.left }}% left`;
        const content = (
          <>
            <svg aria-hidden className="size-4 shrink-0 -rotate-90" viewBox="0 0 16 16">
              <circle
                cx="8"
                cy="8"
                r={RING_RADIUS}
                fill="none"
                strokeWidth="2.1"
                className={isWarning ? "stroke-warning/25" : "stroke-muted-foreground/25"}
              />
              {clamped > 0 ? (
                <circle
                  cx="8"
                  cy="8"
                  r={RING_RADIUS}
                  fill="none"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={dashOffset}
                  className={isWarning ? "stroke-warning" : "stroke-primary"}
                />
              ) : null}
            </svg>
            <span className="flex flex-col items-start justify-center gap-0.5 leading-none whitespace-nowrap tabular-nums">
              <span className="text-2xs leading-none font-semibold">{`${item.fill}%`}</span>
              {item.resetDuration ? (
                <span className="text-3xs leading-none whitespace-nowrap text-muted-foreground">
                  {item.resetDuration}
                </span>
              ) : null}
            </span>
          </>
        );

        return (
          <Tooltip key={item.id}>
            <TooltipTrigger
              render={
                onOpenUsage ? (
                  <button
                    type="button"
                    aria-label={ariaLabel}
                    className={triggerClassName}
                    onClick={onOpenUsage}
                  >
                    {content}
                  </button>
                ) : (
                  <Link to="/usage" aria-label={ariaLabel} className={triggerClassName}>
                    {content}
                  </Link>
                )
              }
            />
            <TooltipPopup side="top" sideOffset={8}>
              <div className="flex flex-col gap-0.5">
                <span className="text-foreground">
                  {showUsed
                    ? gt`${{ label: item.fullLabel }}: ${{ used: item.fill }}% used`
                    : gt`${{ label: item.fullLabel }}: ${{ left: item.left }}% left`}
                </span>
                {item.resetText ? (
                  <span className="text-muted-foreground">{item.resetText}</span>
                ) : null}
                <span className="text-muted-foreground">
                  {onOpenUsage ? gt`Click for reset options` : gt`Open usage`}
                </span>
              </div>
            </TooltipPopup>
          </Tooltip>
        );
      })}
      {serverTokenSpeed !== null && serverTokenSpeed.tokensPerSecond !== null ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                data-testid="server-composer-tps-pill"
                style={{ width: "6.75rem" }}
                className={cn(
                  "hidden h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-2 font-mono text-2xs font-semibold tabular-nums transition-colors @min-[43rem]/composer-footer:inline-flex",
                  serverTokenSpeed.streaming
                    ? "border-[#3A98FB]/50 bg-[#3A98FB]/12 text-[#3A98FB]"
                    : "border-border/70 bg-secondary/60 text-foreground/85",
                )}
              >
                {serverTokenSpeed.streaming ? (
                  <span
                    className="m3-soft-pulse size-1.5 shrink-0 rounded-full bg-[#3A98FB]"
                    aria-hidden
                  />
                ) : null}
                <span>{serverTokenSpeed.tokensPerSecond.toFixed(1)} tok/s</span>
              </span>
            }
          />
          <TooltipPopup side="top" sideOffset={8}>
            <div className="flex flex-col gap-0.5 text-xs tabular-nums">
              <span className="font-medium text-foreground">
                {serverTokenSpeed.streaming ? gt`Streaming speed` : gt`Last response speed`}
              </span>
              <span className="text-muted-foreground">
                {serverTokenSpeed.tokensPerSecond.toFixed(1)} tok/s ·{" "}
                {serverTokenSpeed.outputTokens} tok
                {serverTokenSpeed.ttftSeconds !== null
                  ? ` · ${serverTokenSpeed.ttftSeconds.toFixed(1)}s first`
                  : ""}
              </span>
            </div>
          </TooltipPopup>
        </Tooltip>
      ) : null}
    </div>
  );
}
