import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as Channels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const VAULT_TOUCHID_FILENAME = "m3-vault-touchid.bin";

function touchIdStorePath(): string {
  return NodePath.join(Electron.app.getPath("userData"), VAULT_TOUCHID_FILENAME);
}

function isTouchIdSupported(): boolean {
  if (NodeOS.platform() !== "darwin") return false;
  try {
    return (
      Electron.safeStorage.isEncryptionAvailable() &&
      typeof Electron.systemPreferences.canPromptTouchID === "function" &&
      Electron.systemPreferences.canPromptTouchID()
    );
  } catch {
    return false;
  }
}

async function readTouchIdSecrets(): Promise<Record<string, string>> {
  const filePath = touchIdStorePath();
  if (!NodeFS.existsSync(filePath)) return {};
  try {
    const encrypted = await NodeFSP.readFile(filePath);
    const decrypted = Electron.safeStorage.decryptString(encrypted);
    const parsed = JSON.parse(decrypted) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string" && v.length > 0) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

async function writeTouchIdSecrets(secrets: Record<string, string>): Promise<void> {
  const filePath = touchIdStorePath();
  const keys = Object.keys(secrets);
  if (keys.length === 0) {
    await NodeFSP.rm(filePath, { force: true }).catch(() => undefined);
    return;
  }
  const encrypted = Electron.safeStorage.encryptString(JSON.stringify(secrets));
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  await NodeFSP.writeFile(tmp, encrypted, { mode: 0o600 });
  await NodeFSP.rename(tmp, filePath);
}

function openApplePasswordsApp(): Promise<boolean> {
  return new Promise((resolve) => {
    if (NodeOS.platform() !== "darwin") {
      resolve(false);
      return;
    }
    NodeChildProcess.execFile("/usr/bin/open", ["-a", "Passwords"], (err) => {
      if (!err) {
        resolve(true);
        return;
      }
      // Fallback for macOS Sonoma and earlier (System Settings → Passwords).
      void Electron.shell
        .openExternal("x-apple.systempreferences:com.apple.Passwords-Settings.extension")
        .then(() => resolve(true))
        .catch(() => resolve(false));
    });
  });
}

export const privateVault = DesktopIpc.makeIpcMethod({
  channel: Channels.PRIVATE_VAULT_CHANNEL,
  payload: Schema.Struct({
    action: Schema.Literals([
      "status",
      "saveTouchId",
      "unlockTouchId",
      "removeTouchId",
      "openApplePasswords",
    ]),
    threadId: Schema.optional(Schema.String),
    password: Schema.optional(Schema.String),
    reason: Schema.optional(Schema.String),
  }),
  result: Schema.Struct({
    ok: Schema.Boolean,
    touchIdSupported: Schema.Boolean,
    savedThreadIds: Schema.optional(Schema.Array(Schema.String)),
    password: Schema.optional(Schema.String),
    error: Schema.optional(Schema.String),
  }),
  handler: Effect.fn("desktop.ipc.privateVault")(function* (input) {
    const touchIdSupported = isTouchIdSupported();
    if (input.action === "openApplePasswords") {
      const opened = yield* Effect.promise(() => openApplePasswordsApp());
      return { ok: opened, touchIdSupported };
    }
    if (input.action === "status") {
      const secrets = touchIdSupported ? yield* Effect.promise(() => readTouchIdSecrets()) : {};
      return {
        ok: true,
        touchIdSupported,
        savedThreadIds: Object.keys(secrets).toSorted(),
      };
    }
    if (input.action === "saveTouchId") {
      if (!touchIdSupported || !input.threadId || !input.password) {
        return { ok: false, touchIdSupported, error: "Touch ID is not available." };
      }
      const secrets = yield* Effect.promise(() => readTouchIdSecrets());
      secrets[input.threadId] = input.password;
      yield* Effect.promise(() => writeTouchIdSecrets(secrets));
      return {
        ok: true,
        touchIdSupported,
        savedThreadIds: Object.keys(secrets).toSorted(),
      };
    }
    if (input.action === "removeTouchId") {
      if (!input.threadId) return { ok: false, touchIdSupported };
      const secrets = yield* Effect.promise(() => readTouchIdSecrets());
      delete secrets[input.threadId];
      yield* Effect.promise(() => writeTouchIdSecrets(secrets));
      return {
        ok: true,
        touchIdSupported,
        savedThreadIds: Object.keys(secrets).toSorted(),
      };
    }
    if (input.action === "unlockTouchId") {
      if (!touchIdSupported || !input.threadId) {
        return { ok: false, touchIdSupported, error: "Touch ID is not available." };
      }
      const secrets = yield* Effect.promise(() => readTouchIdSecrets());
      const password = secrets[input.threadId];
      if (!password) {
        return { ok: false, touchIdSupported, error: "No Touch ID key saved for this chat." };
      }
      const promptResult = yield* Effect.tryPromise({
        try: () =>
          Electron.systemPreferences.promptTouchID(
            input.reason?.trim() || "unlock this encrypted private chat",
          ),
        catch: (err) => (err instanceof Error ? err.message : "Touch ID cancelled."),
      }).pipe(Effect.result);
      if (promptResult._tag === "Failure") {
        return { ok: false, touchIdSupported, error: promptResult.failure };
      }
      return { ok: true, touchIdSupported, password };
    }
    return { ok: false, touchIdSupported, error: "Unknown vault action." };
  }),
});
