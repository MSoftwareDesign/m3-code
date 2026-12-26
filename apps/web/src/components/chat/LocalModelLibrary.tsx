import { type EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import {
  ArrowLeftIcon,
  DownloadIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  WrenchIcon,
} from "lucide-react";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SettingsSection } from "../settings/settingsLayout";
import { LmStudioSetupPanel } from "./LmStudioSetupPanel";
import { LocalModelDetails } from "./LocalModelDetails";
import { ModelLoadBadge } from "./ModelLoadBadge";
import { modelMemoryEstimate } from "./localModelCatalog.logic";
import { LocalModelCatalog } from "./LocalModelCatalog";
import { LOCAL_IDLE_TTL_PRESETS } from "./localModelRuntime.logic";
import { useLocalModelRuntimeStore } from "../../localModelRuntimeStore";
import lmStudioLogo from "./lm-studio-logo.png";

export function localModelLibraryConfigured() {
  return (
    typeof window !== "undefined" &&
    Boolean(
      window.desktopBridge?.getLocalModelsConnection || import.meta.env.VITE_T3_LOCAL_MODEL_KEY,
    )
  );
}

export interface LocalModel {
  key: string;
  display_name: string;
  type: string;
  format?: string;
  size_bytes: number;
  architecture?: string;
  params_string?: string | null;
  max_context_length?: number | null;
  capabilities?: {
    vision?: boolean;
    trained_for_tool_use?: boolean;
    reasoning?: { allowed_options?: string[] };
  };
  quantization?: { name: string };
  loaded_instances?: ReadonlyArray<{ id: string; config?: { context_length?: number } }>;
}

interface DownloadStatus {
  job_id?: string;
  status: "downloading" | "paused" | "completed" | "failed" | "already_downloaded";
  total_size_bytes?: number;
  downloaded_bytes?: number;
}

export async function fetchLocalModels(
  path: string,
  body?: object,
  signal?: AbortSignal,
): Promise<Response> {
  const desktop = await window.desktopBridge?.getLocalModelsConnection?.();
  const legacyToken = import.meta.env.VITE_T3_LOCAL_MODEL_KEY;
  const connection = desktop ?? (legacyToken ? { port: 12345, token: legacyToken } : null);
  if (!connection) throw new Error("The local model service is unavailable.");
  return fetch(`http://127.0.0.1:${connection.port}/models${path}`, {
    headers: {
      "X-T3-Local-Models": connection.token,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    signal: signal ?? AbortSignal.timeout(125000),
  });
}

export async function requestModels<T>(
  path: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetchLocalModels(path, body, signal);
  const result = await response.json();
  if (!response.ok) {
    const message = typeof result.error === "string" ? result.error : result.error?.message;
    throw new Error(message ?? `HTTP ${response.status}`);
  }
  return result;
}

interface ModelInventory {
  models: LocalModel[];
  ramBytes: number;
}

function listModels(signal?: AbortSignal) {
  return requestModels<ModelInventory>("", undefined, signal);
}

export function LocalModelLibrary({
  onUseModel,
  onBackToModels,
  searchInputRef,
  environmentId: providedEnvironmentId,
  providerInstanceId,
  hasProviderInstance = true,
  activeModelSlug,
  knownModelSlugs,
}: {
  onUseModel: (key: string) => boolean;
  onBackToModels?: (() => void) | undefined;
  searchInputRef?: React.RefObject<HTMLInputElement | null> | undefined;
  environmentId?: EnvironmentId | null;
  providerInstanceId?: ProviderInstanceId | undefined;
  hasProviderInstance?: boolean;
  activeModelSlug?: string | undefined;
  knownModelSlugs?: ReadonlySet<string> | undefined;
}) {
  const gt = useGT();
  const idleTtlSeconds = useLocalModelRuntimeStore((state) => state.idleTtlSeconds);
  const setIdleTtlSeconds = useLocalModelRuntimeStore((state) => state.setIdleTtlSeconds);
  const bumpInventoryRevision = useLocalModelRuntimeStore((state) => state.bumpInventoryRevision);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const effectiveEnvironmentId = providedEnvironmentId ?? primaryEnvironmentId;
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const targetInstanceId = providerInstanceId ?? ProviderInstanceId.make("opencode_lm_studio");
  const syncProviderInventory = () => {
    if (!effectiveEnvironmentId) return;
    void refreshProviders({
      environmentId: effectiveEnvironmentId,
      input: { instanceId: targetInstanceId, fresh: true },
    });
  };

  const [tab, setTab] = useState<"discover" | "library" | "setup">(
    hasProviderInstance ? "library" : "setup",
  );
  const [inventory, setInventory] = useState<ModelInventory | null>(null);
  const [selectedKey, setSelectedKey] = useState("");
  const [filter, setFilter] = useState("");
  const [modelInput, setModelInput] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [download, setDownload] = useState<DownloadStatus | null>(null);
  const [downloadName, setDownloadName] = useState("");
  const autoSyncedMissingRef = useRef(false);
  const jobId = download?.job_id;
  const downloading = download?.status === "downloading" || download?.status === "paused";
  const unavailable = gt`Could not reach LM Studio on this Mac.`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize the model inventory with the local service when the panel opens
  useEffect(() => {
    const controller = new AbortController();
    void listModels(controller.signal).then(
      (result) => {
        setInventory(result);
        setError("");
      },
      () => {
        if (!controller.signal.aborted) setError(unavailable);
      },
    );
    return () => controller.abort();
  }, [unavailable]);

  // If the user downloaded a model inside the LM Studio app (e.g. Qwen), sync M3's provider catalog automatically.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconcile newly downloaded LM Studio models with M3's OpenCode provider catalog once on open
  useEffect(() => {
    if (autoSyncedMissingRef.current || !hasProviderInstance || !inventory || !knownModelSlugs) {
      return;
    }
    const hasMissingLlm = inventory.models.some(
      (model) => model.type === "llm" && !knownModelSlugs.has(`lmstudio/${model.key}`),
    );
    if (hasMissingLlm) {
      autoSyncedMissingRef.current = true;
      syncProviderInventory();
    }
  }, [hasProviderInstance, inventory, knownModelSlugs, syncProviderInventory]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- poll the headless service only while this download is active
  useEffect(() => {
    if (!jobId || !downloading) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const status = await requestModels<DownloadStatus>(
          `/download/status/${encodeURIComponent(jobId)}`,
          undefined,
          controller.signal,
        );
        setDownload({ ...status, job_id: jobId });
        if (status.status === "completed") {
          setInventory(await listModels(controller.signal));
          syncProviderInventory();
        } else if (status.status !== "failed") {
          timer = setTimeout(() => void poll(), 1200);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : unavailable);
          timer = setTimeout(() => void poll(), 4000);
        }
      }
    };
    timer = setTimeout(() => void poll(), 1000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [jobId, downloading, syncProviderInventory, unavailable]);

  const run = async (action: string, apply: () => Promise<void>) => {
    setBusy(action);
    setError("");
    try {
      await apply();
    } catch (cause) {
      setError(
        cause instanceof Error && !(cause instanceof TypeError) ? cause.message : unavailable,
      );
    } finally {
      setBusy("");
    }
  };

  const refresh = async () => {
    setInventory(await listModels());
    bumpInventoryRevision();
    syncProviderInventory();
  };
  const visibleModels = inventory?.models
    .filter((model) => model.type === "llm")
    .filter((model) =>
      `${model.display_name} ${model.key}`.toLowerCase().includes(filter.trim().toLowerCase()),
    );
  const activeKey = activeModelSlug?.startsWith("lmstudio/")
    ? activeModelSlug.slice("lmstudio/".length)
    : activeModelSlug;
  const selected =
    visibleModels?.find((model) => model.key === selectedKey) ??
    (activeKey ? visibleModels?.find((model) => model.key === activeKey) : undefined) ??
    visibleModels?.[0];
  const percent =
    download?.total_size_bytes && download.downloaded_bytes !== undefined
      ? Math.round((100 * download.downloaded_bytes) / download.total_size_bytes)
      : null;

  const startDownload = (model: string, quantization?: string) => {
    if (!model || downloading || busy) return;
    void run("download", async () => {
      const job = await requestModels<DownloadStatus>("/download", { model, quantization });
      setDownloadName(model);
      setDownload(job);
      if (job.status === "completed" || job.status === "already_downloaded") await refresh();
    });
  };

  const openLmStudio = async () => {
    const opened = await window.desktopBridge?.openLmStudioApp?.().catch(() => false);
    if (!opened) setTab("setup");
  };

  return (
    <SettingsSection
      className="pt-2"
      title={gt`LM Studio`}
      icon={
        <img
          src={lmStudioLogo}
          alt=""
          className="size-4.5 rounded-[4px] object-cover"
          aria-hidden
        />
      }
      description={<T>Discover, download, and run local models on this Mac.</T>}
      headerAction={
        <div className="flex items-center gap-1.5">
          {onBackToModels ? (
            <Button variant="outline" size="sm" onClick={onBackToModels}>
              <ArrowLeftIcon aria-hidden className="size-3.5" />
              <T>Models</T>
            </Button>
          ) : null}
          {typeof window !== "undefined" && window.desktopBridge?.openLmStudioApp ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== ""}
              onClick={() => void openLmStudio()}
            >
              <T>Open LM Studio</T>
              <ExternalLinkIcon aria-hidden className="size-3 opacity-70" />
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== ""}
            onClick={() => void run("refresh", refresh)}
          >
            <RefreshCwIcon aria-hidden className="size-3.5" />
            <T>Refresh</T>
          </Button>
        </div>
      }
    >
      <div className="mx-4 flex flex-wrap gap-2 border-b border-border/70 py-3 sm:mx-5">
        <Button
          size="sm"
          variant={tab === "library" ? "secondary" : "ghost"}
          aria-pressed={tab === "library"}
          onClick={() => setTab("library")}
        >
          <T>On this Mac</T>
        </Button>
        <Button
          size="sm"
          variant={tab === "discover" ? "secondary" : "ghost"}
          aria-pressed={tab === "discover"}
          onClick={() => setTab("discover")}
        >
          <T>Discover</T>
        </Button>
        <Button
          size="sm"
          variant={tab === "setup" ? "secondary" : "ghost"}
          aria-pressed={tab === "setup"}
          onClick={() => setTab("setup")}
        >
          <WrenchIcon aria-hidden className="size-3.5" />
          <T>Setup</T>
          {!hasProviderInstance || Boolean(error) ? (
            <span className="size-1.5 rounded-full bg-warning" aria-hidden />
          ) : null}
        </Button>
      </div>
      {tab === "discover" ? (
        <LocalModelCatalog
          requestModels={requestModels}
          downloadBlocked={downloading || busy !== ""}
          onDownload={startDownload}
          searchInputRef={searchInputRef}
        />
      ) : null}
      <div className="mx-3 space-y-3 rounded-2xl border border-border bg-card/80 p-3 shadow-sm backdrop-blur-lg sm:mx-4 sm:p-4">
        {download ? (
          <div aria-live="polite" className="rounded-lg border border-border px-3 py-2 text-xs">
            <p className="break-all font-medium">{downloadName}</p>
            <p className="text-muted-foreground">
              {download.status === "downloading"
                ? percent === null
                  ? gt`Downloading…`
                  : gt`Downloading · ${{ percent }}%`
                : download.status === "paused"
                  ? gt`Download paused`
                  : download.status === "failed"
                    ? gt`Download failed`
                    : gt`Available on disk`}
            </p>
            {downloading && percent !== null ? (
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
                <div
                  className="h-full rounded-full bg-[#3A98FB] transition-[width] duration-200"
                  style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
                />
              </div>
            ) : null}
          </div>
        ) : null}
        {tab === "setup" ? (
          <LmStudioSetupPanel
            compact
            environmentId={effectiveEnvironmentId}
            hasProviderInstance={hasProviderInstance}
            onConfigured={async () => {
              try {
                await refresh();
                setError("");
              } catch {
                // Keep Setup tab open if LM Studio still isn't reachable.
              }
            }}
          />
        ) : null}
        {tab !== "setup" && error ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning-foreground"
          >
            <span>{error}</span>
            <Button size="xs" variant="outline" onClick={() => setTab("setup")}>
              <T>Open Setup</T>
            </Button>
          </div>
        ) : null}
        {tab === "library" ? (
          <>
            <div
              data-testid="lm-studio-idle-ttl-bar"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-background/45 px-3 py-2 text-xs"
            >
              <span className="text-muted-foreground">
                <T>Auto-unload idle after</T>
              </span>
              <div
                className="flex flex-wrap items-center gap-1"
                role="group"
                aria-label={gt`Auto-unload idle after`}
              >
                {LOCAL_IDLE_TTL_PRESETS.map((preset) => {
                  const selectedPreset = idleTtlSeconds === preset.seconds;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      aria-pressed={selectedPreset}
                      onClick={() => setIdleTtlSeconds(preset.seconds)}
                      className={
                        selectedPreset
                          ? "cursor-pointer rounded-full border border-primary/55 bg-primary/18 px-2.5 py-0.5 text-2xs font-medium text-foreground"
                          : "cursor-pointer rounded-full border border-transparent bg-foreground/5 px-2.5 py-0.5 text-2xs font-medium text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                      }
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                event.stopPropagation();
                startDownload(modelInput.trim());
              }}
            >
              <label className="flex min-w-44 flex-1 flex-col gap-2 text-xs font-medium">
                <span className="block px-0.5 text-foreground/90">
                  <T>Model ID or Hugging Face URL</T>
                </span>
                <Input
                  value={modelInput}
                  placeholder="openai/gpt-oss-20b"
                  onChange={(event) => setModelInput(event.currentTarget.value)}
                />
              </label>
              <Button type="submit" disabled={!modelInput.trim() || downloading || busy !== ""}>
                <DownloadIcon aria-hidden className="size-4" />
                <T>Download</T>
              </Button>
            </form>
            <Input
              ref={searchInputRef}
              aria-label={gt`Filter downloaded models`}
              placeholder={gt`Filter downloaded models`}
              value={filter}
              onChange={(event) => setFilter(event.currentTarget.value)}
            />
            {visibleModels?.length === 0 ? (
              <p className="py-2 text-xs text-muted-foreground">
                <T>
                  No matching models. Download one in LM Studio or the Discover tab, then click
                  Refresh.
                </T>
              </p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
              <ul className="space-y-1">
                {visibleModels?.map((model) => {
                  const rating = modelMemoryEstimate(model.size_bytes, inventory?.ramBytes ?? 0);
                  const isActiveModel = activeKey !== undefined && model.key === activeKey;
                  const isLoadingThisModel = busy === model.key;
                  const details = [
                    model.format?.toUpperCase(),
                    model.quantization?.name,
                    formatBytes(model.size_bytes),
                    isLoadingThisModel
                      ? gt`Loading…`
                      : model.loaded_instances?.length
                        ? gt`Loaded`
                        : null,
                    isActiveModel ? gt`Active` : null,
                  ].filter(Boolean);
                  return (
                    <li key={model.key}>
                      <button
                        type="button"
                        className="flex w-full flex-col gap-1.5 rounded-lg border border-transparent p-2 text-start hover:bg-muted aria-pressed:border-border aria-pressed:bg-primary/10"
                        aria-pressed={selected?.key === model.key}
                        onClick={() => setSelectedKey(model.key)}
                      >
                        <span className="flex w-full items-start gap-2">
                          <span className="min-w-0 flex-1">
                            <span className="block break-words text-xs font-medium">
                              {model.display_name}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {details.join(" · ")}
                            </span>
                          </span>
                          {rating ? <ModelLoadBadge score={rating.score} /> : null}
                        </span>
                        {isLoadingThisModel ? (
                          <span
                            role="progressbar"
                            aria-label={gt`Loading local model`}
                            className="relative block h-[3px] w-full overflow-hidden rounded-full bg-foreground/10"
                          >
                            <span className="m3-local-progress-bar block h-full w-1/2 rounded-full bg-[#3A98FB]" />
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {selected ? (
                <LocalModelDetails
                  key={selected.key}
                  model={selected}
                  ramBytes={inventory?.ramBytes}
                  isActive={activeKey !== undefined && selected.key === activeKey}
                  hasProviderInstance={hasProviderInstance}
                  onOpenSetup={() => setTab("setup")}
                  request={requestModels}
                  busy={busy !== ""}
                  loadingThisModel={busy === selected.key}
                  run={run}
                  onRefresh={refresh}
                  onUse={() => {
                    syncProviderInventory();
                    if (!onUseModel(selected.key)) {
                      setError(
                        gt`LM Studio isn't connected as an M3 provider yet. Open Setup to auto-configure it.`,
                      );
                    }
                  }}
                />
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </SettingsSection>
  );
}
