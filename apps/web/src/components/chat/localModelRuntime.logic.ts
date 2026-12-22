import type { LocalModel } from "./LocalModelLibrary";

export const LOCAL_CONTEXT_PRESETS = [16_384, 32_768, 65_536] as const;
export type LocalContextPreset = (typeof LOCAL_CONTEXT_PRESETS)[number];

export const LOCAL_IDLE_TTL_PRESETS = [
  { label: "5m", seconds: 300 },
  { label: "15m", seconds: 900 },
  { label: "30m", seconds: 1800 },
  { label: "1h", seconds: 3600 },
  { label: "Never", seconds: null },
] as const;

export const DEFAULT_LOCAL_IDLE_TTL_SECONDS = 1800;

export function isLocalProviderOrModel(
  providerInstanceId: string | null | undefined,
  model: string | null | undefined,
): boolean {
  return (
    providerInstanceId === "opencode_lm_studio" ||
    providerInstanceId === "acp_open_interpreter_lm_studio" ||
    (typeof model === "string" && model.startsWith("lmstudio/"))
  );
}

/** Strips an `lmstudio/` provider prefix to match LM Studio's native `model.key`. */
export function normalizeLmStudioModelKey(model: string | null | undefined): string | null {
  if (!model || !model.trim()) return null;
  const trimmed = model.trim();
  return trimmed.startsWith("lmstudio/") ? trimmed.slice("lmstudio/".length) : trimmed;
}

/** Safe maximum context length based on total system RAM and optional model ceiling. */
export function safeLocalContextCap(
  ramBytes: number | null | undefined,
  modelMaxContext?: number | null,
): number {
  const GiB = 1024 ** 3;
  const ramCap =
    typeof ramBytes !== "number" || !Number.isFinite(ramBytes) || ramBytes <= 0
      ? 32_768
      : ramBytes < 16 * GiB
        ? 16_384
        : ramBytes < 24 * GiB
          ? 32_768
          : 65_536;
  if (
    typeof modelMaxContext === "number" &&
    Number.isFinite(modelMaxContext) &&
    modelMaxContext > 0
  ) {
    return Math.min(ramCap, modelMaxContext);
  }
  return ramCap;
}

export function resolveInitialContextPreset(
  ramBytes: number | null | undefined,
  modelMaxContext?: number | null,
): number {
  const cap = safeLocalContextCap(ramBytes, modelMaxContext);
  for (let i = LOCAL_CONTEXT_PRESETS.length - 1; i >= 0; i -= 1) {
    const preset = LOCAL_CONTEXT_PRESETS[i]!;
    if (preset <= cap && preset <= 32_768) return preset;
  }
  return Math.min(LOCAL_CONTEXT_PRESETS[0], cap);
}

export function formatCompactTokens(tokens: number): string {
  if (tokens >= 1024 && tokens % 1024 === 0) return `${tokens / 1024}k`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`;
  return String(tokens);
}

export function formatCompactBytes(bytes: number | null | undefined): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return null;
  const GiB = 1024 ** 3;
  if (bytes >= GiB) return `${(bytes / GiB).toFixed(1)} GB`;
  const MiB = 1024 ** 2;
  return `${Math.round(bytes / MiB)} MB`;
}

export interface LocalRuntimeSnapshot {
  readonly state: "loaded" | "unloaded" | "other_loaded" | "standby";
  readonly value: string;
  readonly loadedInstanceId: string | null;
  readonly details: readonly string[];
}

export function summarizeLocalRuntime(input: {
  readonly reachable: boolean;
  readonly models: readonly LocalModel[];
  readonly ramBytes?: number | null | undefined;
  readonly selectedModel: string | null | undefined;
}): LocalRuntimeSnapshot {
  if (!input.reachable) {
    return {
      state: "standby",
      value: "Standby",
      loadedInstanceId: null,
      details: ["LM Studio server is off and starts automatically on your next message."],
    };
  }
  const targetKey = normalizeLmStudioModelKey(input.selectedModel);
  const matching =
    targetKey !== null
      ? input.models.find(
          (entry) =>
            entry.key.toLowerCase() === targetKey.toLowerCase() ||
            entry.display_name.toLowerCase() === targetKey.toLowerCase(),
        )
      : undefined;
  const matchingLoaded = matching?.loaded_instances?.[0];
  if (matching && matchingLoaded) {
    const ctx = matchingLoaded.config?.context_length;
    const parts: string[] = [];
    if (matching.params_string) parts.push(matching.params_string);
    if (typeof ctx === "number" && Number.isFinite(ctx) && ctx > 0) {
      parts.push(`${formatCompactTokens(ctx)} ctx`);
    }
    const size = formatCompactBytes(matching.size_bytes);
    if (size) parts.push(size);
    const details: string[] = [matching.display_name || matching.key];
    if (matching.quantization?.name) details.push(`Quantization: ${matching.quantization.name}`);
    if (typeof ctx === "number" && Number.isFinite(ctx)) {
      details.push(`Context: ${ctx.toLocaleString()} tokens`);
    }
    if (size) details.push(`Model size: ${size}`);
    const ram = formatCompactBytes(input.ramBytes);
    if (ram) details.push(`System RAM: ${ram}`);
    return {
      state: "loaded",
      value: parts.length > 0 ? parts.join(" · ") : "Loaded",
      loadedInstanceId: matchingLoaded.id,
      details,
    };
  }
  const otherLoadedModel = input.models.find((entry) => (entry.loaded_instances?.length ?? 0) > 0);
  if (otherLoadedModel) {
    const otherInstance = otherLoadedModel.loaded_instances![0]!;
    const ctx = otherInstance.config?.context_length;
    const details = [
      `Loaded: ${otherLoadedModel.display_name || otherLoadedModel.key}`,
      ...(typeof ctx === "number" ? [`Context: ${ctx.toLocaleString()} tokens`] : []),
      ...(matching ? [`Selected model (${matching.display_name}) loads on demand.`] : []),
    ];
    return {
      state: "other_loaded",
      value: `${otherLoadedModel.display_name || otherLoadedModel.key} loaded`,
      loadedInstanceId: otherInstance.id,
      details,
    };
  }
  if (matching) {
    const size = formatCompactBytes(matching.size_bytes);
    const details = [
      matching.display_name || matching.key,
      ...(matching.quantization?.name ? [`Quantization: ${matching.quantization.name}`] : []),
      ...(size ? [`Model size: ${size}`] : []),
      "Loads automatically when you send a message.",
    ];
    return {
      state: "unloaded",
      value: size ? `Ready · ${size}` : "Ready",
      loadedInstanceId: null,
      details,
    };
  }
  return {
    state: "standby",
    value: "Ready",
    loadedInstanceId: null,
    details: ["No local model currently loaded."],
  };
}
