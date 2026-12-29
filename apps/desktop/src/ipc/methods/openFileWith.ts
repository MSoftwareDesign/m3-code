// oxlint-disable effecttsgo/node-builtin-import -- macOS Launch Services uses a native executable and an absolute path.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { dialog } from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Channels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const open = NodeUtil.promisify(NodeChildProcess.execFile);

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

export const openFileWith = DesktopIpc.makeIpcMethod({
  channel: Channels.OPEN_FILE_WITH_CHANNEL,
  payload: Schema.String,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.openFileWith")(function* (path) {
    if ((yield* HostProcess.Platform) !== "darwin") return false;
    return yield* Effect.promise(() => chooseApplication(path).catch(() => false));
  }),
});
