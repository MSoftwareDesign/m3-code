import * as Schema from "effect/Schema";
// oxlint-disable effecttsgo/node-builtin-import -- Resolve the native folder picker path and store its canonical path alongside the Electron profile.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Electron from "electron";
import * as Effect from "effect/Effect";
import { RoomRequest, RoomResponse } from "@t3tools/contracts";
import * as DesktopIpc from "../DesktopIpc.ts";
import * as Channels from "../channels.ts";
import { RoomFiles, safeFolder } from "./roomFiles.ts";

import { DriveRooms } from "./driveRooms.ts";
import {
  connectDrive,
  currentDrive,
  disconnectDrive,
  DriveError,
  listDriveAccounts,
  removeDriveAccount,
  setDriveDefaultFolder,
  switchDriveAccount,
} from "./driveAuth.ts";
const isDriveError = Schema.is(DriveError);
let drive = new DriveRooms();
let queue = Promise.resolve();
let files: RoomFiles | null = null;
async function request(input: RoomRequest): Promise<RoomResponse> {
  const home = Electron.app.getPath("userData");
  const config = NodePath.join(home, "m3-shared-directory.txt");
  if (input.action === "drive") {
    await connectDrive();
    drive = new DriveRooms();
  }
  if (input.action === "addDriveAccount") {
    await connectDrive({ addAccount: true });
    drive = new DriveRooms();
  }
  if (input.action === "switchDriveAccount") {
    await switchDriveAccount(input.account);
    drive = new DriveRooms();
  }
  if (input.action === "removeDriveAccount") {
    await removeDriveAccount(input.account);
    drive = new DriveRooms();
  }
  if (input.action === "setDefaultDriveFolder") {
    await setDriveDefaultFolder(input.defaultFolder);
  }
  const account = await currentDrive();
  const driveAccounts = await listDriveAccounts();
  if (account) {
    if (input.action === "disconnect") {
      drive = new DriveRooms();
      if (!(await disconnectDrive()))
        await Electron.dialog.showMessageBox({
          message: "Disconnected locally",
          detail:
            "Google could not confirm revocation. Remove M3 Code in your Google Account connections.",
        });
      const remaining = await currentDrive();
      const updatedAccounts = await listDriveAccounts();
      if (!remaining) {
        return { folder: null, entries: [], driveAccounts: updatedAccounts };
      }
      const synced = await drive.request({ action: "sync" }, remaining.account, remaining.email);
      return {
        ...synced,
        driveAccounts: updatedAccounts,
        ...(remaining.defaultFolder ? { defaultDriveFolder: remaining.defaultFolder } : {}),
      };
    } else {
      if (input.action === "workspace") {
        if (input.folder !== "drive:" + account.account)
          throw DriveError.fromMessage("Account changed");
        const path = await safeFolder(
          await safeFolder(Electron.app.getPath("home"), "M3 Shared Workspaces"),
          input.room,
        );
        return {
          folder: input.folder,
          path,
          entries: [],
          unchanged: true,
          driveAccounts,
          ...(account.defaultFolder ? { defaultDriveFolder: account.defaultFolder } : {}),
        };
      }
      const effectiveInput: RoomRequest =
        input.action === "addDriveAccount" ||
        input.action === "switchDriveAccount" ||
        input.action === "removeDriveAccount" ||
        input.action === "setDefaultDriveFolder"
          ? { action: "sync" }
          : input;
      return drive
        .request(effectiveInput, account.account, account.email, account.defaultFolder)
        .then((res) => ({
          ...res,
          driveAccounts,
          ...(account.defaultFolder ? { defaultDriveFolder: account.defaultFolder } : {}),
        }))
        .catch((err: unknown) => ({
          folder: "drive:" + account.account,
          driveEmail: account.email,
          driveAccounts,
          ...(account.defaultFolder ? { defaultDriveFolder: account.defaultFolder } : {}),
          entries: [],
          error: isDriveError(err)
            ? err.message
            : "Drive is unavailable. Check your network and try again.",
        }));
    }
  } else if (input.action === "disconnect") {
    await NodeFSP.rm(config, { force: true });
    files = null;
    return { folder: null, entries: [] };
  }
  if (input.action === "connect") {
    const cloud = NodePath.join(Electron.app.getPath("home"), "Library", "CloudStorage");
    const choice = await Electron.dialog.showOpenDialog({
      title: "Choose a dedicated folder shared with your collaborator",
      properties: ["openDirectory", "createDirectory"],
    });
    const folder = choice.filePaths[0];
    if (folder && !choice.canceled) {
      const dir = await NodeFSP.realpath(folder);
      if (
        dir === cloud ||
        NodePath.dirname(dir) === cloud ||
        dir === Electron.app.getPath("home") ||
        dir === NodePath.parse(dir).root
      )
        throw new Error("Select a dedicated subfolder");
      await safeFolder(dir, "M3 Conversations");
      await NodeFSP.writeFile(config, dir, { mode: 0o600 });
      files = new RoomFiles(dir);
    }
  }
  if (!files) {
    const dir = await NodeFSP.readFile(config, "utf8").catch(() => null);
    if (!dir && "folder" in input) throw new Error("Disconnected");
    if (!dir) return { folder: null, entries: [] };
    files = new RoomFiles(dir);
  }
  const store = files;
  if ("folder" in input && input.folder !== store.directory) throw new Error("Folder changed");
  let path: string | undefined;
  let uploaded: { room: string; id: string; name: string } | undefined;
  if (input.action === "write") await store.write(input.entry);
  if (input.action === "uploadBytes") {
    if (input.bytes.byteLength > 25 * 1024 * 1024) throw new Error("File too large");
    const filesDir = await safeFolder(await safeFolder(store.directory, "M3 Files"), input.room);
    const safeName =
      NodePath.basename(input.name)
        .replace(/^[.]+|[\x00-\x1f:/\\]/g, "_")
        .slice(0, 180) || "file";
    const filePath = NodePath.join(filesDir, safeName);
    await NodeFSP.writeFile(filePath, Buffer.from(input.bytes), { mode: 0o600 });
    path = filePath;
    uploaded = { room: input.room, id: safeName, name: safeName };
  }
  if (input.action === "workspace") {
    path = await safeFolder(
      await safeFolder(Electron.app.getPath("home"), "M3 Shared Workspaces"),
      input.room,
    );
  }
  if (input.action === "files") {
    path = await safeFolder(await safeFolder(store.directory, "M3 Files"), input.room);
    const error = await Electron.shell.openPath(path);
    if (error) throw new Error(error);
  }
  await store.changes();
  const unchanged = input.action === "sync" && input.cursor === store.cursor;
  return {
    folder: store.directory,
    cursor: store.cursor,
    unchanged,
    entries: unchanged ? [] : store.snapshot(),
    ...(path ? { path } : {}),
    ...(uploaded ? { uploaded } : {}),
  };
}
export const sharedRooms = DesktopIpc.makeIpcMethod({
  channel: Channels.SHARED_ROOMS_CHANNEL,
  payload: RoomRequest,
  result: RoomResponse,
  handler: Effect.fn("desktop.ipc.sharedRooms")(function* (input) {
    const task = queue.then(() => request(input));
    queue = task.then(
      () => {},
      () => {},
    );
    return yield* Effect.promise(() =>
      task.catch((error: unknown): RoomResponse => ({
        folder: null,
        entries: [],
        error: isDriveError(error)
          ? error.message
          : "Unable to sync. Check your connection, folder access and file name.",
      })),
    );
  }),
});
