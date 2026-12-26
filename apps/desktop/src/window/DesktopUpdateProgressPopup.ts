import type { DesktopUpdateState } from "@t3tools/contracts";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as DesktopUpdates from "../updates/DesktopUpdates.ts";

let activePopup: Electron.BrowserWindow | null = null;
let activeScope: Scope.Closeable | null = null;
let cachedAppIconDataUri: string | null | undefined;

function resolveAppIconDataUri(): string | null {
  if (cachedAppIconDataUri !== undefined) return cachedAppIconDataUri;
  const moduleDir = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
  const appPath = typeof Electron.app?.getAppPath === "function" ? Electron.app.getAppPath() : "";
  const resourcesPath =
    typeof process.resourcesPath === "string" && process.resourcesPath.length > 0
      ? process.resourcesPath
      : "";
  const pngCandidates = [
    ...(appPath
      ? [
          NodePath.join(appPath, "apps", "desktop", "prod-resources", "icon.png"),
          NodePath.join(appPath, "apps", "server", "dist", "client", "m3-app-icon.png"),
        ]
      : []),
    ...(resourcesPath
      ? [
          NodePath.join(resourcesPath, "resources", "icon.png"),
          NodePath.join(resourcesPath, "icon.png"),
        ]
      : []),
    NodePath.resolve(moduleDir, "../prod-resources/icon.png"),
    NodePath.resolve(moduleDir, "../resources/icon.png"),
    NodePath.resolve(moduleDir, "../../prod-resources/icon.png"),
    NodePath.resolve(moduleDir, "../../resources/icon.png"),
    NodePath.resolve(moduleDir, "../../../web/public/m3-app-icon.png"),
    NodePath.resolve(moduleDir, "../../../../apps/web/public/m3-app-icon.png"),
  ];
  for (const candidate of pngCandidates) {
    try {
      if (NodeFS.existsSync(candidate)) {
        const bytes = NodeFS.readFileSync(candidate);
        if (bytes.byteLength > 0) {
          cachedAppIconDataUri = `data:image/png;base64,${bytes.toString("base64")}`;
          return cachedAppIconDataUri;
        }
      }
    } catch {
      // Try next candidate.
    }
  }
  if (resourcesPath && typeof Electron.nativeImage?.createFromPath === "function") {
    try {
      const icnsPath = NodePath.join(resourcesPath, "icon.icns");
      if (NodeFS.existsSync(icnsPath)) {
        const image = Electron.nativeImage.createFromPath(icnsPath);
        if (!image.isEmpty()) {
          cachedAppIconDataUri = image.resize({ width: 96, height: 96 }).toDataURL();
          return cachedAppIconDataUri;
        }
      }
    } catch {
      // Fall back to styled M3 badge below.
    }
  }
  cachedAppIconDataUri = null;
  return null;
}

function buildPopupHtml(): string {
  const iconDataUri = resolveAppIconDataUri();
  const appIconMarkup = iconDataUri
    ? `<img class="app-icon-img" src="${iconDataUri}" alt="M3 Code" draggable="false" />`
    : `<div class="app-icon">M3</div>`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Software Update</title>
  <style>
    :root {
      color-scheme: light dark;
      --fg: rgba(0, 0, 0, 0.88);
      --muted: rgba(0, 0, 0, 0.56);
      --track: rgba(0, 0, 0, 0.12);
      --accent: #3a98fb;
      --success: #28cd41;
      --danger: #ff3b30;
      --btn-bg: rgba(0, 0, 0, 0.07);
      --btn-border: rgba(0, 0, 0, 0.12);
      --icon-bg: rgba(0, 0, 0, 0.06);
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --fg: rgba(255, 255, 255, 0.92);
        --muted: rgba(255, 255, 255, 0.58);
        --track: rgba(255, 255, 255, 0.14);
        --accent: #3a98fb;
        --success: #30d158;
        --danger: #ff453a;
        --btn-bg: rgba(255, 255, 255, 0.10);
        --btn-border: rgba(255, 255, 255, 0.14);
        --icon-bg: rgba(255, 255, 255, 0.10);
      }
    }
    * { box-sizing: border-box; user-select: none; -webkit-user-select: none; }
    body {
      margin: 0;
      padding: 28px 22px 18px;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
      color: var(--fg);
      background: transparent;
      -webkit-app-region: drag;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      height: 100vh;
    }
    .top {
      display: flex;
      align-items: flex-start;
      gap: 14px;
    }
    .app-icon-img {
      width: 46px;
      height: 46px;
      border-radius: 11px;
      object-fit: cover;
      flex-shrink: 0;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.28);
    }
    .app-icon {
      width: 44px;
      height: 44px;
      border-radius: 11px;
      background: linear-gradient(145deg, #2d2420, #171210);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.22);
      color: #f7f1ec;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 700;
      font-size: 16px;
      letter-spacing: -0.04em;
      flex-shrink: 0;
    }
    .copy { flex: 1; min-width: 0; }
    h1 {
      margin: 0;
      font-size: 13.5px;
      font-weight: 600;
      letter-spacing: -0.01em;
      line-height: 1.3;
    }
    .sub {
      margin: 4px 0 0;
      font-size: 11.5px;
      color: var(--muted);
      line-height: 1.35;
    }
    .progress-wrap {
      margin-top: 12px;
    }
    .track {
      height: 6px;
      width: 100%;
      border-radius: 999px;
      background: var(--track);
      overflow: hidden;
      position: relative;
    }
    .fill {
      height: 100%;
      width: 0%;
      border-radius: 999px;
      background: var(--accent);
      transition: width 180ms ease-out, background 200ms ease;
    }
    .fill.indeterminate {
      width: 38%;
      position: absolute;
      animation: slide 1.25s ease-in-out infinite;
    }
    .fill.ready {
      width: 100% !important;
      background: var(--success);
      animation: none;
      position: static;
    }
    .fill.error {
      width: 100% !important;
      background: var(--danger);
      animation: none;
      position: static;
    }
    @keyframes slide {
      0% { left: -38%; }
      100% { left: 100%; }
    }
    .meta {
      margin-top: 6px;
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      -webkit-app-region: no-drag;
    }
    button {
      height: 26px;
      padding: 0 14px;
      border-radius: 6px;
      border: 1px solid var(--btn-border);
      background: var(--btn-bg);
      color: var(--fg);
      font-family: inherit;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    button:hover { filter: brightness(1.08); }
    button.primary {
      background: var(--accent);
      border-color: transparent;
      color: #ffffff;
      font-weight: 600;
    }
  </style>
</head>
<body>
  <div class="top">
    ${appIconMarkup}
    <div class="copy">
      <h1 id="title">Downloading M3 Code Update…</h1>
      <div class="sub" id="subtitle">Connecting to GitHub Releases…</div>
      <div class="progress-wrap">
        <div class="track"><div class="fill indeterminate" id="fill"></div></div>
        <div class="meta">
          <span id="statusText">Starting download…</span>
          <span id="pctText"></span>
        </div>
      </div>
    </div>
  </div>
  <div class="actions" id="actions">
    <button type="button" onclick="window.location.href='m3-update://close'">Hide</button>
  </div>
  <script>
    window.__setUpdateState = function(state) {
      var title = document.getElementById("title");
      var sub = document.getElementById("subtitle");
      var fill = document.getElementById("fill");
      var statusText = document.getElementById("statusText");
      var pctText = document.getElementById("pctText");
      var actions = document.getElementById("actions");
      var version = state.downloadedVersion || state.availableVersion || "";
      var vLabel = version ? ("M3 Code " + version) : "M3 Code Update";

      if (state.status === "downloaded") {
        title.textContent = vLabel + " is Ready to Install";
        sub.textContent = "M3 Code will restart to install the update.";
        fill.className = "fill ready";
        statusText.textContent = "Verified and ready";
        pctText.textContent = "100%";
        actions.innerHTML =
          '<button type="button" onclick="window.location.href=\\'m3-update://close\\'">Later</button>' +
          '<button type="button" class="primary" onclick="window.location.href=\\'m3-update://install\\'">Restart and Install</button>';
        return;
      }

      if (state.status === "error") {
        title.textContent = "Update Download Failed";
        sub.textContent = state.message || "Could not download the update. Please try again later.";
        fill.className = "fill error";
        statusText.textContent = "Error";
        pctText.textContent = "";
        actions.innerHTML =
          '<button type="button" class="primary" onclick="window.location.href=\\'m3-update://close\\'">Close</button>';
        return;
      }

      title.textContent = "Downloading " + vLabel + "…";
      var pct = typeof state.downloadPercent === "number" && Number.isFinite(state.downloadPercent)
        ? Math.max(0, Math.min(100, Math.round(state.downloadPercent)))
        : null;
      if (pct === null || pct === 0) {
        sub.textContent = "Fetching signed & notarized release…";
        fill.className = "fill indeterminate";
        fill.style.width = "";
        statusText.textContent = "Connecting…";
        pctText.textContent = "";
      } else if (pct >= 100) {
        sub.textContent = "Verifying Apple notarization…";
        fill.className = "fill";
        fill.style.width = "100%";
        statusText.textContent = "Finishing up…";
        pctText.textContent = "100%";
      } else {
        sub.textContent = "Downloading signed & notarized update package…";
        fill.className = "fill";
        fill.style.width = pct + "%";
        statusText.textContent = "Downloading…";
        pctText.textContent = pct + "%";
      }
      actions.innerHTML =
        '<button type="button" onclick="window.location.href=\\'m3-update://close\\'">Hide</button>';
    };
  </script>
</body>
</html>`;
}

function pushStateToPopup(win: Electron.BrowserWindow, state: DesktopUpdateState): void {
  if (win.isDestroyed()) return;
  if (state.status === "downloading") {
    const progress =
      typeof state.downloadPercent === "number" && Number.isFinite(state.downloadPercent)
        ? Math.max(0, Math.min(1, state.downloadPercent / 100))
        : 2; // indeterminate
    win.setProgressBar(progress);
  } else {
    win.setProgressBar(-1);
  }
  const payload = JSON.stringify({
    status: state.status,
    availableVersion: state.availableVersion,
    downloadedVersion: state.downloadedVersion,
    downloadPercent: state.downloadPercent,
    message: state.message,
  });
  void win.webContents.executeJavaScript(`window.__setUpdateState?.(${payload});`).catch(() => {});
}

/**
 * Opens or focuses a compact native macOS Software Update progress pop-up window driven directly
 * by `DesktopUpdates` in the Electron main process (works even if the main web UI is busy/errored).
 * Returns true if the native pop-up was shown, or false in headless/unit-test environments.
 */
export const showNativeUpdateProgressPopup = Effect.fn(
  "desktop.menu.showNativeUpdateProgressPopup",
)(function* () {
  if (
    typeof Electron.BrowserWindow !== "function" ||
    typeof Electron.app?.isReady !== "function" ||
    !Electron.app.isReady()
  ) {
    return false;
  }

  const updates = yield* DesktopUpdates.DesktopUpdates;

  if (activePopup && !activePopup.isDestroyed()) {
    activePopup.show();
    activePopup.focus();
    const current = yield* updates.getState;
    pushStateToPopup(activePopup, current);
    return true;
  }

  const win = new Electron.BrowserWindow({
    width: 430,
    height: 172,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    center: true,
    title: "M3 Code Software Update",
    ...(process.platform === "darwin"
      ? {
          titleBarStyle: "hiddenInset" as const,
          vibrancy: "under-window" as const,
          visualEffectState: "active" as const,
        }
      : { autoHideMenuBar: true }),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  activePopup = win;
  const popupScope = yield* Scope.make();
  activeScope = popupScope;

  const { latest, changes } = yield* updates.subscribe.pipe(Scope.provide(popupScope));

  const cleanup = () => {
    if (activePopup === win) activePopup = null;
    if (activeScope === popupScope) {
      activeScope = null;
      void Effect.runPromise(Scope.close(popupScope, Exit.void)).catch(() => {});
    }
  };

  win.on("closed", cleanup);

  win.webContents.on("will-navigate", (event, url) => {
    event.preventDefault();
    if (url === "m3-update://close") {
      if (!win.isDestroyed()) win.close();
      return;
    }
    if (url === "m3-update://install") {
      if (!win.isDestroyed()) win.close();
      void Effect.runPromise(updates.install).catch(() => {});
    }
  });

  const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(buildPopupHtml())}`;
  win.webContents.once("did-finish-load", () => {
    pushStateToPopup(win, latest);
    if (!win.isDestroyed()) {
      win.show();
      win.focus();
    }
  });
  void win.loadURL(dataUrl);

  const fiber = yield* Stream.runForEach(changes, (nextState) =>
    Effect.sync(() => {
      pushStateToPopup(win, nextState);
    }),
  ).pipe(Effect.forkIn(popupScope));

  win.once("closed", () => {
    void Effect.runFork(Fiber.interrupt(fiber));
  });

  return true;
});
