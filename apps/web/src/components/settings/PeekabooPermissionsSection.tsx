import type { McpServerConfig, PeekabooHealthStatus } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ActivityIcon, ExternalLinkIcon, MousePointerClickIcon, ScanEyeIcon } from "lucide-react";
import { useCallback, useState } from "react";

import { cn, isMacPlatform } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function hasPeekabooMcpServer(configs: Readonly<Record<string, McpServerConfig>>): boolean {
  for (const [name, config] of Object.entries(configs)) {
    if (name.toLowerCase() === "peekaboo") return true;
    if (config.transport.type === "stdio") {
      const command = config.transport.command.toLowerCase();
      if (command.includes("peekaboo")) return true;
    }
  }
  return false;
}

function StatusBadge({ ok, label }: { readonly ok: boolean; readonly label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium",
        ok
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      )}
    >
      <span
        className={cn("size-1.5 rounded-full", ok ? "bg-emerald-500" : "bg-amber-500")}
        aria-hidden
      />
      {label}
    </span>
  );
}

const PEEKABOO_APP_RELEASES_URL = "https://github.com/openclaw/Peekaboo/releases/latest";

export function PeekabooPermissionsSection({
  configs,
}: {
  readonly configs: Readonly<Record<string, McpServerConfig>>;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState<PeekabooHealthStatus | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);

  const runHealthCheck = useCallback(async () => {
    const checker = window.desktopBridge?.checkPeekabooStatus;
    if (!checker) {
      setCheckError(
        gt`Live health check requires the updated desktop binary. You can run peekaboo permissions status --json in Terminal.`,
      );
      return;
    }
    setChecking(true);
    setCheckError(null);
    try {
      const next = await checker();
      setStatus(next);
      if (next.error) setCheckError(next.error);
    } catch (error) {
      setCheckError(error instanceof Error ? error.message : gt`Could not check Peekaboo status.`);
    } finally {
      setChecking(false);
    }
  }, [gt]);

  if (!isMacPlatform(navigator.platform) || !hasPeekabooMcpServer(configs)) return null;

  const openPane = async (pane: "screen-recording" | "accessibility", fallbackLocation: string) => {
    try {
      const api = readLocalApi();
      if (!api) throw new Error("Unavailable");
      await api.shell.openSystemSettings(pane);
    } catch {
      toastManager.add({
        type: "error",
        title: gt`Could not open System Settings`,
        description: gt`Open ${fallbackLocation} manually and turn on Peekaboo.`,
      });
    }
  };

  return (
    <SettingsSection
      id="peekaboo-permissions"
      title={gt`GUI control permissions (Peekaboo)`}
      description={gt`Peekaboo lets M3 and your local models view windows, click buttons, drag, and type in native Mac apps (such as Shapr3D). macOS requires both privacy switches below for Peekaboo — you can turn them off anytime.`}
      headerAction={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (window.desktopBridge?.openExternal) {
                void window.desktopBridge.openExternal(PEEKABOO_APP_RELEASES_URL);
              } else {
                window.open(PEEKABOO_APP_RELEASES_URL, "_blank", "noopener");
              }
            }}
          >
            <ExternalLinkIcon aria-hidden className="size-3.5" />
            {gt`Download Peekaboo.app`}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={checking}
            onClick={() => void runHealthCheck()}
          >
            <ActivityIcon aria-hidden className="size-3.5" />
            {checking ? gt`Checking…` : gt`Check Peekaboo status`}
          </Button>
        </div>
      }
    >
      {status || checkError ? (
        <div className="space-y-2 border-b border-border/60 bg-muted/20 px-4 py-3 text-xs sm:px-5">
          {status ? (
            <div className="flex flex-wrap items-center gap-2">
              {status.appInstalled !== undefined ? (
                <StatusBadge
                  ok={status.appInstalled}
                  label={
                    status.appInstalled
                      ? gt`Peekaboo.app installed`
                      : gt`Peekaboo.app not installed`
                  }
                />
              ) : null}
              {status.permissions.map((perm) => (
                <StatusBadge
                  key={perm.name}
                  ok={perm.isGranted}
                  label={`${perm.name}: ${perm.isGranted ? gt`Granted` : gt`Missing`}`}
                />
              ))}
              <StatusBadge
                ok={status.bridgeConnected}
                label={
                  status.bridgeConnected
                    ? gt`bridge.sock connected`
                    : status.socketName
                      ? gt`${status.socketName} fallback`
                      : gt`Bridge offline`
                }
              />
            </div>
          ) : null}
          {status && status.appInstalled === false ? (
            <p className="text-muted-foreground">
              {gt`Install Peekaboo.app from GitHub Releases into /Applications and open it once — macOS grants Screen Recording & Accessibility to the app bundle, not the standalone CLI.`}
            </p>
          ) : status && !status.bridgeConnected && status.available ? (
            <p className="text-muted-foreground">
              {gt`Open /Applications/Peekaboo.app so Peekaboo connects over bridge.sock and carries your granted macOS permissions.`}
            </p>
          ) : null}
          {checkError ? <p className="text-amber-700 dark:text-amber-300">{checkError}</p> : null}
        </div>
      ) : null}
      <SettingsRow
        {...setting("peekaboo-screen-recording")}
        title={gt`1. Screen & System Audio Recording`}
        description={gt`Lets Peekaboo capture screenshots of the window you ask it to inspect. Enable Peekaboo in the list (if missing, click + and pick /Applications/Peekaboo.app).`}
        control={
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void openPane(
                "screen-recording",
                "System Settings → Privacy & Security → Screen & System Audio Recording",
              )
            }
          >
            <ScanEyeIcon aria-hidden />
            {gt`Open Screen Recording`}
            <ExternalLinkIcon aria-hidden className="size-3.5 opacity-70" />
          </Button>
        }
      />
      <SettingsRow
        {...setting("peekaboo-accessibility")}
        title={gt`2. Accessibility / Device Control`}
        description={gt`Lets Peekaboo read UI controls and send clicks, drags, or typing. On newer macOS, look under Privacy & Security → Device Control and Data Access (or Accessibility) and enable Peekaboo.`}
        control={
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void openPane(
                "accessibility",
                "System Settings → Privacy & Security → Device Control and Data Access",
              )
            }
          >
            <MousePointerClickIcon aria-hidden />
            {gt`Open Accessibility`}
            <ExternalLinkIcon aria-hidden className="size-3.5 opacity-70" />
          </Button>
        }
      />
      <div className="border-t border-border/60 px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
        {gt`3. After enabling both switches, start a new chat (or reload an open one). M3 never reads your screen or clicks apps on its own — Peekaboo only acts when you ask an agent to use it.`}
      </div>
    </SettingsSection>
  );
}
