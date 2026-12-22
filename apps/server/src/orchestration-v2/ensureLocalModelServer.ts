import { execFile } from "node:child_process";
import { homedir, totalmem } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import * as Effect from "effect/Effect";

const runLocalCommand = promisify(execFile);

export const DEFAULT_LOCAL_IDLE_TTL_SECONDS = 1800;

export function safeLocalContextCapForHost(
  ramBytes = totalmem(),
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

/**
 * Ensures LM Studio's local HTTP server is listening on 127.0.0.1:1234 before
 * starting a run backed by a local LM Studio model.
 */
export const ensureLocalModelServer = Effect.tryPromise(async () => {
  const listening = await fetch("http://127.0.0.1:1234/api/v1/models", {
    signal: AbortSignal.timeout(1_500),
    redirect: "error",
  })
    .then(async (response) => {
      await response.body?.cancel();
      return true;
    })
    .catch(() => false);
  if (listening) return;
  const lms = join(homedir(), ".lmstudio", "bin", "lms");
  await runLocalCommand(lms, ["daemon", "up"], { timeout: 25_000 });
  await runLocalCommand(lms, ["server", "start", "--bind", "127.0.0.1", "--port", "1234"], {
    timeout: 15_000,
  });
});
