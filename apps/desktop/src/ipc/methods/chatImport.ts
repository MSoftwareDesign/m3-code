import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const pickChatArchivePath = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PICK_CHAT_ARCHIVE_PATH_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(Schema.String),
  handler: Effect.fn("desktop.ipc.chatImport.pickArchivePath")(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    const owner = yield* electronWindow.focusedMainOrFirst;
    const downloadsDir = NodePath.join(NodeOS.homedir(), "Downloads");
    const defaultPath = NodeFS.existsSync(downloadsDir) ? downloadsDir : NodeOS.homedir();
    const properties: Array<"openFile" | "openDirectory"> =
      environment.platform === "darwin" ? ["openFile", "openDirectory"] : ["openFile"];
    const options: Electron.OpenDialogOptions = {
      title: "Select ChatGPT, Claude, or Gemini export (.zip, .json, .html, or folder)",
      defaultPath,
      properties,
      filters: [
        { name: "Chat exports", extensions: ["zip", "json", "html", "htm"] },
        { name: "All files", extensions: ["*"] },
      ],
    };
    return yield* Effect.tryPromise(async () => {
      const result = Option.isSome(owner)
        ? await Electron.dialog.showOpenDialog(owner.value, options)
        : await Electron.dialog.showOpenDialog(options);
      if (result.canceled) return null;
      return result.filePaths[0] ?? null;
    }).pipe(Effect.orElseSucceed(() => null));
  }),
});
