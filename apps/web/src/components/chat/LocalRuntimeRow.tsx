import { type EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useCallback, useEffect, useState } from "react";

import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { localModelLibraryConfigured, requestModels, type LocalModel } from "./LocalModelLibrary";
import { summarizeLocalRuntime, type LocalRuntimeSnapshot } from "./localModelRuntime.logic";
import { useLocalModelRuntimeStore } from "../../localModelRuntimeStore";
import { selectActiveLocalTokenStream, useLocalTokenSpeedStore } from "../../localTokenSpeedStore";

interface InventoryPayload {
  readonly models: readonly LocalModel[];
  readonly ramBytes?: number;
}

const POLL_IDLE_MS = 15_000;
const POLL_LOADING_MS = 1_500;
const OPENCODE_LM_STUDIO_ID = ProviderInstanceId.make("opencode_lm_studio");

function MiniProgressBar({
  tone,
  percent = null,
}: {
  readonly tone: "loading" | "unloading";
  readonly percent?: number | null | undefined;
}) {
  const determinate =
    tone === "loading" && typeof percent === "number" && Number.isFinite(percent) && percent > 0;
  const clamped = determinate ? Math.max(4, Math.min(100, Math.round(percent))) : null;

  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      <span
        role="progressbar"
        aria-label={tone === "loading" ? "Loading local model" : "Unloading local model"}
        aria-valuemin={determinate ? 0 : undefined}
        aria-valuemax={determinate ? 100 : undefined}
        aria-valuenow={clamped ?? undefined}
        className="relative inline-flex h-[4px] w-16 shrink-0 overflow-hidden rounded-full bg-foreground/12"
      >
        {determinate && clamped !== null ? (
          <span
            style={{ width: `${clamped}%` }}
            className="h-full rounded-full bg-[#3A98FB] transition-[width] duration-300 ease-out"
          />
        ) : (
          <span
            className={cn(
              "m3-local-progress-bar h-full w-1/2 rounded-full",
              tone === "unloading" ? "bg-amber-400" : "bg-[#3A98FB]",
            )}
          />
        )}
      </span>
      {determinate && clamped !== null ? (
        <span className="inline-block w-[3.5ch] text-right font-mono text-2xs font-semibold text-[#3A98FB] tabular-nums">
          {clamped}%
        </span>
      ) : null}
    </span>
  );
}

export function LocalRuntimeRow({
  environmentId,
  model,
  glass,
  loading = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly model: string | null;
  readonly glass: boolean;
  readonly loading?: boolean;
}) {
  const gt = useGT();
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const configured = localModelLibraryConfigured();
  const [snapshot, setSnapshot] = useState<LocalRuntimeSnapshot | null>(null);
  const [unloading, setUnloading] = useState(false);

  const isLoadingModel = !unloading && loading && snapshot !== null && snapshot.state !== "loaded";
  const pollIntervalMs = isLoadingModel ? POLL_LOADING_MS : POLL_IDLE_MS;

  const pollOnce = useCallback(
    async (signal?: AbortSignal) => {
      if (!configured) return;
      try {
        const data = await requestModels<InventoryPayload>("", undefined, signal);
        if (signal?.aborted) return;
        setSnapshot(
          summarizeLocalRuntime({
            reachable: true,
            models: data.models ?? [],
            ramBytes: data.ramBytes,
            selectedModel: model,
          }),
        );
      } catch {
        if (signal?.aborted) return;
        setSnapshot(
          summarizeLocalRuntime({
            reachable: false,
            models: [],
            selectedModel: model,
          }),
        );
      }
    },
    [configured, model],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- poll local LM Studio runtime only while visible
  useEffect(() => {
    if (!configured) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      if (controller.signal.aborted || document.visibilityState !== "visible") return;
      void pollOnce(controller.signal).finally(() => {
        if (!controller.signal.aborted && document.visibilityState === "visible") {
          timer = setTimeout(tick, pollIntervalMs);
        }
      });
    };
    const onVisibility = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (document.visibilityState === "visible") tick();
    };
    tick();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [configured, pollIntervalMs, pollOnce]);

  if (!configured || !snapshot) return null;

  const handleUnload = async () => {
    if (!snapshot.loadedInstanceId || unloading) return;
    setUnloading(true);
    try {
      await requestModels("/unload", { instance_id: snapshot.loadedInstanceId });
      await pollOnce();
      void refreshProviders({
        environmentId,
        input: { instanceId: OPENCODE_LM_STUDIO_ID, fresh: true },
      });
    } finally {
      setUnloading(false);
    }
  };

  const transitionTone = unloading ? "unloading" : isLoadingModel ? "loading" : null;
  const dotClass =
    transitionTone === "unloading"
      ? "m3-soft-pulse bg-amber-500"
      : transitionTone === "loading"
        ? "m3-soft-pulse bg-emerald-500"
        : snapshot.state === "loaded"
          ? "bg-emerald-500"
          : snapshot.state === "other_loaded"
            ? "bg-amber-500"
            : "bg-muted-foreground/50";

  const displayLabel = unloading
    ? gt`Unloading…`
    : isLoadingModel
      ? gt`Loading model…`
      : snapshot.value;

  return (
    <div
      className={cn(
        "col-span-3 flex items-center justify-between gap-2 text-xs",
        glass ? "py-0.5" : "py-1",
      )}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
              <span>{gt`Local`}</span>
              <span className={cn("size-1.5 shrink-0 rounded-full", dotClass)} aria-hidden />
              <span className="truncate font-medium text-foreground/90">{displayLabel}</span>
              {transitionTone ? <MiniProgressBar tone={transitionTone} /> : null}
            </div>
          }
        />
        <TooltipPopup side="top" className="max-w-xs space-y-0.5 text-xs">
          {unloading ? (
            <div>{gt`Releasing model memory from LM Studio…`}</div>
          ) : isLoadingModel ? (
            <div>{gt`Starting LM Studio and loading the selected model into memory…`}</div>
          ) : (
            snapshot.details.map((line) => <div key={line}>{line}</div>)
          )}
        </TooltipPopup>
      </Tooltip>
      {snapshot.loadedInstanceId && !unloading ? (
        <Button
          size="xs"
          variant="ghost"
          className="h-5 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
          disabled={unloading}
          onClick={() => void handleUnload()}
        >
          {gt`Unload`}
        </Button>
      ) : null}
    </div>
  );
}

/** Compact ellipse-styled pill in the composer footer showing color-coded local model state:
 * Blue = loading (+ #3A98FB progress bar), Yellow = unloading/swapping, Green = loaded, Red = error.
 */
export function LocalRuntimePill({
  environmentId,
  model,
  loading = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly model: string | null;
  readonly loading?: boolean;
}) {
  const gt = useGT();
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const configured = localModelLibraryConfigured();
  const runtimePhase = useLocalModelRuntimeStore((state) => state.phase);
  const runtimeStatusMessage = useLocalModelRuntimeStore((state) => state.statusMessage);
  const loadProgressPercent = useLocalModelRuntimeStore((state) => state.loadProgressPercent);
  const runtimeErrorMessage = useLocalModelRuntimeStore((state) => state.errorMessage);
  const inventoryRevision = useLocalModelRuntimeStore((state) => state.inventoryRevision);
  const loadModelInBackground = useLocalModelRuntimeStore((state) => state.loadModelInBackground);
  const clearError = useLocalModelRuntimeStore((state) => state.clearError);
  const activeTokenStream = useLocalTokenSpeedStore(selectActiveLocalTokenStream);
  const [snapshot, setSnapshot] = useState<LocalRuntimeSnapshot | null>(null);
  const [unloading, setUnloading] = useState(false);

  const isUnloadingOrSwapping = unloading || runtimePhase === "unloading";
  const isLoadingModel =
    !isUnloadingOrSwapping &&
    (runtimePhase === "loading" || (loading && (snapshot === null || snapshot.state !== "loaded")));
  const isError = !isUnloadingOrSwapping && !isLoadingModel && runtimePhase === "error";
  const pollIntervalMs = isLoadingModel || isUnloadingOrSwapping ? POLL_LOADING_MS : POLL_IDLE_MS;

  const pollOnce = useCallback(
    async (signal?: AbortSignal) => {
      if (!configured) return;
      try {
        const data = await requestModels<InventoryPayload>("", undefined, signal);
        if (signal?.aborted) return;
        setSnapshot(
          summarizeLocalRuntime({
            reachable: true,
            models: data.models ?? [],
            ramBytes: data.ramBytes,
            selectedModel: model,
          }),
        );
      } catch {
        if (signal?.aborted) return;
        setSnapshot(
          summarizeLocalRuntime({
            reachable: false,
            models: [],
            selectedModel: model,
          }),
        );
      }
    },
    [configured, model],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- poll local LM Studio runtime only while visible
  useEffect(() => {
    if (!configured) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      if (controller.signal.aborted || document.visibilityState !== "visible") return;
      void pollOnce(controller.signal).finally(() => {
        if (!controller.signal.aborted && document.visibilityState === "visible") {
          timer = setTimeout(tick, pollIntervalMs);
        }
      });
    };
    const onVisibility = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (document.visibilityState === "visible") tick();
    };
    tick();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [configured, inventoryRevision, pollIntervalMs, pollOnce]);

  if (!configured) return null;

  const handleUnload = async () => {
    if (!snapshot?.loadedInstanceId || unloading) return;
    setUnloading(true);
    clearError();
    try {
      await requestModels("/unload", { instance_id: snapshot.loadedInstanceId });
      await pollOnce();
      void refreshProviders({
        environmentId,
        input: { instanceId: OPENCODE_LM_STUDIO_ID, fresh: true },
      });
    } finally {
      setUnloading(false);
    }
  };

  const handleLoadNow = () => {
    if (!model || isLoadingModel || isUnloadingOrSwapping) return;
    void loadModelInBackground({ modelSlugOrKey: model });
  };

  const transitionTone = isUnloadingOrSwapping ? "unloading" : isLoadingModel ? "loading" : null;
  const visualState = isError
    ? "error"
    : isUnloadingOrSwapping
      ? "unloading"
      : isLoadingModel
        ? "loading"
        : (snapshot?.state ?? "checking");

  const isStreamingSpeed =
    !isError &&
    !isUnloadingOrSwapping &&
    !isLoadingModel &&
    activeTokenStream !== null &&
    activeTokenStream.tokensPerSecond !== null;

  const dotClass =
    visualState === "error"
      ? "bg-red-500"
      : visualState === "loading" || isStreamingSpeed
        ? "m3-soft-pulse bg-[#3A98FB]"
        : visualState === "unloading" || visualState === "other_loaded"
          ? "m3-soft-pulse bg-amber-400"
          : visualState === "loaded"
            ? "bg-emerald-500"
            : "bg-muted-foreground/50";

  const compactLoadedLabel =
    snapshot?.state === "loaded"
      ? gt`Loaded`
      : snapshot?.state === "unloaded"
        ? gt`Ready`
        : snapshot?.state === "standby"
          ? gt`Standby`
          : (snapshot?.value ?? gt`Checking local…`);

  const displayLabel = isError
    ? (runtimeStatusMessage ?? gt`Load failed`)
    : isUnloadingOrSwapping
      ? (runtimeStatusMessage ?? gt`Unloading…`)
      : isLoadingModel
        ? (runtimeStatusMessage ?? gt`Loading model…`)
        : compactLoadedLabel;

  return (
    <div
      data-local-runtime-pill="visible"
      data-local-runtime-state={visualState}
      className={cn(
        "hidden h-8 min-w-0 max-w-full shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors @min-[28rem]/composer-footer:inline-flex",
        visualState === "error"
          ? "border-red-500/45 bg-red-500/12 text-foreground"
          : visualState === "loading"
            ? "border-[#3A98FB]/50 bg-[#3A98FB]/12 text-foreground"
            : visualState === "unloading" || visualState === "other_loaded"
              ? "border-amber-400/45 bg-amber-400/10 text-foreground"
              : visualState === "loaded"
                ? "border-emerald-500/35 bg-emerald-500/8 text-foreground"
                : "border-border/70 bg-secondary/60 text-foreground/85",
      )}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <div className="flex min-w-0 items-center gap-1.5">
              <span className={cn("size-1.5 shrink-0 rounded-full", dotClass)} aria-hidden />
              {isStreamingSpeed ? (
                <span
                  data-testid="local-runtime-live-tps"
                  className="inline-block w-[9.5ch] shrink-0 text-right font-mono text-2xs font-semibold text-primary tabular-nums"
                >
                  {activeTokenStream.tokensPerSecond!.toFixed(1)} tok/s
                </span>
              ) : (
                <span className="max-w-28 truncate text-2xs font-medium">{displayLabel}</span>
              )}
              {transitionTone ? (
                <MiniProgressBar
                  tone={transitionTone}
                  percent={transitionTone === "loading" ? loadProgressPercent : null}
                />
              ) : null}
            </div>
          }
        />
        <TooltipPopup side="top" sideOffset={8} className="max-w-xs space-y-0.5 text-xs">
          {isError ? (
            <div>{runtimeErrorMessage ?? gt`LM Studio failed to load this model.`}</div>
          ) : isUnloadingOrSwapping ? (
            <div>{gt`Releasing previous model memory from LM Studio…`}</div>
          ) : isLoadingModel ? (
            <div>{gt`Loading the selected model 100% onto Apple Silicon GPU…`}</div>
          ) : snapshot ? (
            snapshot.details.map((line) => <div key={line}>{line}</div>)
          ) : (
            <div>{gt`Checking LM Studio runtime status…`}</div>
          )}
        </TooltipPopup>
      </Tooltip>
      {isError && model ? (
        <button
          type="button"
          data-testid="local-runtime-retry"
          onClick={handleLoadNow}
          className="ml-0.5 inline-flex h-5 cursor-pointer items-center rounded-full border border-red-500/40 bg-background/65 px-2 text-[10.5px] font-medium text-foreground transition-colors hover:bg-background"
        >
          {gt`Retry`}
        </button>
      ) : snapshot?.loadedInstanceId && !isUnloadingOrSwapping && !isLoadingModel ? (
        <button
          type="button"
          data-testid="local-runtime-unload"
          onClick={() => void handleUnload()}
          className="ml-0.5 inline-flex h-5 cursor-pointer items-center rounded-full border border-border/60 bg-background/60 px-2 text-[10.5px] font-medium text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
        >
          {gt`Unload`}
        </button>
      ) : !isUnloadingOrSwapping &&
        !isLoadingModel &&
        model &&
        (snapshot?.state === "unloaded" || snapshot?.state === "standby") ? (
        <button
          type="button"
          data-testid="local-runtime-load"
          onClick={handleLoadNow}
          className="ml-0.5 inline-flex h-5 cursor-pointer items-center rounded-full border border-border/60 bg-background/60 px-2 text-[10.5px] font-medium text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
        >
          {gt`Load`}
        </button>
      ) : null}
    </div>
  );
}
