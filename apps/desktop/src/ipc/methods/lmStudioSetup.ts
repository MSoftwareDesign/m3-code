import {
  LmStudioConfigureResultSchema,
  LmStudioSetupStatusSchema,
  type LmStudioConfigureResult,
  type LmStudioSetupStatus,
} from "@t3tools/contracts";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { shell } from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const runExec = NodeUtil.promisify(NodeChildProcess.execFile);

const LM_STUDIO_HOST = "127.0.0.1";
const LM_STUDIO_PORT = 1234;
const LM_STUDIO_BASE_URL = `http://${LM_STUDIO_HOST}:${LM_STUDIO_PORT}`;
export const RECOMMENDED_LM_STUDIO_IDLE_TTL_SECONDS = 1800;

export interface LmStudioHardwareProfile {
  readonly ramBytes: number;
  readonly ramGb: number;
  readonly chipLabel: string;
  readonly supportsMlx: boolean;
  readonly recommendedContextLength: number;
  readonly recommendedIdleTtlSeconds: number;
  readonly recommendedModelTier: string;
}

export function recommendLmStudioProfile(input?: {
  readonly ramBytes?: number;
  readonly chipLabel?: string;
  readonly supportsMlx?: boolean;
}): LmStudioHardwareProfile {
  const ramBytes = input?.ramBytes ?? NodeOS.totalmem();
  const GiB = 1024 ** 3;
  const ramGb = Math.max(1, Math.round(ramBytes / GiB));
  const supportsMlx =
    input?.supportsMlx ?? (NodeOS.type() === "Darwin" && NodeOS.machine() === "arm64");
  const chipLabel =
    input?.chipLabel?.trim() ||
    NodeOS.cpus()[0]?.model?.trim() ||
    (supportsMlx ? "Apple Silicon" : "Mac");

  if (ramBytes < 16 * GiB) {
    return {
      ramBytes,
      ramGb,
      chipLabel,
      supportsMlx,
      recommendedContextLength: 16_384,
      recommendedIdleTtlSeconds: RECOMMENDED_LM_STUDIO_IDLE_TTL_SECONDS,
      recommendedModelTier: supportsMlx
        ? "4B–8B 4-bit MLX (e.g. Qwen3 8B, Gemma 4 E4B)"
        : "4B–8B Q4_K_M GGUF",
    };
  }
  if (ramBytes < 24 * GiB) {
    return {
      ramBytes,
      ramGb,
      chipLabel,
      supportsMlx,
      recommendedContextLength: 32_768,
      recommendedIdleTtlSeconds: RECOMMENDED_LM_STUDIO_IDLE_TTL_SECONDS,
      recommendedModelTier: supportsMlx
        ? "7B–14B 4-bit MLX (e.g. Gemma 4 12B, Qwen3 14B)"
        : "7B–14B Q4_K_M GGUF",
    };
  }
  if (ramBytes < 48 * GiB) {
    return {
      ramBytes,
      ramGb,
      chipLabel,
      supportsMlx,
      recommendedContextLength: 32_768,
      recommendedIdleTtlSeconds: RECOMMENDED_LM_STUDIO_IDLE_TTL_SECONDS,
      recommendedModelTier: supportsMlx
        ? "12B–27B 4-bit MLX (e.g. Gemma 4 12B, Qwen3 14B–30B MoE)"
        : "12B–27B Q4_K_M GGUF",
    };
  }
  return {
    ramBytes,
    ramGb,
    chipLabel,
    supportsMlx,
    recommendedContextLength: 65_536,
    recommendedIdleTtlSeconds: RECOMMENDED_LM_STUDIO_IDLE_TTL_SECONDS,
    recommendedModelTier: supportsMlx
      ? "14B–35B+ 4-bit MLX (e.g. Qwen4 35B A3B, Gemma 4 12B)"
      : "14B–35B+ Q4_K_M GGUF",
  };
}

function isExecutableFile(filePath: string): boolean {
  try {
    NodeFS.accessSync(filePath, NodeFS.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveLmStudioAppPath(home = NodeOS.homedir()): string | undefined {
  const candidates = [
    "/Applications/LM Studio.app",
    NodePath.join(home, "Applications", "LM Studio.app"),
  ];
  return candidates.find((candidate) => NodeFS.existsSync(candidate));
}

export function resolveLmsCliPaths(home = NodeOS.homedir()): {
  readonly bootstrappedPath: string;
  readonly bootstrappedExists: boolean;
  readonly bundledPath?: string;
  readonly preferredPath?: string;
} {
  const bootstrappedPath = NodePath.join(home, ".lmstudio", "bin", "lms");
  const bootstrappedExists = isExecutableFile(bootstrappedPath);
  const appPath = resolveLmStudioAppPath(home);
  const bundledCandidate = appPath
    ? NodePath.join(appPath, "Contents", "Resources", "app", ".webpack", "lms")
    : undefined;
  const bundledPath =
    bundledCandidate && isExecutableFile(bundledCandidate) ? bundledCandidate : undefined;
  const preferredPath = bootstrappedExists ? bootstrappedPath : bundledPath;
  return {
    bootstrappedPath,
    bootstrappedExists,
    ...(bundledPath ? { bundledPath } : {}),
    ...(preferredPath ? { preferredPath } : {}),
  };
}

export function resolveOpencodeBinaryPath(
  home = NodeOS.homedir(),
  envPath = process.env.PATH ?? "",
): string | undefined {
  const fixedCandidates = [
    "/opt/homebrew/bin/opencode",
    "/usr/local/bin/opencode",
    NodePath.join(home, ".opencode", "bin", "opencode"),
    NodePath.join(home, ".local", "bin", "opencode"),
  ];
  for (const candidate of fixedCandidates) {
    if (isExecutableFile(candidate)) return candidate;
  }
  for (const dir of envPath.split(":")) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    const candidate = NodePath.join(trimmed, "opencode");
    if (isExecutableFile(candidate)) return candidate;
  }
  return undefined;
}

export function readConfiguredDefaultContextLength(
  settings: Record<string, unknown> | null,
): number | null {
  if (!settings) return null;
  const raw = settings.defaultContextLength;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  if (raw && typeof raw === "object") {
    const record = raw as Record<string, unknown>;
    if (
      record.type === "custom" &&
      typeof record.value === "number" &&
      Number.isFinite(record.value) &&
      record.value > 0
    ) {
      return record.value;
    }
  }
  return null;
}

export function patchLmStudioSettingsJson(
  existing: Record<string, unknown>,
  recommendedContextLength: number,
  recommendedIdleTtlSeconds = RECOMMENDED_LM_STUDIO_IDLE_TTL_SECONDS,
): {
  readonly next: Record<string, unknown>;
  readonly changed: boolean;
  readonly changes: string[];
} {
  const next: Record<string, unknown> = { ...existing };
  const changes: string[] = [];

  const currentCtx = readConfiguredDefaultContextLength(existing);
  if (currentCtx === null || currentCtx < recommendedContextLength) {
    next.defaultContextLength = { type: "custom", value: recommendedContextLength };
    changes.push(
      `Set LM Studio default context length to ${Math.round(recommendedContextLength / 1024)}k tokens`,
    );
  }

  const existingDeveloper =
    existing.developer &&
    typeof existing.developer === "object" &&
    !Array.isArray(existing.developer)
      ? ({ ...(existing.developer as Record<string, unknown>) } as Record<string, unknown>)
      : {};
  let developerChanged = false;

  const existingTtl = existingDeveloper.jitModelTTL as Record<string, unknown> | undefined;
  if (!existingTtl || typeof existingTtl !== "object" || existingTtl.enabled !== true) {
    existingDeveloper.jitModelTTL = {
      enabled: true,
      ttlSeconds: recommendedIdleTtlSeconds,
    };
    developerChanged = true;
    changes.push(
      `Enabled ${Math.round(recommendedIdleTtlSeconds / 60)}-minute idle auto-unload in LM Studio`,
    );
  }

  if (existingDeveloper.unloadPreviousJITModelOnLoad !== true) {
    existingDeveloper.unloadPreviousJITModelOnLoad = true;
    developerChanged = true;
    changes.push("Enabled automatic swap when switching local models");
  }

  if (developerChanged) {
    next.developer = existingDeveloper;
  }

  return { next, changed: changes.length > 0, changes };
}

export function patchLmStudioHttpServerConfigJson(existing: Record<string, unknown>): {
  readonly next: Record<string, unknown>;
  readonly changed: boolean;
  readonly changes: string[];
} {
  const next: Record<string, unknown> = { ...existing };
  const changes: string[] = [];

  if (existing.port !== LM_STUDIO_PORT) {
    next.port = LM_STUDIO_PORT;
    changes.push(`Set local server port to ${LM_STUDIO_PORT}`);
  }
  if (existing.networkInterface !== LM_STUDIO_HOST) {
    next.networkInterface = LM_STUDIO_HOST;
    changes.push(`Bound local server to ${LM_STUDIO_HOST}`);
  }
  if (existing.justInTimeModelLoading !== true) {
    next.justInTimeModelLoading = true;
    changes.push("Enabled just-in-time model loading");
  }

  return { next, changed: changes.length > 0, changes };
}

async function readJsonObjectOrNull(filePath: string): Promise<{
  readonly exists: boolean;
  readonly data: Record<string, unknown> | null;
  readonly parseError?: string;
}> {
  if (!NodeFS.existsSync(filePath)) return { exists: false, data: null };
  try {
    const raw = await NodeFSP.readFile(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { exists: true, data: null, parseError: `${filePath} is not a JSON object.` };
    }
    return { exists: true, data: parsed as Record<string, unknown> };
  } catch (error) {
    return {
      exists: true,
      data: null,
      parseError: error instanceof Error ? error.message : String(error),
    };
  }
}

async function writeJsonAtomic(filePath: string, data: Record<string, unknown>): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.m3tmp.${process.pid}`;
  await NodeFSP.writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  await NodeFSP.rename(tempPath, filePath);
}

async function probeLocalServerModels(): Promise<{
  readonly running: boolean;
  readonly llmCount: number;
}> {
  try {
    const response = await fetch(`${LM_STUDIO_BASE_URL}/api/v1/models`, {
      signal: AbortSignal.timeout(1_500),
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { running: false, llmCount: 0 };
    }
    const payload = (await response.json()) as {
      readonly models?: ReadonlyArray<{ readonly type?: unknown }>;
    };
    const llmCount = (payload.models ?? []).filter((entry) => entry.type === "llm").length;
    return { running: true, llmCount };
  } catch {
    return { running: false, llmCount: 0 };
  }
}

async function probeLmsDiskModelCount(lmsPath: string): Promise<number> {
  try {
    const { stdout } = await runExec(lmsPath, ["ls", "--json"], {
      timeout: 5_000,
      maxBuffer: 512 * 1024,
      encoding: "utf8",
    });
    const parsed = JSON.parse(stdout) as ReadonlyArray<{ readonly type?: unknown }>;
    return Array.isArray(parsed) ? parsed.filter((entry) => entry.type === "llm").length : 0;
  } catch {
    return 0;
  }
}

export async function inspectLmStudioSetup(
  platform: NodeJS.Platform,
  home = NodeOS.homedir(),
): Promise<LmStudioSetupStatus> {
  const profile = recommendLmStudioProfile();
  if (platform !== "darwin") {
    return {
      supported: false,
      ...profile,
      appInstalled: false,
      lmsCliAvailable: false,
      lmsBootstrapped: false,
      opencodeInstalled: false,
      serverRunning: false,
      currentDefaultContextLength: null,
      contextConfigured: false,
      jitLoadingEnabled: false,
      downloadedLlmCount: 0,
      error: "Guided LM Studio setup is currently supported on macOS.",
    };
  }

  const appPath = resolveLmStudioAppPath(home);
  const cli = resolveLmsCliPaths(home);
  const opencodeBinaryPath = resolveOpencodeBinaryPath(home);

  const settingsPath = NodePath.join(home, ".lmstudio", "settings.json");
  const serverConfigPath = NodePath.join(home, ".lmstudio", ".internal", "http-server-config.json");

  const [settingsFile, serverConfigFile, serverProbe] = await Promise.all([
    readJsonObjectOrNull(settingsPath),
    readJsonObjectOrNull(serverConfigPath),
    probeLocalServerModels(),
  ]);

  const currentDefaultContextLength = readConfiguredDefaultContextLength(settingsFile.data);
  const contextConfigured =
    currentDefaultContextLength !== null &&
    currentDefaultContextLength >= Math.min(profile.recommendedContextLength, 16_384) &&
    currentDefaultContextLength >= profile.recommendedContextLength;

  const jitLoadingEnabled =
    serverConfigFile.data === null ? false : serverConfigFile.data.justInTimeModelLoading === true;

  let downloadedLlmCount = serverProbe.llmCount;
  if (!serverProbe.running && cli.preferredPath) {
    downloadedLlmCount = await probeLmsDiskModelCount(cli.preferredPath);
  }

  return {
    supported: true,
    ...profile,
    appInstalled: appPath !== undefined,
    ...(appPath ? { appPath } : {}),
    lmsCliAvailable: cli.preferredPath !== undefined,
    ...(cli.preferredPath ? { lmsCliPath: cli.preferredPath } : {}),
    lmsBootstrapped: cli.bootstrappedExists,
    opencodeInstalled: opencodeBinaryPath !== undefined,
    ...(opencodeBinaryPath ? { opencodeBinaryPath } : {}),
    serverRunning: serverProbe.running,
    currentDefaultContextLength,
    contextConfigured,
    jitLoadingEnabled,
    downloadedLlmCount,
  };
}

export async function runConfigureLmStudio(
  platform: NodeJS.Platform,
  home = NodeOS.homedir(),
): Promise<LmStudioConfigureResult> {
  const initial = await inspectLmStudioSetup(platform, home);
  if (!initial.supported) {
    return {
      ok: false,
      status: initial,
      appliedSteps: [],
      error: initial.error ?? "Guided LM Studio setup is only supported on macOS.",
    };
  }

  const appliedSteps: string[] = [];
  let cli = resolveLmsCliPaths(home);

  if (!cli.preferredPath) {
    return {
      ok: false,
      status: initial,
      appliedSteps,
      error:
        "LM Studio is not installed yet. Install LM Studio first, then click Auto-configure again.",
    };
  }

  try {
    if (!cli.bootstrappedExists && cli.bundledPath) {
      await runExec(cli.bundledPath, ["bootstrap", "-y"], { timeout: 20_000 });
      appliedSteps.push("Bootstrapped the LM Studio CLI (~/.lmstudio/bin/lms)");
      cli = resolveLmsCliPaths(home);
    }

    const settingsPath = NodePath.join(home, ".lmstudio", "settings.json");
    const settingsRead = await readJsonObjectOrNull(settingsPath);
    if (settingsRead.parseError) {
      throw new Error(`Could not parse ~/.lmstudio/settings.json: ${settingsRead.parseError}`);
    }
    const patchedSettings = patchLmStudioSettingsJson(
      settingsRead.data ?? {},
      initial.recommendedContextLength,
      initial.recommendedIdleTtlSeconds,
    );
    if (patchedSettings.changed) {
      await writeJsonAtomic(settingsPath, patchedSettings.next);
      appliedSteps.push(...patchedSettings.changes);
    }

    const serverConfigPath = NodePath.join(
      home,
      ".lmstudio",
      ".internal",
      "http-server-config.json",
    );
    const serverConfigRead = await readJsonObjectOrNull(serverConfigPath);
    if (serverConfigRead.parseError) {
      throw new Error(
        `Could not parse ~/.lmstudio/.internal/http-server-config.json: ${serverConfigRead.parseError}`,
      );
    }
    const patchedServer = patchLmStudioHttpServerConfigJson(serverConfigRead.data ?? {});
    if (patchedServer.changed) {
      await writeJsonAtomic(serverConfigPath, patchedServer.next);
      appliedSteps.push(...patchedServer.changes);
    }

    const activeLms = cli.preferredPath;
    if (activeLms) {
      const probe = await probeLocalServerModels();
      if (!probe.running) {
        await runExec(activeLms, ["daemon", "up"], { timeout: 25_000 });
        await runExec(
          activeLms,
          ["server", "start", "--bind", LM_STUDIO_HOST, "--port", String(LM_STUDIO_PORT)],
          {
            timeout: 15_000,
          },
        );
        appliedSteps.push(`Started LM Studio local server on ${LM_STUDIO_HOST}:${LM_STUDIO_PORT}`);
      }
    }

    const refreshed = await inspectLmStudioSetup(platform, home);
    return {
      ok: true,
      status: refreshed,
      appliedSteps,
    };
  } catch (error) {
    const refreshed = await inspectLmStudioSetup(platform, home);
    return {
      ok: false,
      status: refreshed,
      appliedSteps,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export const checkLmStudioSetup = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.CHECK_LM_STUDIO_SETUP_CHANNEL,
  payload: Schema.Void,
  result: LmStudioSetupStatusSchema,
  handler: Effect.fn("desktop.ipc.lmStudio.checkSetup")(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    return yield* Effect.promise(() => inspectLmStudioSetup(environment.platform));
  }),
});

export const configureLmStudio = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.CONFIGURE_LM_STUDIO_CHANNEL,
  payload: Schema.Void,
  result: LmStudioConfigureResultSchema,
  handler: Effect.fn("desktop.ipc.lmStudio.configure")(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    return yield* Effect.promise(() => runConfigureLmStudio(environment.platform));
  }),
});

export const openLmStudioApp = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.OPEN_LM_STUDIO_APP_CHANNEL,
  payload: Schema.Void,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.lmStudio.openApp")(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    if (environment.platform !== "darwin") return false;
    const appPath = resolveLmStudioAppPath();
    if (!appPath) return false;
    return yield* Effect.tryPromise(async () => {
      const errorMessage = await shell.openPath(appPath);
      return errorMessage === "";
    }).pipe(Effect.orElseSucceed(() => false));
  }),
});
