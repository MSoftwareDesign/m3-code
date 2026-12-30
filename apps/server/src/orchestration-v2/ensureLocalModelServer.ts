import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Effect from "effect/Effect";

const runLocalCommand = NodeUtil.promisify(NodeChildProcess.execFile);

export const DEFAULT_LOCAL_IDLE_TTL_SECONDS = 1800;
const LM_STUDIO_BASE_URL = "http://127.0.0.1:1234";
const WARM_MODEL_CACHE_TTL_MS = 15_000;
let lastConfirmedWarmModel: { readonly key: string; readonly confirmedAt: number } | null = null;

function isExecutable(filePath: string): boolean {
  try {
    NodeFS.accessSync(filePath, NodeFS.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveLmsExecutable(home = NodeOS.homedir()): string {
  const candidates = [
    NodePath.join(home, ".lmstudio", "bin", "lms"),
    "/Applications/LM Studio.app/Contents/Resources/app/.webpack/lms",
    NodePath.join(
      home,
      "Applications",
      "LM Studio.app",
      "Contents",
      "Resources",
      "app",
      ".webpack",
      "lms",
    ),
  ];
  return candidates.find(isExecutable) ?? candidates[0]!;
}

export function safeLocalContextCapForHost(
  ramBytes = NodeOS.totalmem(),
  modelMaxContext?: number | null,
): number {
  const GiB = 1024 ** 3;
  const ramCap = ramBytes < 16 * GiB ? 16_384 : ramBytes < 24 * GiB ? 32_768 : 65_536;
  if (
    typeof modelMaxContext === "number" &&
    Number.isFinite(modelMaxContext) &&
    modelMaxContext > 0
  ) {
    return Math.min(ramCap, modelMaxContext);
  }
  return ramCap;
}

export function recommendedContextForLocalModel(input: {
  readonly ramBytes?: number;
  readonly modelSizeBytes?: number | null;
  readonly modelMaxContext?: number | null;
}): number {
  const GiB = 1024 ** 3;
  const ramBytes = input.ramBytes ?? NodeOS.totalmem();
  const cap = safeLocalContextCapForHost(ramBytes, input.modelMaxContext);
  let target = ramBytes < 16 * GiB ? 16_384 : ramBytes < 48 * GiB ? 32_768 : 65_536;
  if (
    typeof input.modelSizeBytes === "number" &&
    Number.isFinite(input.modelSizeBytes) &&
    input.modelSizeBytes > 0 &&
    input.modelSizeBytes > ramBytes * 0.55 &&
    target > 32_768
  ) {
    target = 32_768;
  }
  return Math.min(target, cap);
}

export interface LmStudioApiModel {
  readonly key?: string;
  readonly type?: string;
  readonly size_bytes?: number;
  readonly max_context_length?: number | null;
  readonly loaded_instances?: ReadonlyArray<{ readonly id?: string }>;
}

/**
 * Returns loaded instance IDs belonging to any OTHER LLM so they can be unloaded
 * before loading the requested model (avoiding unified GPU memory contention).
 */
export function findOtherLoadedLlmInstanceIds(
  models: ReadonlyArray<LmStudioApiModel>,
  targetModelKey: string,
): ReadonlyArray<string> {
  const targetLower = targetModelKey.trim().toLowerCase();
  const ids: string[] = [];
  for (const entry of models) {
    if (entry.type !== "llm") continue;
    if (typeof entry.key === "string" && entry.key.trim().toLowerCase() === targetLower) {
      continue;
    }
    for (const instance of entry.loaded_instances ?? []) {
      if (typeof instance.id === "string" && instance.id.trim().length > 0) {
        ids.push(instance.id);
      }
    }
  }
  return ids;
}

/**
 * Builds `lms load` arguments with `--gpu max` (100% Apple Silicon GPU offload),
 * RAM-safe context window, and idle auto-unload TTL.
 */
export function buildLmsLoadArgs(input: {
  readonly modelKey: string;
  readonly contextLength?: number | null;
  readonly ttlSeconds?: number | null;
}): ReadonlyArray<string> {
  const args = ["load", input.modelKey, "-y", "--gpu", "max"];
  if (
    typeof input.contextLength === "number" &&
    Number.isInteger(input.contextLength) &&
    input.contextLength > 0
  ) {
    args.push("--context-length", String(input.contextLength));
  }
  if (
    typeof input.ttlSeconds === "number" &&
    Number.isInteger(input.ttlSeconds) &&
    input.ttlSeconds >= 60
  ) {
    args.push("--ttl", String(input.ttlSeconds));
  }
  return args;
}

async function unloadLmStudioInstances(instanceIds: ReadonlyArray<string>): Promise<void> {
  for (const instanceId of instanceIds) {
    try {
      const response = await fetch(`${LM_STUDIO_BASE_URL}/api/v1/models/unload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instance_id: instanceId }),
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      });
      await response.body?.cancel();
    } catch {
      // Best-effort unload; continue loading the target model.
    }
  }
}

async function fetchLmStudioModels(): Promise<ReadonlyArray<LmStudioApiModel> | null> {
  try {
    const response = await fetch(`${LM_STUDIO_BASE_URL}/api/v1/models`, {
      signal: AbortSignal.timeout(1_500),
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const payload = (await response.json()) as {
      readonly models?: ReadonlyArray<LmStudioApiModel>;
    };
    return Array.isArray(payload.models) ? payload.models : [];
  } catch {
    return null;
  }
}

async function ensureLmStudioListening(): Promise<ReadonlyArray<LmStudioApiModel> | null> {
  const existing = await fetchLmStudioModels();
  if (existing !== null) return existing;
  const lms = resolveLmsExecutable();
  await runLocalCommand(lms, ["daemon", "up"], { timeout: 25_000 });
  await runLocalCommand(lms, ["server", "start", "--bind", "127.0.0.1", "--port", "1234"], {
    timeout: 15_000,
  });
  return await fetchLmStudioModels();
}

/**
 * Ensures LM Studio's local HTTP server is listening on 127.0.0.1:1234 before
 * starting a run backed by a local LM Studio model.
 */
export const ensureLocalModelServer = Effect.tryPromise(async () => {
  await ensureLmStudioListening();
});

/**
 * Ensures LM Studio's server is running, unloads any other resident LLMs so only
 * one large model occupies unified GPU memory, and pre-loads the requested model
 * with `--gpu max`, a RAM-safe context window, and an idle auto-unload TTL.
 */
export function ensureLocalModelReady(modelSlug?: string | null) {
  return Effect.tryPromise(async () => {
    if (!modelSlug) {
      await ensureLmStudioListening();
      return;
    }
    const trimmed = modelSlug.trim();
    const modelKey = trimmed.startsWith("lmstudio/") ? trimmed.slice("lmstudio/".length) : trimmed;
    if (!modelKey) return;
    if (
      lastConfirmedWarmModel &&
      lastConfirmedWarmModel.key === modelKey.toLowerCase() &&
      Date.now() - lastConfirmedWarmModel.confirmedAt < WARM_MODEL_CACHE_TTL_MS
    ) {
      return;
    }

    const models = await ensureLmStudioListening();
    if (!models) return;

    const match = models.find(
      (entry) =>
        entry.type === "llm" &&
        typeof entry.key === "string" &&
        entry.key.toLowerCase() === modelKey.toLowerCase(),
    );
    if (!match?.key) return;

    const otherInstanceIds = findOtherLoadedLlmInstanceIds(models, match.key);
    if (otherInstanceIds.length > 0) {
      await unloadLmStudioInstances(otherInstanceIds);
    }

    if ((match.loaded_instances?.length ?? 0) > 0) {
      lastConfirmedWarmModel = { key: modelKey.toLowerCase(), confirmedAt: Date.now() };
      return;
    }

    const contextLength = recommendedContextForLocalModel({
      ramBytes: NodeOS.totalmem(),
      modelSizeBytes: match.size_bytes ?? null,
      modelMaxContext: match.max_context_length ?? null,
    });
    try {
      const lms = resolveLmsExecutable();
      const args = buildLmsLoadArgs({
        modelKey: match.key,
        contextLength,
        ttlSeconds: DEFAULT_LOCAL_IDLE_TTL_SECONDS,
      });
      await runLocalCommand(lms, [...args], { timeout: 120_000 });
      return;
    } catch {
      // Fall back to REST API without `ttl` (REST rejects unknown `ttl` field).
    }
    const response = await fetch(`${LM_STUDIO_BASE_URL}/api/v1/models/load`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: match.key,
        context_length: contextLength,
      }),
      signal: AbortSignal.timeout(90_000),
      redirect: "error",
    });
    await response.body?.cancel();
  });
}
