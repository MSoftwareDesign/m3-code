import { fork, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { app, ipcMain } from "electron";

import { M3_LOCAL_MODELS_CHANNEL } from "../ipc/channels.ts";

export function registerM3LocalModels() {
  if (process.platform !== "darwin" || !app.isPackaged) return;
  let child: ChildProcess | undefined;
  let connection: Promise<{ port: number; token: string } | null> | undefined;

  ipcMain.handle(M3_LOCAL_MODELS_CHANNEL, (event) => {
    const frame = event.senderFrame;
    if (!frame || frame.parent !== null) return null;
    const url = new URL(frame.url);
    if (url.protocol !== "t3code:" || url.hostname !== "app") return null;

    connection ??= new Promise((resolve) => {
      const token = randomBytes(32).toString("hex");
      const bridge = fork(join(process.resourcesPath, "local-models-bridge.mjs"), [], {
        execArgv: [],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", M3_LOCAL_MODELS_TOKEN: token },
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      child = bridge;
      const timeout = setTimeout(() => {
        bridge.kill();
        resolve(null);
      }, 5_000);
      const failed = () => {
        clearTimeout(timeout);
        if (child === bridge) {
          child = undefined;
          connection = undefined;
        }
        resolve(null);
      };
      bridge.once("error", failed);
      bridge.once("exit", failed);
      bridge.once("message", (message: { port?: number }) => {
        const port = message.port;
        if (port === undefined || !Number.isInteger(port) || port <= 0 || port > 65_535) return;
        clearTimeout(timeout);
        resolve({ port, token });
      });
    });
    return connection;
  });
  app.once("will-quit", () => child?.kill());
}
