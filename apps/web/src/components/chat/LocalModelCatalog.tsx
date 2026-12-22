import { ChevronRightIcon, DownloadIcon, SearchIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { ModelLoadBadge } from "./ModelLoadBadge";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState, type RefObject } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import type { requestModels as requestLocalModels } from "./LocalModelLibrary";

import {
  groupCatalogModels,
  modelMemoryEstimate,
  catalogModelParameters,
  type CatalogModel,
  catalogFunction,
  catalogFunctions,
  catalogPublisher,
  type CatalogFunction,
} from "./localModelCatalog.logic";

const catalogSortSchema = Schema.Literals(["fit", "name", "function"]);

const publisherIcons = import.meta.glob<string>("./model-publisher-icons/*.{png,svg}", {
  eager: true,
  import: "default",
  query: "?url",
});

const pipelineByFunction: Partial<Record<CatalogFunction, string>> = {
  chat: "text-generation",
  transcription: "automatic-speech-recognition",
  speech: "text-to-speech",
  translation: "translation",
  vision: "image-text-to-text",
  embedding: "feature-extraction",
};

interface CatalogResult {
  models: CatalogModel[];
  ramBytes: number;
  nextCursor?: string | null;
  supportsMlx?: boolean;
}

interface Variant {
  name: string;
  bytes: number;
}

export function LocalModelCatalog({
  requestModels,
  downloadBlocked,
  onDownload,
  searchInputRef,
}: {
  requestModels: typeof requestLocalModels;
  downloadBlocked: boolean;
  onDownload: (model: string, quantization?: string) => void;
  searchInputRef?: RefObject<HTMLInputElement | null> | undefined;
}) {
  const gt = useGT();
  const [sort, setSort] = useLocalStorage("t3code:local-catalog-sort", "fit", catalogSortSchema);
  const [functionality, setFunctionality] = useState<CatalogFunction | "all">("all");
  const catalogGeneration = useRef(0);
  const [expandedCatalogs, setExpandedCatalogs] = useState<Record<string, CatalogModel[]>>({});
  const [query, setQuery] = useState("");
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [search, setSearch] = useState<{ text: string; format: "gguf" | "mlx" }>({
    text: "",
    format: "gguf",
  });
  const [folderOverrides, setFolderOverrides] = useState<Record<string, boolean>>({});
  const [loadingMore, setLoadingMore] = useState(false);
  const [result, setResult] = useState<CatalogResult | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [variation, setVariation] = useState<{
    id: string;
    format: string;
    variants: Variant[];
  } | null>(null);
  const [chosenVariant, setChosenVariant] = useState("");
  const [error, setError] = useState("");
  const [variantError, setVariantError] = useState("");
  const searching = search.text.length > 0;
  const catalogPath = `/catalog?search=${encodeURIComponent(search.text)}&format=${search.format}${functionality !== "all" && pipelineByFunction[functionality] ? `&task=${pipelineByFunction[functionality]}` : ""}`;
  const visibleModels = result
    ? [
        ...new Map(
          [...result.models, ...Object.values(expandedCatalogs).flat()].map((model) => [
            model.id,
            model,
          ]),
        ).values(),
      ].filter(
        (model) => functionality === "all" || catalogFunctions(model).includes(functionality),
      )
    : [];
  const groups = result
    ? groupCatalogModels(visibleModels, { sort, searching, ramBytes: result.ramBytes })
    : [];
  const selected =
    visibleModels.find((model) => model.id === selectedId) ?? groups[0]?.models[0]?.model;
  const repoId = selected?.id;
  const variants =
    variation?.id === repoId && variation?.format === search.format
      ? variation?.variants
      : undefined;
  const selectedGroup = groups.find((group) =>
    group.models.some(({ model }) => model.id === repoId),
  );
  const variant =
    variants?.find((item) => item.name === chosenVariant) ??
    variants?.find((item) => item.name === "Q4_K_M") ??
    variants?.[0];
  const loadError = gt`Could not load the Hugging Face catalog.`;
  const fileError = gt`Could not load this model's download options.`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch the catalog for the submitted search
  useEffect(() => {
    const controller = new AbortController();
    void requestModels<CatalogResult>(
      `${catalogPath}&revision=${catalogRevision}`,
      undefined,
      controller.signal,
    ).then(setResult, () => {
      if (!controller.signal.aborted) setError(loadError);
    });
    return () => controller.abort();
  }, [requestModels, catalogPath, catalogRevision, loadError]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch concrete download weights for the selected repository
  useEffect(() => {
    if (!repoId) return;
    const controller = new AbortController();
    void requestModels<{ variants: Variant[] }>(
      `/catalog/${repoId.split("/").map(encodeURIComponent).join("/")}?format=${search.format}`,
      undefined,
      controller.signal,
    ).then(
      ({ variants }) => setVariation({ id: repoId, format: search.format, variants }),
      () => {
        if (!controller.signal.aborted) setVariantError(fileError);
      },
    );
    return () => controller.abort();
  }, [requestModels, repoId, fileError, search.format]);

  const label = selected?.id.split("/")[1];
  const advertisedSize = selected ? catalogModelParameters(selected)?.label : undefined;
  const load = variant && result ? modelMemoryEstimate(variant.bytes, result.ramBytes) : null;
  const submitSearch = (format = search.format) => {
    setResult(null);
    setCatalogRevision((revision) => revision + 1);
    setFolderOverrides({});
    catalogGeneration.current++;
    setExpandedCatalogs({});
    setError("");
    setVariantError("");
    setChosenVariant("");
    setSelectedId("");
    setSearch({ text: query.trim(), format });
  };
  const loadMore = async () => {
    if (!result?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const next = await requestModels<CatalogResult>(
        `${catalogPath}&cursor=${encodeURIComponent(result.nextCursor)}`,
      );
      setResult((current) => {
        if (current !== result) return current;
        const models = new Map(
          [...current.models, ...next.models].map((model) => [model.id, model]),
        );
        return { ...next, models: [...models.values()] };
      });
    } catch {
      setError(loadError);
    } finally {
      setLoadingMore(false);
    }
  };
  // Folder expansion searches the broader Hub for that company. A sort never changes membership.
  const expandPublisher = async (name: string) => {
    if (searching || expandedCatalogs[name] || !result) return;
    const family = name === "Alibaba · Qwen" ? "qwen" : name === "Google" ? "gemma" : name;
    const path = catalogPath.replace("search=&", `search=${encodeURIComponent(family)}&`);
    const generation = catalogGeneration.current;
    try {
      const page = await requestModels<CatalogResult>(path);
      if (catalogGeneration.current === generation) {
        setExpandedCatalogs((current) => ({
          ...current,
          [name]: page.models.filter((model) => catalogPublisher(model).name === name),
        }));
      }
    } catch {
      // This folder still contains the initial catalog entries.
    }
  };
  const functions = {
    coding: gt`Coding`,
    reasoning: gt`Reasoning`,
    vision: gt`Vision`,
    tools: gt`Tool use`,
    chat: gt`Chat`,
    transcription: gt`Voice transcription`,
    speech: gt`Speech generation`,
    translation: gt`Translation`,
    embedding: gt`Embeddings`,
    other: gt`Other`,
  };
  const task = selected?.task?.replaceAll("-", " ");
  const capabilities = [
    selected?.tags?.includes("image-text-to-text") ? gt`Vision` : null,
    selected?.tags?.includes("tool-calling") ? gt`Tool calling` : null,
    selected?.tags?.includes("reasoning") ? gt`Reasoning` : null,
  ].filter((capability) => capability !== null);

  return (
    <div className="mx-4 space-y-3 pt-2 sm:mx-5">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          submitSearch();
        }}
      >
        <Input
          ref={searchInputRef}
          aria-label={gt`Search Hugging Face models`}
          placeholder={gt`Search by model or publisher…`}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <Button type="submit" variant="secondary">
          <SearchIcon aria-hidden className="size-4" />
          <T>Search</T>
        </Button>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1.5" aria-label={gt`Model format`}>
          {(["gguf", "mlx"] as const)
            .filter(
              (format) => format === "gguf" || (result?.supportsMlx ?? search.format === "mlx"),
            )
            .map((format) => (
              <Button
                key={format}
                size="sm"
                variant={search.format === format ? "secondary" : "ghost"}
                aria-pressed={search.format === format}
                onClick={() => submitSearch(format)}
              >
                {format.toUpperCase()}
              </Button>
            ))}
        </div>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <T>Sort by</T>
          <select
            className="rounded-md border border-border bg-background px-2 py-1.5 text-foreground"
            value={sort}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value === "fit" || value === "name" || value === "function") setSort(value);
            }}
          >
            <option value="fit">{searching ? gt`Best match` : gt`Best fit for this Mac`}</option>
            <option value="name">{gt`A–Z`}</option>
            <option value="function">{gt`Functionality`}</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <T>Function</T>
          <select
            className="rounded-md border border-border bg-background px-2 py-1.5 text-foreground"
            value={functionality}
            onChange={(event) => {
              const value = event.currentTarget.value as typeof functionality;
              if (value === functionality) return;
              setFunctionality(value);
              submitSearch();
            }}
          >
            <option value="all">{gt`All functions`}</option>
            {Object.entries(functions).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {result ? (
          <p className="text-xs text-muted-foreground">
            <T>Memory load · 1 light · 10 near the limit · 11+ over budget</T>
          </p>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      ) : null}
      {!result && !error ? (
        <p role="status" className="text-xs text-muted-foreground">
          <T>Finding models…</T>
        </p>
      ) : null}
      {result && visibleModels.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No matching models on this page.</T>
        </p>
      ) : null}
      {result ? (
        <div className="grid gap-3 sm:grid-cols-[minmax(11rem,1fr)_minmax(0,1.5fr)]">
          <div
            aria-label={gt`Catalog results`}
            className="max-h-72 space-y-2 overflow-y-auto rounded-2xl border border-border bg-card/55 p-2"
          >
            {groups.map(({ publisher, models }) => {
              const expanded =
                folderOverrides[publisher.name] ??
                (searching && selectedGroup?.publisher.name === publisher.name);
              const icon = publisher.icon
                ? (publisherIcons[`./model-publisher-icons/${publisher.icon}.png`] ??
                  publisherIcons[`./model-publisher-icons/${publisher.icon}.svg`])
                : undefined;
              return (
                <div
                  key={publisher.name}
                  className="rounded-xl border border-border/75 bg-background/50 shadow-sm backdrop-blur-lg"
                >
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-label={gt`${{ publisher: publisher.name }} · ${{ count: models.length }}`}
                    onClick={() => {
                      if (!expanded) void expandPublisher(publisher.name);
                      setFolderOverrides((previous) => ({
                        ...previous,
                        [publisher.name]: !expanded,
                      }));
                    }}
                    className="group flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <ChevronRightIcon
                      aria-hidden
                      className="size-3.5 shrink-0 transition-transform group-aria-[expanded=true]:rotate-90"
                    />
                    {icon ? (
                      <img src={icon} alt="" className="size-5 shrink-0 object-contain" />
                    ) : (
                      <span
                        aria-hidden
                        className="grid size-5 shrink-0 place-items-center rounded-md bg-primary/15 text-3xs font-bold text-primary"
                      >
                        {publisher.name
                          .split(/[ ._-]+/)
                          .slice(0, 2)
                          .map((word) => word[0]?.toUpperCase())
                          .join("")}
                      </span>
                    )}
                    <span className="flex-1 truncate text-xs font-semibold">{publisher.name}</span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {models.length}
                    </span>
                  </button>
                  {expanded ? (
                    <div className="space-y-0.5 px-1.5 pb-1.5">
                      {models.map(({ model, parameters, estimate }) => (
                        <button
                          key={model.id}
                          type="button"
                          aria-pressed={selected?.id === model.id}
                          onClick={() => {
                            setSelectedId(model.id);
                            setChosenVariant("");
                            setVariantError("");
                          }}
                          className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-primary/12"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium">
                              {model.id.split("/")[1]}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {model.id.split("/")[0]}
                              {parameters ? ` · ${parameters.label}` : ""}
                              {sort === "function" ? ` · ${functions[catalogFunction(model)]}` : ""}
                            </span>
                          </span>
                          {estimate ? (
                            <ModelLoadBadge score={estimate.score} estimated />
                          ) : (
                            <span
                              aria-label={gt`Size unavailable · select for download sizes`}
                              className="shrink-0 px-1.5 text-xs text-muted-foreground"
                            >
                              ?
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
            <p className="px-2 py-1 text-xs text-muted-foreground">
              {gt`${{ count: visibleModels.length }} models loaded`}
              {result.nextCursor ? gt` · More available` : null}
            </p>
            {result.nextCursor ? (
              <Button
                variant="ghost"
                size="sm"
                className="w-full"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                {loadingMore ? gt`Loading…` : gt`Load more models`}
              </Button>
            ) : null}
          </div>
          {selected ? (
            <article className="min-w-0 space-y-3 rounded-2xl border border-border bg-card/75 p-4 shadow-sm backdrop-blur-lg">
              <header>
                <h3 className="break-words text-sm font-semibold">{label}</h3>
                <a
                  className="break-all text-xs text-primary hover:underline"
                  href={`https://huggingface.co/${selected.id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {selected.id}
                </a>
              </header>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-muted-foreground">
                  <T>Format</T>
                </dt>
                <dd>{search.format.toUpperCase()}</dd>
                {advertisedSize ? (
                  <>
                    <dt className="text-muted-foreground">
                      <T>Parameters</T>
                    </dt>
                    <dd>{advertisedSize}</dd>
                  </>
                ) : null}
                {task ? (
                  <>
                    <dt className="text-muted-foreground">
                      <T>Listed task</T>
                    </dt>
                    <dd className="capitalize">{task}</dd>
                  </>
                ) : null}
                {selected.architecture ? (
                  <>
                    <dt className="text-muted-foreground">
                      <T>Architecture</T>
                    </dt>
                    <dd>{selected.architecture}</dd>
                  </>
                ) : null}
                {selected.context ? (
                  <>
                    <dt className="text-muted-foreground">
                      <T>Max context</T>
                    </dt>
                    <dd>{selected.context.toLocaleString()}</dd>
                  </>
                ) : null}
                {capabilities.length ? (
                  <>
                    <dt className="text-muted-foreground">
                      <T>Hub tags</T>
                    </dt>
                    <dd>{capabilities.join(" · ")}</dd>
                  </>
                ) : null}
              </dl>
              {variantError ? (
                <p role="alert" className="text-xs text-error">
                  {variantError}
                </p>
              ) : null}
              {variant ? (
                <>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-xs">
                    <dt className="text-muted-foreground">
                      <T>Selected variant</T>
                    </dt>
                    <dd>{variant.name}</dd>
                    <dt className="text-muted-foreground">
                      <T>Download size</T>
                    </dt>
                    <dd>{formatBytes(variant.bytes)}</dd>
                  </dl>
                  <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                    <span className="block px-0.5">
                      <T>Download variant</T>
                    </span>
                    <select
                      className="block w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                      value={variant.name}
                      onChange={(event) => setChosenVariant(event.target.value)}
                    >
                      {variants?.map((item) => (
                        <option key={item.name} value={item.name}>
                          {item.name} · {formatBytes(item.bytes)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="flex items-start gap-2">
                    {load ? <ModelLoadBadge score={load.score} /> : null}
                    <p className="text-xs text-muted-foreground">
                      {load?.fit === "oversize"
                        ? gt`Likely too large for this Mac's memory.`
                        : load?.fit === "tight"
                          ? gt`May be tight once context and other apps are included.`
                          : gt`Within the weight budget. Context and other apps also use memory.`}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={downloadBlocked}
                    onClick={() =>
                      onDownload(
                        `https://huggingface.co/${selected.id}`,
                        search.format === "gguf" ? variant.name : undefined,
                      )
                    }
                  >
                    <DownloadIcon aria-hidden className="size-3.5" />
                    <T>Download</T>
                  </Button>
                </>
              ) : !variantError ? (
                <p className="text-xs text-muted-foreground">
                  {variants
                    ? gt`No supported download variants found.`
                    : gt`Checking download options…`}
                </p>
              ) : null}
            </article>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
