import { CheckIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import type { LocalModel, requestModels } from "./LocalModelLibrary";
import {
  LOCAL_CONTEXT_PRESETS,
  LOCAL_IDLE_TTL_PRESETS,
  formatCompactBytes,
  formatCompactTokens,
  resolveInitialContextPreset,
  safeLocalContextCap,
} from "./localModelRuntime.logic";
import { useLocalModelRuntimeStore } from "../../localModelRuntimeStore";

export function LocalModelDetails({
  model,
  ramBytes,
  isActive = false,
  hasProviderInstance = true,
  onOpenSetup,
  request,
  busy,
  loadingThisModel = false,
  run,
  onRefresh,
  onUse,
}: {
  model: LocalModel;
  ramBytes?: number | undefined;
  isActive?: boolean;
  hasProviderInstance?: boolean;
  onOpenSetup?: () => void;
  request: typeof requestModels;
  busy: boolean;
  loadingThisModel?: boolean;
  run: (action: string, apply: () => Promise<void>) => Promise<void>;
  onRefresh: () => Promise<void>;
  onUse: () => void;
}) {
  const gt = useGT();
  const instances = model.loaded_instances ?? [];
  const isLoaded = instances.length > 0;
  const safeCap = safeLocalContextCap(ramBytes, model.max_context_length);
  const [contextLength, setContextLength] = useState<number>(() =>
    resolveInitialContextPreset(ramBytes, model.max_context_length),
  );
  const idleTtlSeconds = useLocalModelRuntimeStore((state) => state.idleTtlSeconds);
  const setIdleTtlSeconds = useLocalModelRuntimeStore((state) => state.setIdleTtlSeconds);

  const activeContextLength = instances[0]?.config?.context_length;
  const memoryFootprint = formatCompactBytes(model.size_bytes);
  const metadata = [
    [gt`Model ID`, model.key],
    [gt`Parameters`, model.params_string],
    [gt`Architecture`, model.architecture],
    [
      gt`Loaded context`,
      typeof activeContextLength === "number" && activeContextLength > 0
        ? `${formatCompactTokens(activeContextLength)} ctx (${activeContextLength.toLocaleString()} tokens)`
        : undefined,
    ],
    [gt`Memory`, memoryFootprint ?? undefined],
    [gt`Max context`, model.max_context_length?.toLocaleString()],
  ];

  const handleUseInThisChat = () => {
    if (!hasProviderInstance) {
      onOpenSetup?.();
      return;
    }
    if (isLoaded) {
      onUse();
      return;
    }
    void run(model.key, async () => {
      await request("/load", {
        model: model.key,
        context_length: contextLength,
        ...(idleTtlSeconds !== null ? { ttl: idleTtlSeconds } : {}),
      });
      await onRefresh();
      onUse();
    });
  };

  return (
    <article className="space-y-3 rounded-xl border border-border bg-background/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{model.display_name}</h3>
        {isActive && isLoaded ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-2xs font-medium text-emerald-400">
            <CheckIcon aria-hidden className="size-3" />
            <T>Active · Loaded</T>
          </span>
        ) : null}
      </div>
      {!isLoaded && model.type === "llm" ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1.5 text-2xs">
            <span className="block px-0.5 text-muted-foreground">{gt`Context`}</span>
            <Select
              value={String(contextLength)}
              disabled={busy}
              onValueChange={(value) => {
                const parsed = Number(value);
                if (Number.isInteger(parsed) && parsed > 0) setContextLength(parsed);
              }}
            >
              <SelectTrigger size="sm" className="w-24" aria-label={gt`Context length`}>
                <SelectValue>
                  {(value: string | null) =>
                    value ? formatCompactTokens(Number(value)) : undefined
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="start" alignItemWithTrigger={false}>
                {LOCAL_CONTEXT_PRESETS.map((preset) => (
                  <SelectItem
                    hideIndicator
                    key={preset}
                    value={String(preset)}
                    disabled={preset > safeCap}
                  >
                    {formatCompactTokens(preset)}
                    {preset > safeCap ? gt` (over RAM cap)` : ""}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </label>
          <label className="flex flex-col gap-1.5 text-2xs">
            <span className="block px-0.5 text-muted-foreground">{gt`Auto-unload idle`}</span>
            <Select
              value={idleTtlSeconds === null ? "never" : String(idleTtlSeconds)}
              disabled={busy}
              onValueChange={(value) => {
                if (value === "never") setIdleTtlSeconds(null);
                else {
                  const parsed = Number(value);
                  if (Number.isInteger(parsed) && parsed >= 60) setIdleTtlSeconds(parsed);
                }
              }}
            >
              <SelectTrigger size="sm" className="w-24" aria-label={gt`Auto-unload idle`}>
                <SelectValue>
                  {(value: string | null) =>
                    value === "never"
                      ? gt`Never`
                      : LOCAL_IDLE_TTL_PRESETS.find((preset) => String(preset.seconds) === value)
                          ?.label
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="start" alignItemWithTrigger={false}>
                {LOCAL_IDLE_TTL_PRESETS.map((preset) => (
                  <SelectItem
                    hideIndicator
                    key={preset.label}
                    value={preset.seconds === null ? "never" : String(preset.seconds)}
                  >
                    {preset.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </label>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        {model.type === "llm" ? (
          hasProviderInstance ? (
            !(isActive && isLoaded) ? (
              <Button size="sm" variant="default" disabled={busy} onClick={handleUseInThisChat}>
                {loadingThisModel ? <T>Loading into GPU…</T> : <T>Use in this chat</T>}
              </Button>
            ) : null
          ) : (
            <Button size="sm" variant="default" disabled={busy} onClick={onOpenSetup}>
              <T>Connect LM Studio to use</T>
            </Button>
          )
        ) : null}
      </div>
      {loadingThisModel ? (
        <div className="space-y-1">
          <div
            role="progressbar"
            aria-label={gt`Loading model into GPU memory`}
            className="relative h-1.5 w-full overflow-hidden rounded-full bg-foreground/10"
          >
            <div className="m3-local-progress-bar h-full w-1/2 rounded-full bg-[#3A98FB]" />
          </div>
          <p className="text-2xs text-muted-foreground">
            <T>Swapping any previous local model and loading 100% onto GPU…</T>
          </p>
        </div>
      ) : null}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        {metadata
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-all">{value}</dd>
            </div>
          ))}
      </dl>
      {instances.length ? (
        <ul className="space-y-1">
          {instances.map((instance) => {
            const context = instance.config?.context_length?.toLocaleString();
            return (
              <li
                key={instance.id}
                className="flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span className="break-all">
                  {context ? gt`Loaded · ${{ context }} tokens` : gt`Loaded`}
                  {instances.length > 1 ? ` · ${instance.id}` : null}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void run(instance.id, async () => {
                      await request("/unload", { instance_id: instance.id });
                      await onRefresh();
                    })
                  }
                >
                  <T>Unload</T>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground">
        <T>
          M3 starts LM Studio automatically, unloads previous local models before swapping, and
          loads 100% onto GPU with a RAM-safe context window.
        </T>
      </p>
    </article>
  );
}
