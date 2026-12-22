import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CoffeeIcon } from "lucide-react";
import { memo, useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerControl } from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";

let cachedLaptopResult: boolean | null = null;
let laptopCheckPromise: Promise<boolean> | null = null;

function detectLaptopOnce(): Promise<boolean> {
  if (cachedLaptopResult !== null) return Promise.resolve(cachedLaptopResult);
  if (laptopCheckPromise !== null) return laptopCheckPromise;
  const check = window.desktopBridge?.hasInternalBattery;
  if (!check) {
    // Only render on desktop builds that explicitly report an internal battery (laptops).
    cachedLaptopResult = false;
    return Promise.resolve(false);
  }
  laptopCheckPromise = check()
    .then((result) => {
      cachedLaptopResult = Boolean(result);
      return cachedLaptopResult;
    })
    .catch(() => {
      cachedLaptopResult = false;
      return false;
    });
  return laptopCheckPromise;
}

export const ComposerKeepAwakeControl = memo(function ComposerKeepAwakeControl(props: {
  readonly environmentId: EnvironmentId;
  readonly size?: "sm" | "xs";
}) {
  const { environmentId, size = "sm" } = props;
  const gt = useGT();
  const [isLaptop, setIsLaptop] = useState<boolean>(() => cachedLaptopResult === true);
  const [lid, setLid] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const composerFloatingLayerProps = useComposerMenuProps();
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);

  useEffect(() => {
    if (cachedLaptopResult !== null) return;
    let cancelled = false;
    void detectLaptopOnce().then((result) => {
      if (!cancelled) setIsLaptop(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!isLaptop) return null;

  const keepAwake = settings?.keepAwakeWhileAgentsWork ?? true;

  const toggleKeepAwake = (next: boolean) => {
    if (!canWrite) return;
    void updateSettings({
      environmentId,
      input: { patch: { keepAwakeWhileAgentsWork: next } },
    });
  };

  async function refresh(next?: boolean) {
    const sleep = window.desktopBridge?.systemSleep;
    if (!sleep || busy) return;
    setBusy(true);
    setFailed(false);
    const result = await sleep(next === undefined ? "read" : next ? "prevent" : "restore").catch(() => null);
    setFailed(result === null || (next !== undefined && result !== next));
    setLid(result ?? await sleep("read").catch(() => null));
    setBusy(false);
  }

  return (
    <Menu onOpenChange={(open) => { if (open) void refresh(); }}>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <ComposerControl
                  size={size}
                  aria-label={
                    keepAwake ? gt`Keep awake: On while working` : gt`Keep awake: Off`
                  }
                  className={cn(
                    "px-1.5",
                    keepAwake && "text-amber-600 dark:text-amber-400",
                  )}
                />
              }
            />
          }
        >
          <CoffeeIcon
            aria-hidden
            className={cn(
              size === "xs" ? "size-3" : "size-3.5",
              keepAwake ? "opacity-100" : "opacity-65",
            )}
          />
        </TooltipTrigger>
        <TooltipPopup side="top">
          {keepAwake
            ? gt`Keep awake is on while agents work`
            : gt`Keep awake is off (laptop can sleep during tasks)`}
        </TooltipPopup>
      </Tooltip>
      <MenuPopup align="start" {...composerFloatingLayerProps}>
        <div className="w-72 space-y-2.5 px-2.5 py-2 text-xs">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="text-[13px] font-medium text-foreground">
                {gt`Keep awake while working`}
              </div>
              <p className="leading-relaxed text-muted-foreground">
                {gt`Prevents idle sleep while agents run (caffeinate). Synced with Settings.`}
              </p>
            </div>
            <Switch
              checked={keepAwake}
              disabled={!canWrite}
              onCheckedChange={(checked) => toggleKeepAwake(Boolean(checked))}
              aria-label={gt`Keep awake while working`}
            />
          </div>

          <div className="space-y-1.5 border-t border-border/60 pt-2">
            <div className="flex items-center justify-between gap-2 font-medium">
              {gt`Stay awake with lid closed`}
              <Switch aria-label={gt`Stay awake with lid closed`} checked={lid === true}
                disabled={busy || lid === null || !canWrite}
                onCheckedChange={(value) => void refresh(Boolean(value))} />
            </div>
            <p className="leading-relaxed text-muted-foreground">
              {gt`Mac-wide. When enabled here, M3 restores sleep on quit or app crash. Closing a window leaves M3 running. Requires administrator approval. Keep your Mac ventilated. Local AI can increase heat and battery drain.`}
            </p>
            <div role="status" className="text-amber-600 dark:text-amber-400">
              {busy ? gt`Checking with macOS…` : failed ? gt`Cancelled or unable to verify. Reopen to check.` : lid ? gt`System sleep disabled` : null}
            </div>
          </div>
        </div>
      </MenuPopup>
    </Menu>
  );
});
