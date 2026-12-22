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

  const osNotificationsBlocked =
    hasDesktopNotifications(mode) &&
    !window.desktopBridge?.showDesktopNotification &&
    typeof Notification !== "undefined" &&
    Notification.permission !== "granted";

  const sendTestBanner = async () => {
    setPermissionMessage(null);
    const nativeShow = window.desktopBridge?.showDesktopNotification;
    if (nativeShow) {
      const shown = await nativeShow({
        id: `test:${Date.now()}`,
        title: gt`Thread completed`,
        body: gt`M3 Code notifications are working on this Mac.`,
        silent: true,
      }).catch(() => false);
      if (!shown) {
        setPermissionMessage(
          gt`macOS rejected the banner. Open System Settings → Notifications → M3 Code, turn Allow Notifications on, and pick Banners or Alerts.`,
        );
      } else {
        setPermissionMessage(
          gt`Test banner sent. Don't see a popup? Open System Settings → Notifications → M3 Code, change alert style from None to Banners (or Alerts), and check that Focus is off.`,
        );
      }
      return;
    }
    if (typeof Notification === "undefined") {
      setPermissionMessage(gt`System notifications are unavailable in this environment.`);
      return;
    }
    const permission =
      Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission().catch(() => "denied");
    if (permission !== "granted") {
      setPermissionMessage(
        gt`Allow M3 Code in System Settings → Notifications to see banners when working in other apps.`,
      );
      return;
    }
    const notification = new Notification(gt`Thread completed`, {
      body: gt`M3 Code notifications are working on this Mac.`,
      silent: true,
    });
    notification.addEventListener("error", () => {
      setPermissionMessage(
        gt`macOS blocked the banner. Open System Settings → Notifications → M3 Code and enable Banners.`,
      );
    });
    notification.addEventListener("click", () => {
      notification.close();
      window.focus();
    });
    setPermissionMessage(
      gt`Test banner sent to macOS Notification Center. Don't see a popup? Open System Settings → Notifications → M3 Code, change alert style from None to Banners (or Alerts), and check that Focus is off.`,
    );
  };

  const openNotificationSettings = async () => {
    setPermissionMessage(null);
    const api = readLocalApi();
    try {
      const opened = api
        ? await api.shell.openSystemSettings("notifications")
        : await window.desktopBridge?.openSystemSettings("notifications");
      if (!opened) {
        setPermissionMessage(
          gt`Open System Settings → Notifications → M3 Code and set notification style to Banners (or Alerts).`,
        );
      }
    } catch {
      setPermissionMessage(
        gt`Direct jump to Notifications requires the updated M3 Code desktop binary. For now, open System Settings → Notifications → M3 Code manually and change style from None to Banners.`,
      );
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
          <div className="flex flex-wrap items-center justify-end gap-2">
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
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void sendTestBanner()}
              >
                <BellIcon aria-hidden className="size-3.5" />
                {gt`Test banner`}
              </Button>
            ) : null}
            {isMacPlatform(navigator.platform) && hasDesktopNotifications(mode) ? (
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
