import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Effect from "effect/Effect";

const runLocalCommand = NodeUtil.promisify(NodeChildProcess.execFile);

export const DEFAULT_LOCAL_IDLE_TTL_SECONDS = 1800;
const LM_STUDIO_BASE_URL = "http://127.0.0.1:1234";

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

interface LmStudioApiModel {
  readonly key?: string;
  readonly type?: string;
  readonly size_bytes?: number;
  readonly max_context_length?: number | null;
  readonly loaded_instances?: ReadonlyArray<{ readonly id?: string }>;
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
 * Ensures LM Studio's server is running AND pre-loads the requested model with
 * a RAM-safe context window and idle auto-unload TTL if it is not already loaded.
 */
export function ensureLocalModelReady(modelSlug?: string | null) {
  return Effect.tryPromise(async () => {
    const models = await ensureLmStudioListening();
    if (!models || !modelSlug) return;
    const trimmed = modelSlug.trim();
    const modelKey = trimmed.startsWith("lmstudio/") ? trimmed.slice("lmstudio/".length) : trimmed;
    if (!modelKey) return;

    const match = models.find(
      (entry) =>
        entry.type === "llm" &&
        typeof entry.key === "string" &&
        entry.key.toLowerCase() === modelKey.toLowerCase(),
    );
    if (!match?.key) return;
    if ((match.loaded_instances?.length ?? 0) > 0) return;

    const contextLength = recommendedContextForLocalModel({
      ramBytes: NodeOS.totalmem(),
      modelSizeBytes: match.size_bytes ?? null,
      modelMaxContext: match.max_context_length ?? null,
    });
    const response = await fetch(`${LM_STUDIO_BASE_URL}/api/v1/models/load`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: match.key,
        context_length: contextLength,
        ttl: DEFAULT_LOCAL_IDLE_TTL_SECONDS,
      }),
      signal: AbortSignal.timeout(90_000),
      redirect: "error",
    });
    await response.body?.cancel();
  });
}
