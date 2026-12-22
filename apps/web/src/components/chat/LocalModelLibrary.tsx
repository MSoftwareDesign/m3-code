import { ProviderInstanceId } from "@t3tools/contracts";
import { DownloadIcon, HardDriveIcon, RefreshCwIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useCallback, useEffect, useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SettingsSection } from "../settings/settingsLayout";
import { LocalModelChat } from "./LocalModelChat";
import { LocalModelDetails } from "./LocalModelDetails";
import { ModelLoadBadge } from "./ModelLoadBadge";
import { modelMemoryEstimate } from "./localModelCatalog.logic";
import { LocalModelCatalog } from "./LocalModelCatalog";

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
  searchInputRef,
}: {
  onUseModel: (key: string) => boolean;
  searchInputRef?: React.RefObject<HTMLInputElement | null> | undefined;
}) {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const syncProviderInventory = useCallback(() => {
    if (!primaryEnvironmentId) return;
    void refreshProviders({
      environmentId: primaryEnvironmentId,
      input: { instanceId: ProviderInstanceId.make("opencode_lm_studio"), fresh: true },
    });
  }, [primaryEnvironmentId, refreshProviders]);
  const [tab, setTab] = useState<"discover" | "library" | "chat">("library");
  const [inventory, setInventory] = useState<ModelInventory | null>(null);
  const [selectedKey, setSelectedKey] = useState("");
  const [filter, setFilter] = useState("");
  const [modelInput, setModelInput] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [download, setDownload] = useState<DownloadStatus | null>(null);
  const [downloadName, setDownloadName] = useState("");
  const jobId = download?.job_id;
  const downloading = download?.status === "downloading" || download?.status === "paused";
  const unavailable = gt`Could not reach LM Studio on this Mac.`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize the model inventory with the local service when the panel opens
  useEffect(() => {
    const controller = new AbortController();
    void listModels(controller.signal).then(setInventory, () => {
      if (!controller.signal.aborted) setError(unavailable);
    });
    return () => controller.abort();
  }, [unavailable]);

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
  }, [jobId, downloading, unavailable]);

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
    syncProviderInventory();
  };
  const visibleModels = inventory?.models.filter((model) =>
    `${model.display_name} ${model.key}`.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const selected = visibleModels?.find((model) => model.key === selectedKey) ?? visibleModels?.[0];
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

  return (
    <SettingsSection
      className="pt-2"
      title={gt`LM Studio`}
      icon={<HardDriveIcon aria-hidden className="size-4 text-primary" />}
      description={<T>Discover and run models on this Mac.</T>}
      headerAction={
        <Button
          variant="outline"
          size="sm"
          disabled={busy !== ""}
          onClick={() => void run("refresh", refresh)}
        >
          <RefreshCwIcon aria-hidden className="size-3.5" />
          <T>Refresh</T>
        </Button>
      }
    >
      <div className="mx-4 flex gap-2 border-b border-border/70 py-3 sm:mx-5">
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
          variant={tab === "chat" ? "secondary" : "ghost"}
          aria-pressed={tab === "chat"}
          onClick={() => setTab("chat")}
        >
          <T>Local chat</T>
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
              <progress className="mt-1 h-1.5 w-full accent-primary" max={100} value={percent} />
            ) : null}
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-error">
            {error}
          </p>
        ) : null}
        {tab === "chat" ? <LocalModelChat models={inventory?.models ?? []} /> : null}
        {tab === "library" ? (
          <>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                event.stopPropagation();
                startDownload(modelInput.trim());
              }}
            >
              <label className="min-w-44 flex-1 space-y-1.5 text-xs font-medium">
                <span>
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
                <T>No matching models.</T>
              </p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
              <ul className="space-y-1">
                {visibleModels?.map((model) => {
                  const rating = modelMemoryEstimate(model.size_bytes, inventory?.ramBytes ?? 0);
                  const details = [
                    model.type === "embedding" ? gt`Embedding` : model.format?.toUpperCase(),
                    model.quantization?.name,
                    formatBytes(model.size_bytes),
                    model.loaded_instances?.length ? gt`Loaded` : null,
                  ].filter(Boolean);
                  return (
                    <li key={model.key}>
                      <button
                        type="button"
                        className="flex w-full items-start gap-2 rounded-lg border border-transparent p-2 text-start hover:bg-muted aria-pressed:border-border aria-pressed:bg-primary/10"
                        aria-pressed={selected?.key === model.key}
                        onClick={() => setSelectedKey(model.key)}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-xs font-medium">
                            {model.display_name}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {details.join(" · ")}
                          </span>
                        </span>
                        {rating ? <ModelLoadBadge score={rating.score} /> : null}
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
                  request={requestModels}
                  busy={busy !== ""}
                  run={run}
                  onRefresh={refresh}
                  onUse={() => {
                    if (!onUseModel(selected.key))
                      setError(
                        gt`This model is not ready in the picker yet. Refresh the provider catalog and try again.`,
                      );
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
