import { DesktopNotificationRequestSchema } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const activeNotifications = new Map<string, Electron.Notification>();

export const showDesktopNotification = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SHOW_DESKTOP_NOTIFICATION_CHANNEL,
  payload: DesktopNotificationRequestSchema,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.notification.show")(function* (input) {
    if (!Electron.Notification.isSupported()) return false;
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    const targetWindow = yield* electronWindow.focusedMainOrFirst;
    return yield* Effect.callback<boolean>((resume) => {
      try {
        activeNotifications.get(input.id)?.close();
        const notification = new Electron.Notification({
          title: input.title,
          body: input.body,
          silent: input.silent ?? true,
        });
        activeNotifications.set(input.id, notification);
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          resume(Effect.succeed(ok));
        };
        notification.on("show", () => finish(true));
        notification.on("failed", () => {
          if (activeNotifications.get(input.id) === notification) {
            activeNotifications.delete(input.id);
          }
          finish(false);
        });
        notification.on("close", () => {
          if (activeNotifications.get(input.id) === notification) {
            activeNotifications.delete(input.id);
          }
        });
        notification.on("click", () => {
          activeNotifications.delete(input.id);
          const win = Option.isSome(targetWindow)
            ? targetWindow.value
            : Electron.BrowserWindow.getAllWindows()[0];
          if (win && !win.isDestroyed()) {
            if (win.isMinimized()) win.restore();
            win.show();
            win.focus();
            win.webContents.send(IpcChannels.DESKTOP_NOTIFICATION_CLICKED_CHANNEL, input.id);
          }
        });
        notification.show();
      } catch {
        resume(Effect.succeed(false));
      }
    }).pipe(Effect.timeoutOption("350 millis"), Effect.map(Option.getOrElse(() => true)));
  }),
});
