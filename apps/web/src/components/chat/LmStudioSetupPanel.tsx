import {
  ProviderDriverKind,
  ProviderInstanceId,
  type EnvironmentId,
  type LmStudioSetupStatus,
} from "@t3tools/contracts";
import {
  CheckCircle2Icon,
  CheckIcon,
  CopyIcon,
  CpuIcon,
  DownloadIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
  TerminalIcon,
} from "lucide-react";
import { msg, T, useGT } from "gt-react";
import { useEffect, useState, type CSSProperties } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { formatCompactTokens, safeLocalContextCap } from "./localModelRuntime.logic";
import { requestModels, type LocalModel } from "./LocalModelLibrary";

const LM_STUDIO_DOWNLOAD_URL = "https://lmstudio.ai";
const LM_STUDIO_BREW_CMD = "brew install --cask lm-studio";
const OPENCODE_INSTALL_CMD = "npm install -g @opencode/cli";
const DEFAULT_LM_STUDIO_INSTANCE_ID = ProviderInstanceId.make("opencode_lm_studio");

const GLASS_TILE_STYLE: CSSProperties = {
  background: "color-mix(in oklab, var(--foreground) 4.5%, transparent)",
  borderColor: "color-mix(in oklab, var(--foreground) 10%, transparent)",
  boxShadow: "inset 0 1px 0 0 color-mix(in oklab, white 8%, transparent)",
};

const GLASS_CODE_STYLE: CSSProperties = {
  background: "color-mix(in oklab, var(--background) 60%, transparent)",
  borderColor: "color-mix(in oklab, var(--foreground) 12%, transparent)",
};

function SetupBadge({
  tone,
  label,
}: {
  readonly tone: "ok" | "warn" | "neutral";
  readonly label: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-2xs font-medium",
        tone === "ok"
          ? "border-success/30 bg-success/10 text-success-foreground"
          : tone === "warn"
            ? "border-warning/30 bg-warning/10 text-warning-foreground"
            : "border-border bg-muted/40 text-muted-foreground",
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          tone === "ok" ? "bg-success" : tone === "warn" ? "bg-warning" : "bg-muted-foreground/60",
        )}
        aria-hidden
      />
      {label}
    </span>
  );
}

function CopyableCommandRow({
  command,
  glass,
}: {
  readonly command: string;
  readonly glass: boolean;
}) {
  const gt = useGT();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted environments.
    }
  };

  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-xl border px-3 py-1.5 font-mono text-xs",
        !glass && "border-border bg-muted/35",
      )}
      style={glass ? GLASS_CODE_STYLE : undefined}
    >
      <TerminalIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
      <code className="min-w-0 flex-1 truncate text-foreground">{command}</code>
      <Button size="xs" variant="ghost" onClick={() => void handleCopy()}>
        {copied ? (
          <>
            <CheckIcon className="size-3 text-success-foreground" />
            {gt`Copied`}
          </>
        ) : (
          <>
            <CopyIcon className="size-3" />
            {gt`Copy`}
          </>
        )}
      </Button>
    </div>
  );
}

function fallbackRecommendedTier(ramBytes: number): string {
  const GiB = 1024 ** 3;
  if (ramBytes < 16 * GiB) return m(msg("4B–8B 4-bit MLX (e.g. Qwen3 8B, Gemma 4 E4B)"));
  if (ramBytes < 24 * GiB) return m(msg("7B–14B 4-bit MLX (e.g. Gemma 4 12B, Qwen3 14B)"));
  if (ramBytes < 48 * GiB) {
    return m(msg("12B–27B 4-bit MLX (e.g. Gemma 4 12B, Qwen3 14B–30B MoE)"));
  }
  return m(msg("14B–35B+ 4-bit MLX (e.g. Qwen4 35B A3B, Gemma 4 12B)"));
}

async function probeLmStudioStatus(providerConnected: boolean): Promise<{
  readonly status: LmStudioSetupStatus;
  readonly fallback: boolean;
  readonly error: string | null;
}> {
  const nativeCheck = window.desktopBridge?.checkLmStudioSetup;
  if (nativeCheck) {
    const result = await nativeCheck();
    return { status: result, fallback: false, error: result.error ?? null };
  }
  try {
    const inventory = await requestModels<{ models: LocalModel[]; ramBytes?: number }>("");
    const ramBytes = inventory.ramBytes ?? 16 * 1024 ** 3;
    const ramGb = Math.max(1, Math.round(ramBytes / 1024 ** 3));
    const recommendedContextLength = safeLocalContextCap(ramBytes);
    const llmCount = (inventory.models ?? []).filter((m) => m.type === "llm").length;
    return {
      fallback: true,
      error: null,
      status: {
        supported: true,
        ramBytes,
        ramGb,
        chipLabel: m(msg("This Mac")),
        supportsMlx: true,
        recommendedContextLength,
        recommendedIdleTtlSeconds: 1800,
        recommendedModelTier: fallbackRecommendedTier(ramBytes),
        appInstalled: true,
        lmsCliAvailable: true,
        lmsBootstrapped: true,
        opencodeInstalled: providerConnected,
        serverRunning: true,
        currentDefaultContextLength: null,
        contextConfigured: true,
        jitLoadingEnabled: true,
        downloadedLlmCount: llmCount,
      },
    };
  } catch {
    return {
      fallback: true,
      error: null,
      status: {
        supported: true,
        ramBytes: 16 * 1024 ** 3,
        ramGb: 16,
        chipLabel: m(msg("This Mac")),
        supportsMlx: true,
        recommendedContextLength: 32_768,
        recommendedIdleTtlSeconds: 1800,
        recommendedModelTier: fallbackRecommendedTier(16 * 1024 ** 3),
        appInstalled: false,
        lmsCliAvailable: false,
        lmsBootstrapped: false,
        opencodeInstalled: providerConnected,
        serverRunning: false,
        currentDefaultContextLength: null,
        contextConfigured: false,
        jitLoadingEnabled: false,
        downloadedLlmCount: 0,
      },
    };
  }
}

export function LmStudioSetupPanel({
  variant = "standard",
  compact = false,
  environmentId: providedEnvironmentId,
  hasProviderInstance: providedHasProvider,
  onConfigured,
}: {
  readonly variant?: "standard" | "glass";
  readonly compact?: boolean;
  readonly environmentId?: EnvironmentId | null;
  readonly hasProviderInstance?: boolean;
  readonly onConfigured?: () => void | Promise<void>;
}) {
  const gt = useGT();
  const glass = variant === "glass";
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentId = providedEnvironmentId ?? primaryEnvironmentId;
  const providerInstances = usePrimarySettings((s) => s.providerInstances);
  const mutateProviderInstance = useAtomCommand(serverEnvironment.mutateProviderInstance, {
    reportFailure: false,
  });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });

  const existingLmStudioEntry = Object.entries(providerInstances ?? {}).find(
    ([, cfg]) => cfg.driver === "opencode" && cfg.displayName?.trim().toLowerCase() === "lm studio",
  );
  const detectedProviderConnected =
    existingLmStudioEntry !== undefined && existingLmStudioEntry[1].enabled !== false;
  const providerConnected = providedHasProvider ?? detectedProviderConnected;

  const [status, setStatus] = useState<LmStudioSetupStatus | null>(null);
  const [usingBridgeFallback, setUsingBridgeFallback] = useState(false);
  const [checking, setChecking] = useState(false);
  const [configuring, setConfiguring] = useState(false);
  const [appliedSteps, setAppliedSteps] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const runCheck = async () => {
    setChecking(true);
    setError(null);
    try {
      const next = await probeLmStudioStatus(providerConnected);
      setStatus(next.status);
      setUsingBridgeFallback(next.fallback);
      if (next.error) setError(next.error);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt`Could not check LM Studio setup.`);
    } finally {
      setChecking(false);
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- inspect local LM Studio environment when the setup panel mounts
  useEffect(() => {
    let cancelled = false;
    void probeLmStudioStatus(providerConnected).then(
      (next) => {
        if (cancelled) return;
        setStatus(next.status);
        setUsingBridgeFallback(next.fallback);
        if (next.error) setError(next.error);
      },
      (cause) => {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : gt`Could not check LM Studio setup.`);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [gt, providerConnected]);

  const openDownloadPage = async () => {
    const api = readLocalApi();
    if (api) {
      await api.shell.openExternal(LM_STUDIO_DOWNLOAD_URL).catch(() => undefined);
      return;
    }
    await window.desktopBridge?.openExternal(LM_STUDIO_DOWNLOAD_URL).catch(() => undefined);
  };

  const openLmStudio = async () => {
    const opened = await window.desktopBridge?.openLmStudioApp?.().catch(() => false);
    if (!opened) {
      setError(gt`Could not open LM Studio. Make sure LM Studio.app is in Applications.`);
    }
  };

  const handleAutoConfigure = async () => {
    setConfiguring(true);
    setError(null);
    setAppliedSteps([]);
    const steps: string[] = [];
    try {
      let latestStatus = status;
      const nativeConfigure = window.desktopBridge?.configureLmStudio;
      if (nativeConfigure) {
        const result = await nativeConfigure();
        latestStatus = result.status;
        setStatus(result.status);
        steps.push(...result.appliedSteps);
        if (!result.ok && result.error) {
          setError(result.error);
          setAppliedSteps(steps);
          return;
        }
      } else if (usingBridgeFallback) {
        setError(
          gt`One-click LM Studio configuration requires the updated M3 Code app binary. You can still install LM Studio and OpenCode with the commands below.`,
        );
      }

      // Connect or re-enable M3's unified "LM Studio" OpenCode provider instance.
      if (environmentId && latestStatus?.opencodeInstalled && !providerConnected) {
        const targetInstanceId = existingLmStudioEntry
          ? ProviderInstanceId.make(existingLmStudioEntry[0])
          : DEFAULT_LM_STUDIO_INSTANCE_ID;
        const existingConfig =
          existingLmStudioEntry?.[1].config && typeof existingLmStudioEntry[1].config === "object"
            ? (existingLmStudioEntry[1].config as Record<string, unknown>)
            : {};
        const mutationResult = await mutateProviderInstance({
          environmentId,
          input: {
            patch: {},
            providerInstanceMutation: {
              operation: "upsert",
              instanceId: targetInstanceId,
              instance: {
                ...(existingLmStudioEntry ? existingLmStudioEntry[1] : undefined),
                driver: ProviderDriverKind.make("opencode"),
                displayName: "LM Studio",
                enabled: true,
                usageAccess: "allowed",
                config: {
                  ...existingConfig,
                  ...(latestStatus.opencodeBinaryPath
                    ? { binaryPath: latestStatus.opencodeBinaryPath }
                    : {}),
                },
              },
            },
          },
        });
        if (mutationResult._tag === "Success") {
          steps.push(gt`Connected LM Studio as a provider in M3`);
        }
      }

      if (environmentId) {
        const refreshInstanceId = existingLmStudioEntry
          ? ProviderInstanceId.make(existingLmStudioEntry[0])
          : DEFAULT_LM_STUDIO_INSTANCE_ID;
        void refreshProviders({
          environmentId,
          input: { instanceId: refreshInstanceId, fresh: true },
        });
      }

      if (steps.length === 0 && !usingBridgeFallback) {
        steps.push(gt`LM Studio is already configured for this Mac.`);
      }
      setAppliedSteps(steps);
      await onConfigured?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt`Could not configure LM Studio.`);
    } finally {
      setConfiguring(false);
    }
  };

  const needsConfig =
    status !== null &&
    (!status.lmsBootstrapped ||
      !status.contextConfigured ||
      !status.jitLoadingEnabled ||
      !status.serverRunning ||
      (!providerConnected && status.opencodeInstalled));
  const fullyReady =
    status !== null &&
    status.appInstalled &&
    status.opencodeInstalled &&
    providerConnected &&
    status.contextConfigured &&
    status.jitLoadingEnabled;

  const boxClass = glass
    ? "rounded-2xl border p-3.5"
    : "rounded-xl border border-border bg-background/60 p-3.5";

  const hardwareLabel = status ? gt`${status.chipLabel} · ${status.ramGb} GB RAM` : "";
  const recommendedSummary = status
    ? gt`Recommended: ${formatCompactTokens(status.recommendedContextLength)} context · ${Math.round(status.recommendedIdleTtlSeconds / 60)}m idle unload · ${status.recommendedModelTier}`
    : "";

  return (
    <div className={cn("space-y-3", compact && "space-y-2.5")}>
      {/* Hardware sizing summary */}
      {status ? (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs",
            !glass && "border-border/80 bg-muted/30",
          )}
          style={glass ? GLASS_TILE_STYLE : undefined}
        >
          <div className="flex min-w-0 items-center gap-2">
            <CpuIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span className="font-medium text-foreground">{hardwareLabel}</span>
          </div>
          <span className="text-xs text-muted-foreground">{recommendedSummary}</span>
        </div>
      ) : null}

      {/* Status pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {status ? (
          <>
            <SetupBadge
              tone={status.appInstalled ? "ok" : "warn"}
              label={status.appInstalled ? gt`LM Studio: Installed` : gt`LM Studio: Not installed`}
            />
            <SetupBadge
              tone={status.serverRunning ? "ok" : status.appInstalled ? "neutral" : "warn"}
              label={
                status.serverRunning
                  ? gt`Server: Running (127.0.0.1:1234)`
                  : status.appInstalled
                    ? gt`Server: Standby (auto-starts)`
                    : gt`Server: Offline`
              }
            />
            <SetupBadge
              tone={status.contextConfigured ? "ok" : "warn"}
              label={
                status.currentDefaultContextLength
                  ? status.contextConfigured
                    ? gt`Context: ${formatCompactTokens(status.currentDefaultContextLength)}`
                    : gt`Context: ${formatCompactTokens(status.currentDefaultContextLength)} (needs ${formatCompactTokens(status.recommendedContextLength)})`
                  : gt`Context: Default (needs ${formatCompactTokens(status.recommendedContextLength)})`
              }
            />
            <SetupBadge
              tone={status.opencodeInstalled ? "ok" : "warn"}
              label={
                status.opencodeInstalled ? gt`OpenCode CLI: Ready` : gt`OpenCode CLI: Not installed`
              }
            />
            <SetupBadge
              tone={providerConnected ? "ok" : "warn"}
              label={
                providerConnected ? gt`M3 Provider: Connected` : gt`M3 Provider: Not connected`
              }
            />
            {status.downloadedLlmCount > 0 ? (
              <SetupBadge
                tone="ok"
                label={gt`${status.downloadedLlmCount} local model${status.downloadedLlmCount === 1 ? "" : "s"}`}
              />
            ) : null}
          </>
        ) : (
          <span className="text-xs text-muted-foreground">{gt`Checking this Mac…`}</span>
        )}
      </div>

      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-2">
        {status && !status.appInstalled ? (
          <Button size="sm" onClick={() => void openDownloadPage()}>
            <DownloadIcon className="size-3.5" aria-hidden />
            <T>Download LM Studio</T>
            <ExternalLinkIcon className="size-3 opacity-75" aria-hidden />
          </Button>
        ) : (
          <Button
            size="sm"
            variant={needsConfig ? "default" : "outline"}
            disabled={configuring || checking || !status?.appInstalled}
            onClick={() => void handleAutoConfigure()}
          >
            <SlidersHorizontalIcon className="size-3.5" aria-hidden />
            {configuring
              ? gt`Configuring…`
              : needsConfig
                ? gt`Auto-configure for this Mac`
                : gt`Re-apply recommended settings`}
          </Button>
        )}

        {status?.appInstalled && window.desktopBridge?.openLmStudioApp ? (
          <Button
            size="sm"
            variant="outline"
            disabled={configuring}
            onClick={() => void openLmStudio()}
          >
            <T>Open LM Studio</T>
            <ExternalLinkIcon className="size-3 opacity-75" aria-hidden />
          </Button>
        ) : null}

        <Button
          size="sm"
          variant="ghost"
          disabled={checking || configuring}
          onClick={() => void runCheck()}
        >
          <RefreshCwIcon className={cn("size-3.5", checking && "animate-spin")} aria-hidden />
          <T>Re-check</T>
        </Button>

        {fullyReady ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-success-foreground">
            <CheckCircle2Icon className="size-3.5" aria-hidden />
            <T>Ready to use</T>
          </span>
        ) : null}
      </div>

      {/* Missing installs (only shown when actually missing) */}
      {status && !status.appInstalled ? (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">
            <T>Or install LM Studio with Homebrew, then click Re-check:</T>
          </p>
          <CopyableCommandRow command={LM_STUDIO_BREW_CMD} glass={glass} />
        </div>
      ) : null}

      {status && !status.opencodeInstalled ? (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">
            <T>
              Install OpenCode once so LM Studio models can edit files and run tools in M3 threads,
              then click Auto-configure:
            </T>
          </p>
          <CopyableCommandRow command={OPENCODE_INSTALL_CMD} glass={glass} />
        </div>
      ) : null}

      {/* Feedback */}
      {appliedSteps.length > 0 ? (
        <div className="rounded-xl border border-success/30 bg-success/10 px-3 py-2 text-xs text-success-foreground">
          <ul className="list-disc space-y-0.5 pl-4">
            {appliedSteps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning-foreground"
        >
          {error}
        </p>
      ) : null}

      {/* Concise "How it works" */}
      <div className={boxClass} style={glass ? GLASS_TILE_STYLE : undefined}>
        <div className="mb-1.5 text-xs font-semibold text-foreground">
          <T>How LM Studio works in M3</T>
        </div>
        <ul className="space-y-1 text-xs leading-relaxed text-muted-foreground">
          <li>
            <strong className="font-medium text-foreground">{gt`One-time setup:`}</strong>{" "}
            {gt`Install LM Studio + OpenCode, click Auto-configure once (sets RAM-safe context size, local server, and M3 provider), and download any model in LM Studio or Discover.`}
          </li>
          <li>
            <strong className="font-medium text-foreground">{gt`Automatic when you chat:`}</strong>{" "}
            {gt`Choose a model under LM Studio → On this Mac → Use in this thread. M3 starts LM Studio’s background server automatically and loads your model with a RAM-safe context window. You do not need to keep LM Studio open.`}
          </li>
          <li>
            <strong className="font-medium text-foreground">{gt`Memory & manual tweaks:`}</strong>{" "}
            {gt`Idle models unload automatically after 30 min. Override context or idle timer per model in On this Mac, or adjust GPU offload anytime in the LM Studio app.`}
          </li>
        </ul>
      </div>
    </div>
  );
}
