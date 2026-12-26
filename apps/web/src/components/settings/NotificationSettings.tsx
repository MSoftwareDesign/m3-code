import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";
import { BellIcon, ExternalLinkIcon, PlayIcon } from "lucide-react";
import { useState } from "react";

import { isMacPlatform } from "../../lib/utils";
import { readLocalApi } from "../../localApi";

import {
  COMPLETION_SOUND_LABELS,
  type CompletionSound,
  hasDesktopNotifications,
  hasNotificationSound,
  NOTIFICATION_MODE_LABELS,
  previewCompletionSound,
  setEffectiveCompletionSound,
  unlockNotificationAudio,
  useCompletionSound,
  useAttentionSound,
  setAttentionSound,
} from "../../threadNotifications";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function NotificationSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const schemaCompletionSound = useScopedSettings((settings) => settings.completionSound);
  const attentionSound = useAttentionSound();
  const completionSound = useCompletionSound(schemaCompletionSound);
  const updateSettings = useUpdateScopedSettings();
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [testingBanner, setTestingBanner] = useState(false);

  const osNotificationsBlocked =
    hasDesktopNotifications(mode) &&
    !window.desktopBridge?.showDesktopNotification &&
    typeof Notification !== "undefined" &&
    Notification.permission !== "granted";

  const openNotificationSettings = async () => {
    const api = readLocalApi();
    try {
      const opened = api
        ? await api.shell.openSystemSettings("notifications")
        : await window.desktopBridge?.openSystemSettings("notifications");
      if (!opened) {
        toastManager.add({
          type: "info",
          title: gt`Open Notification Settings`,
          description: gt`Go to System Settings → Notifications → M3 Code and set alert style to Banners.`,
        });
      }
    } catch {
      toastManager.add({
        type: "info",
        title: gt`Open Notification Settings`,
        description: gt`Go to System Settings → Notifications → M3 Code and set alert style to Banners.`,
      });
    }
  };

  const sendTestBanner = async () => {
    if (testingBanner) return;
    setTestingBanner(true);
    try {
      const nativeShow = window.desktopBridge?.showDesktopNotification;
      if (nativeShow) {
        const shown = await nativeShow({
          id: `test:${Date.now()}`,
          title: gt`Thread completed`,
          body: gt`M3 Code notifications are working on this Mac.`,
          silent: true,
        }).catch(() => false);
        if (!shown) {
          toastManager.add({
            type: "warning",
            title: gt`Mac notifications are off`,
            description: gt`Enable Allow Notifications and choose Banners in System Settings → Notifications → M3 Code.`,
            actionProps: isMacPlatform(navigator.platform)
              ? {
                  children: gt`Mac Settings`,
                  onClick: () => void openNotificationSettings(),
                }
              : undefined,
          });
        } else {
          toastManager.add({
            type: "info",
            title: gt`Test banner sent`,
            description: gt`Didn't see a Mac popup? Set M3 Code to Banners in Mac Settings and make sure Focus is off.`,
            actionProps: isMacPlatform(navigator.platform)
              ? {
                  children: gt`Mac Settings`,
                  onClick: () => void openNotificationSettings(),
                }
              : undefined,
          });
        }
        return;
      }
      if (typeof Notification === "undefined") {
        toastManager.add({
          type: "warning",
          title: gt`System notifications unavailable`,
          description: gt`System notifications are unavailable in this environment.`,
        });
        return;
      }
      const permission =
        Notification.permission === "granted"
          ? "granted"
          : await Notification.requestPermission().catch(() => "denied");
      if (permission !== "granted") {
        toastManager.add({
          type: "warning",
          title: gt`Notifications blocked`,
          description: gt`Allow M3 Code in System Settings → Notifications to see banners while working in other apps.`,
        });
        return;
      }
      const notification = new Notification(gt`Thread completed`, {
        body: gt`M3 Code notifications are working on this Mac.`,
        silent: true,
      });
      notification.addEventListener("error", () => {
        toastManager.add({
          type: "warning",
          title: gt`Mac notifications are off`,
          description: gt`Open System Settings → Notifications → M3 Code and enable Banners.`,
        });
      });
      notification.addEventListener("click", () => {
        notification.close();
        window.focus();
      });
      toastManager.add({
        type: "info",
        title: gt`Test banner sent`,
        description: gt`Didn't see a Mac popup? Set M3 Code to Banners in System Settings → Notifications.`,
      });
    } finally {
      setTestingBanner(false);
    }
  };

  return (
    <>
      <SettingsRow
        {...searchableSetting("thread-notifications")}
        description={
          permissionMessage ??
          (osNotificationsBlocked
            ? gt`System notifications are blocked for M3 Code. Allow them in System Settings → Notifications → M3 Code. Sound alerts still play.`
            : gt`System alerts when a thread finishes, fails, or needs input or approval. Sound plays for the open chat too; system banners appear while M3 Code is unfocused.`)
        }
        control={
          <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:items-end">
            <Select
              value={mode}
              disabled={requesting}
              onValueChange={async (value) => {
                if (
                  value !== "off" &&
                  value !== "notifications" &&
                  value !== "sound" &&
                  value !== "notifications-and-sound"
                )
                  return;
                setPermissionMessage(null);
                if (hasNotificationSound(value)) unlockNotificationAudio();
                if (
                  hasDesktopNotifications(value) &&
                  !window.desktopBridge?.showDesktopNotification
                ) {
                  if (typeof Notification === "undefined" || !window.isSecureContext) {
                    setPermissionMessage(
                      gt`Notifications need a supported browser over HTTPS, or the desktop app. Sound only is still available.`,
                    );
                    return;
                  }
                  setRequesting(true);
                  const permission = await settlePromise(() => Notification.requestPermission());
                  setRequesting(false);
                  if (permission._tag === "Failure") {
                    setPermissionMessage(
                      gt`Notifications are unavailable in this browser. Sound only is still available.`,
                    );
                    return;
                  }
                  if (permission.value !== "granted") {
                    setPermissionMessage(
                      gt`Allow notifications in your browser or system settings, then choose this option again. Sound only is still available.`,
                    );
                    return;
                  }
                }
                updateSettings({ notificationMode: value });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-56"
                aria-label={gt`Thread notifications`}
              >
                <SelectValue>{m(NOTIFICATION_MODE_LABELS[mode])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {Object.entries(NOTIFICATION_MODE_LABELS).map(([value, label]) => (
                  <SelectItem key={value} hideIndicator value={value}>
                    {m(label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {hasDesktopNotifications(mode) ? (
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={testingBanner}
                  onClick={() => void sendTestBanner()}
                >
                  <BellIcon aria-hidden className="size-3.5" />
                  {gt`Test banner`}
                </Button>
                {isMacPlatform(navigator.platform) ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void openNotificationSettings()}
                  >
                    {gt`Mac Settings`}
                    <ExternalLinkIcon aria-hidden className="size-3 opacity-70" />
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        }
      />
      <SettingsRow
        {...searchableSetting("completion-sound")}
        description={gt`Played when a chat finishes (including the open chat) when sound is enabled above.`}
        control={
          <div className="flex items-center gap-2">
            <Select
              value={completionSound}
              onValueChange={(value) => {
                if (
                  value !== "glass" &&
                  value !== "ping" &&
                  value !== "chime" &&
                  value !== "subtle" &&
                  value !== "default"
                )
                  return;
                const next = value as CompletionSound;
                setEffectiveCompletionSound(next);
                updateSettings({ completionSound: next });
                void previewCompletionSound(next);
              }}
            >
              <SelectTrigger size="sm" className="w-44" aria-label={gt`Completion sound`}>
                <SelectValue>{m(COMPLETION_SOUND_LABELS[completionSound])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {Object.entries(COMPLETION_SOUND_LABELS).map(([value, label]) => (
                  <SelectItem key={value} hideIndicator value={value}>
                    {m(label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void previewCompletionSound(completionSound)}
            >
              <PlayIcon aria-hidden className="size-3" />
              {gt`Test`}
            </Button>
          </div>
        }
      />
      <SettingsRow
        {...searchableSetting("attention-sound")}
        description={gt`Played on this Mac when an agent needs input or approval, or reports a failure or usage limit. Requires sound above.`}
        control={
          <div className="flex items-center gap-2">
            <Select
              value={attentionSound}
              onValueChange={(value) => {
                if (
                  value !== "glass" &&
                  value !== "ping" &&
                  value !== "chime" &&
                  value !== "subtle" &&
                  value !== "default"
                )
                  return;
                const next = value as CompletionSound;
                setAttentionSound(next);
                void previewCompletionSound(next, "input");
              }}
            >
              <SelectTrigger size="sm" className="w-44" aria-label={gt`Attention sound`}>
                <SelectValue>{m(COMPLETION_SOUND_LABELS[attentionSound])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {Object.entries(COMPLETION_SOUND_LABELS).map(([value, label]) => (
                  <SelectItem key={value} hideIndicator value={value}>
                    {m(label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void previewCompletionSound(attentionSound, "input")}
            >
              <PlayIcon aria-hidden className="size-3" />
              {gt`Test`}
            </Button>
          </div>
        }
      />
    </>
  );
}
