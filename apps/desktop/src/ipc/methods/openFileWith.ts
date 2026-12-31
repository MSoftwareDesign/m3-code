// oxlint-disable effecttsgo/node-builtin-import -- macOS Launch Services uses a native executable and an absolute path.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { dialog } from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Channels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const open = NodeUtil.promisify(NodeChildProcess.execFile);

const UNSAFE_DIRECT_OPEN_EXT =
  /\.(?:command|workflow|scpt|pkg|mpkg|terminal|tool|action|inetloc|webloc|url|sh|bash|zsh|fish|exe|bat|cmd)$/i;

const APP_NAME_ALIASES: Readonly<Record<string, string>> = {
  vscode: "visualstudiocode",
  code: "visualstudiocode",
  bambu: "bambustudio",
  orca: "orcaslicer",
  prusa: "prusaslicer",
  shapr: "shapr3d",
  chrome: "googlechrome",
  brave: "bravebrowser",
  iterm: "iterm2",
};

function normalizeAppKey(name: string): string {
  const cleaned = name
    .trim()
    .replace(/\.app$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return APP_NAME_ALIASES[cleaned] ?? cleaned;
}

function findInstalledMacApp(appName: string): string | null {
  const targetKey = normalizeAppKey(appName);
  if (!targetKey || targetKey.length < 2) return null;

  const searchDirs = [
    "/Applications",
    NodePath.join(NodeOS.homedir(), "Applications"),
    "/System/Applications",
    "/System/Applications/Utilities",
  ];

  let prefixMatch: string | null = null;
  for (const dir of searchDirs) {
    let entries: string[];
    try {
      entries = NodeFS.readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.toLowerCase().endsWith(".app")) continue;
      const key = normalizeAppKey(entry);
      const fullPath = NodePath.join(dir, entry);
      if (key === targetKey) return fullPath;
      if (prefixMatch === null && key.startsWith(targetKey)) {
        prefixMatch = fullPath;
      }
    }
  }
  return prefixMatch;
}

async function openInMacApplication(input: {
  readonly path: string;
  readonly appName?: string | undefined;
  readonly defaultApp?: boolean | undefined;
}): Promise<boolean> {
  const { path, appName, defaultApp } = input;
  if (!NodePath.isAbsolute(path) || path.includes("\0")) return false;
  if (UNSAFE_DIRECT_OPEN_EXT.test(path)) return false;

  if (appName && appName.trim().length > 0) {
    const key = normalizeAppKey(appName);
    if (key === "finder") {
      try {
        const isDir = NodeFS.statSync(path).isDirectory();
        await open("/usr/bin/open", isDir ? [path] : ["-R", "--", path]);
        return true;
      } catch {
        await open("/usr/bin/open", ["-R", "--", path]);
        return true;
      }
    }
    const matchedApp = findInstalledMacApp(appName);
    if (matchedApp) {
      await open("/usr/bin/open", ["-a", matchedApp, "--", path]);
      return true;
    }
  }

  if (defaultApp || appName) {
    await open("/usr/bin/open", ["--", path]);
    return true;
  }

  return false;
}

async function chooseApplication(path: string) {
  if (!NodePath.isAbsolute(path) || path.includes("\0")) return false;
  const { canceled, filePaths } = await dialog.showOpenDialog({
    defaultPath: "/Applications",
    properties: ["openFile"],
    filters: [{ name: "Applications", extensions: ["app"] }],
  });
  if (canceled) return true;
  const app = filePaths[0];
  if (!app?.endsWith(".app")) return false;
  await open("/usr/bin/open", ["-a", app, "--", path]);
  return true;
}

const OpenFileWithPayloadSchema = Schema.Union([
  Schema.String,
  Schema.Struct({
    path: Schema.String,
    appName: Schema.optionalKey(Schema.String),
    defaultApp: Schema.optionalKey(Schema.Boolean),
  }),
]);

export const openFileWith = DesktopIpc.makeIpcMethod({
  channel: Channels.OPEN_FILE_WITH_CHANNEL,
  payload: OpenFileWithPayloadSchema,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.openFileWith")(function* (input) {
    if ((yield* HostProcess.Platform) !== "darwin") return false;
    if (typeof input === "string") {
      return yield* Effect.promise(() => chooseApplication(input).catch(() => false));
    }
    return yield* Effect.promise(() => openInMacApplication(input).catch(() => false));
  }),
});
