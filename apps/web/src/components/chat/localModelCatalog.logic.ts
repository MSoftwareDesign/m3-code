export interface CatalogModel {
  id: string;
  task?: string;
  parameters?: number;
  architecture?: string;
  context?: number;
  tags?: string[];
}

const publishers = [
  { name: "NVIDIA", icon: "nvidia", match: /\bnvidia\b|\bnemotron/i },
  { name: "Google", icon: "google", match: /\bgoogle\b|\bgemma/i },
  { name: "Alibaba · Qwen", icon: "qwen", match: /\balibaba\b|\bqwen|\bqwq/i },
  { name: "IBM", icon: "ibm", match: /\bibm(?:-granite)?\b|\bgranite/i },
  { name: "Microsoft", icon: "microsoft", match: /\bmicrosoft\b|\bphi(?:[\d-]|\b)/i },
  { name: "Meta", icon: "meta", match: /\bmeta(?:-llama)?\b|\bllama[-_. ]?\d/i },
  { name: "Mistral AI", icon: "mistral", match: /\bmistral|\bcodestral|\bmixtral|\bmagistral/i },
  { name: "DeepSeek", icon: "deepseek", match: /\bdeepseek/i },
  { name: "OpenAI", icon: "openai", match: /\bopenai\b|\bgpt-oss/i },
  { name: "Z.ai", icon: "zai", match: /\bzai-org\b|\bglm[-_. ]?\d/i },
  { name: "Moonshot AI", icon: "kimi", match: /\bmoonshotai\b|\bkimi/i },
  { name: "MiniMax", icon: "minimax", match: /\bminimax/i },
  { name: "Baidu", icon: "baidu", match: /\bbaidu\b|\bernie/i },
  { name: "ByteDance", icon: "bytedance", match: /\bbytedance\b|\bseed-oss/i },
  { name: "Liquid AI", icon: "liquid", match: /\bliquidai\b|\blfm\d/i },
  {
    name: "Thinking Machines Lab",
    icon: "thinkingmachines",
    match: /\bthinking-?machines\b|\binkling/i,
  },
  { name: "Recursive", icon: "recursive", match: /\brecursive(?:ai|-ai|si)\b|\bflint/i },
] as const;

export function modelParametersFromName(id: string) {
  const match = id
    .split("/")
    .at(-1)
    ?.match(/(?:^|[-_.])E?(\d+(?:\.\d+)?)([BMT])(?:$|[-_.])/i);
  if (!match) return null;
  const unit = match[2]?.toUpperCase();
  return {
    label: `${match[1]}${unit}`,
    count: Number(match[1]) * (unit === "T" ? 1e12 : unit === "B" ? 1e9 : 1e6),
  };
}

export function catalogModelParameters(model: CatalogModel) {
  const count = model.parameters;
  if (count && Number.isFinite(count) && count > 0) {
    const unit = count >= 1e12 ? "T" : count >= 1e9 ? "B" : "M";
    const divisor = unit === "T" ? 1e12 : unit === "B" ? 1e9 : 1e6;
    return { count, label: `${Number((count / divisor).toPrecision(3))}${unit}` };
  }
  return modelParametersFromName(model.id);
}

export function catalogPublisher(model: CatalogModel) {
  const [owner, name] = model.id.split("/");
  const base = model.tags?.find((tag) => tag.startsWith("base_model:") && tag.includes("/"));
  return (
    publishers.find((publisher) => base && publisher.match.test(base)) ??
    publishers.find((publisher) => publisher.match.test(owner ?? "")) ??
    publishers.find((publisher) => publisher.match.test(name ?? "")) ?? {
      name: owner ?? model.id,
      icon: null,
    }
  );
}

export type CatalogSort = "fit" | "name" | "function";

export type CatalogFunction =
  | "chat"
  | "coding"
  | "reasoning"
  | "vision"
  | "tools"
  | "transcription"
  | "speech"
  | "translation"
  | "embedding"
  | "other";

export function catalogFunctions(model: CatalogModel): CatalogFunction[] {
  const tags = new Set([model.task, ...(model.tags ?? [])]);
  const capabilities: CatalogFunction[] = [];
  if (tags.has("automatic-speech-recognition") || /\bwhisper\b/i.test(model.id))
    capabilities.push("transcription");
  if (tags.has("text-to-speech") || tags.has("text-to-audio")) capabilities.push("speech");
  if (tags.has("translation")) capabilities.push("translation");
  if (tags.has("feature-extraction") || tags.has("sentence-similarity"))
    capabilities.push("embedding");
  if (tags.has("code") || /coder|codestral|starcoder/i.test(model.id)) capabilities.push("coding");
  if (tags.has("reasoning")) capabilities.push("reasoning");
  if (tags.has("image-text-to-text")) capabilities.push("vision");
  if (tags.has("tool-calling") || tags.has("function-calling")) capabilities.push("tools");
  if (tags.has("text-generation") || tags.has("conversational")) capabilities.push("chat");
  return capabilities.length ? capabilities : ["other"];
}

export function catalogFunction(model: CatalogModel) {
  return catalogFunctions(model)[0] ?? "other";
}

export function groupCatalogModels(
  models: readonly CatalogModel[],
  { sort, searching, ramBytes }: { sort: CatalogSort; searching: boolean; ramBytes: number },
) {
  const modelName = (model: CatalogModel) => model.id.split("/").at(-1) ?? model.id;
  const entries = models.map((model) => {
    const parameters = catalogModelParameters(model);
    return {
      model,
      parameters,
      estimate: parameters ? modelMemoryEstimate(parameters.count * 0.65, ramBytes) : null,
    };
  });
  type Entry = (typeof entries)[number];
  const compareName = (a: Entry, b: Entry) =>
    modelName(a.model).localeCompare(modelName(b.model), undefined, { numeric: true });
  const compareFit = (a: Entry, b: Entry) =>
    (a.estimate?.score ?? Infinity) - (b.estimate?.score ?? Infinity) ||
    (a.parameters?.count ?? Infinity) - (b.parameters?.count ?? Infinity) ||
    compareName(a, b);
  const compareFunction = (a: Entry, b: Entry) =>
    catalogFunction(a.model).localeCompare(catalogFunction(b.model));

  if (sort === "name") entries.sort(compareName);
  if (sort === "function") entries.sort((a, b) => compareFunction(a, b) || compareFit(a, b));
  if (sort === "fit" && !searching) entries.sort(compareFit);

  const groups = new Map<
    string,
    { publisher: ReturnType<typeof catalogPublisher>; models: Entry[] }
  >();
  for (const entry of entries) {
    const publisher = catalogPublisher(entry.model);
    const existing = groups.get(publisher.name);
    if (existing) existing.models.push(entry);
    else groups.set(publisher.name, { publisher, models: [entry] });
  }
  const ordered = [...groups.values()];
  if (sort === "name") ordered.sort((a, b) => a.publisher.name.localeCompare(b.publisher.name));
  return ordered;
}

export function modelMemoryEstimate(weightBytes: number, ramBytes: number) {
  if (
    !Number.isFinite(weightBytes) ||
    weightBytes <= 0 ||
    !Number.isFinite(ramBytes) ||
    ramBytes <= 0
  )
    return null;
  const share = weightBytes / (ramBytes * 0.8);
  return {
    score: Math.min(100, Math.max(1, Math.ceil(share * 10))),
    fit: share > 1 ? "oversize" : share >= 0.8 ? "tight" : "room",
  } as const;
}
