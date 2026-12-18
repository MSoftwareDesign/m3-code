import { T, useGT } from "gt-react";

import { Button } from "../ui/button";
import type { LocalModel, requestModels } from "./LocalModelLibrary";

export function LocalModelDetails({
  model,
  request,
  busy,
  run,
  onRefresh,
  onUse,
}: {
  model: LocalModel;
  request: typeof requestModels;
  busy: boolean;
  run: (action: string, apply: () => Promise<void>) => Promise<void>;
  onRefresh: () => Promise<void>;
  onUse: () => void;
}) {
  const gt = useGT();
  const instances = model.loaded_instances ?? [];
  const capability = model.capabilities;
  const metadata = [
    [gt`Model ID`, model.key],
    [gt`Type`, model.type === "embedding" ? gt`Embedding model` : model.type.toUpperCase()],
    [gt`Parameters`, model.params_string],
    [gt`Architecture`, model.architecture],
    [gt`Max context`, model.max_context_length?.toLocaleString()],
    [
      gt`Capabilities`,
      [
        capability?.vision ? gt`Vision` : null,
        capability?.trained_for_tool_use ? gt`Tools` : null,
        capability?.reasoning ? gt`Reasoning` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    ],
  ];
  return (
    <article className="space-y-3 rounded-xl border border-border bg-background/50 p-3">
      <h3 className="text-sm font-medium">{model.display_name}</h3>
      <div className="flex flex-wrap gap-1.5">
        {instances.length === 0 ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(model.key, async () => {
                await request("/load", { model: model.key });
                await onRefresh();
              })
            }
          >
            <T>Load model</T>
          </Button>
        ) : null}
        {model.type === "llm" ? (
          <Button size="sm" variant="secondary" disabled={busy} onClick={onUse}>
            <T>Use in T3 agent</T>
          </Button>
        ) : null}
      </div>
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
        <T>Use the LM Studio app to set context length, GPU offload, and inference defaults.</T>
      </p>
    </article>
  );
}
