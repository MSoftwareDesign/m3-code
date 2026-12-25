import { Link } from "@tanstack/react-router";
import { ArrowUpRightIcon, CompassIcon } from "lucide-react";
import { T, useGT } from "gt-react";

import { openM3SetupTutorial } from "../onboarding/M3SetupTutorial";
import { useCloseAppModal } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function M3FeaturesDirectorySection() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const closeAppModal = useCloseAppModal();

  const items: ReadonlyArray<{
    readonly title: string;
    readonly description: string;
    readonly actionLabel: string;
    readonly to?: string;
    readonly hash?: string;
    readonly onClick?: () => void;
  }> = [
    {
      title: gt`Keep Mac awake (caffeinate)`,
      description: gt`Prevents idle sleep while agents are working. Toggle directly in the composer bar or in Maintenance settings.`,
      actionLabel: gt`Settings`,
      to: "/settings/maintenance",
    },
    {
      title: gt`Browser-style chat tabs, pop-outs & side chats`,
      description: gt`Switch active chats in a tab bar (⌘1–9, ⌘⇧[ / ], ⌘T, ⌘W), drag a tab out to pop it into its own window, and use /side for split or pop-out side chats.`,
      actionLabel: gt`Chat settings`,
      to: "/settings/chat",
    },
    {
      title: gt`Live 24 fps Screen view & SnapShot`,
      description: gt`Smooth live Mac window preview during GUI tasks, plus double-Shift SnapShot screen capture.`,
      actionLabel: gt`SnapShot`,
      to: "/settings/snap-shot",
    },
    {
      title: gt`Unified Local AI (LM Studio)`,
      description: gt`Download and run Qwen, Gemma, and other local models with 1-click RAM-safe context sizing, background server auto-start, and 30m idle unload.`,
      actionLabel: gt`Local AI`,
      to: "/settings/providers",
      hash: "lm-studio-setup",
    },
    {
      title: gt`Multi-account AI & smart limit failover`,
      description: gt`Connect multiple accounts per provider with custom color badges, and automatically switch providers mid-task if one hits its usage limit.`,
      actionLabel: gt`Threads`,
      to: "/settings/threads",
    },
    {
      title: gt`Seamless chat import`,
      description: gt`Import local Codex & Claude Code sessions instantly, or drop in ChatGPT, Claude, and Google Gemini exports whenever your download email arrives.`,
      actionLabel: gt`Import chats`,
      to: "/settings/general",
      hash: "m3-import-chats",
    },
    {
      title: gt`30-day Recently deleted & sidebar sorting`,
      description: gt`Deleted chats and side chats stay recoverable for 30 days with Undo and Restore, alongside manual sidebar drag-reordering and A–Z / Z–A sorting.`,
      actionLabel: gt`Archived`,
      to: "/settings/archived",
    },
    {
      title: gt`Completion chimes, liquid-glass themes & diffs`,
      description: gt`Choose custom notification sounds (Glass, Ping, Chime, Subtle), theme-matched side-chat accents, and blue/orange diff styling.`,
      actionLabel: gt`Appearance`,
      to: "/settings/appearance",
    },
    {
      title: gt`Voice, built-in Browser preview & Scheduled tasks`,
      description: gt`Dictate prompts or read replies aloud, automate shared preview tabs, and schedule recurring or one-time agent runs.`,
      actionLabel: gt`Scheduled tasks`,
      to: "/settings/scheduled-tasks",
    },
  ];

  return (
    <SettingsSection
      {...setting("m3-features-directory")}
      title={gt`Everything in M3 Code`}
      icon={<CompassIcon aria-hidden className="size-4 text-primary" />}
      description={gt`A quick index of M3 Code's desktop features and where to customize each one.`}
      headerAction={
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            void closeAppModal();
            openM3SetupTutorial();
          }}
        >
          <T>Open setup tutorial</T>
        </Button>
      }
    >
      {items.map((item) => (
        <SettingsRow
          key={item.title}
          title={item.title}
          description={item.description}
          control={
            item.to ? (
              <Button
                size="xs"
                variant="outline"
                render={<Link to={item.to} {...(item.hash ? { hash: item.hash } : {})} />}
              >
                {item.actionLabel}
                <ArrowUpRightIcon aria-hidden className="size-3 opacity-70" />
              </Button>
            ) : (
              <Button size="xs" variant="outline" onClick={item.onClick}>
                {item.actionLabel}
              </Button>
            )
          }
        />
      ))}
    </SettingsSection>
  );
}
