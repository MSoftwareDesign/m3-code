import { Link } from "@tanstack/react-router";
import { ArrowUpRightIcon, CompassIcon } from "lucide-react";
import { T, useGT } from "gt-react";

import { openM3GuidedTour } from "../onboarding/M3GuidedTour";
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
      title: gt`Peek tabs, permanent tabs, pop-outs & side chats`,
      description: gt`Single-click any chat to peek in a temporary italic tab without cluttering your tab bar; double-click (or start typing) to keep it open permanently. Drag tabs out to pop into windows (⌘1–9, ⌘T, ⌘W), and use /side for split or pop-out side chats that dock back to their parent conversation.`,
      actionLabel: gt`Chat settings`,
      to: "/settings/chat",
    },
    {
      title: gt`Encrypted Private Chats (AES-256-GCM + Touch ID)`,
      description: gt`Click the Lock icon in any chat header (even before message #1) to keep a chat local-only or encrypt its entire history on disk with a password and optional macOS Touch ID unlock.`,
      actionLabel: gt`Security`,
      to: "/settings/general",
    },
    {
      title: gt`Shared chats & projects via Google Drive`,
      description: gt`Share individual chats or whole folders by email or link, connect multiple Google accounts, toggle People mode in the composer to message collaborators directly without AI, highlight text for author-colored comments, and customize your participant color.`,
      actionLabel: gt`Connections`,
      to: "/settings/connections",
    },
    {
      title: gt`Sidebar folders, hover-to-rename & search auto-reveal`,
      description: gt`Hover any project, chat, or side-chat icon to morph it into a rename pencil. Drag folders and chats to reorder, multi-select across folders, and click any search result to expand its folder and scroll directly to it.`,
      actionLabel: gt`Sidebar`,
      to: "/settings/appearance",
    },
    {
      title: gt`Archive & 30-day Recently deleted`,
      description: gt`Archive keeps finished chats safe out of your sidebar forever; Delete moves them to Settings → Recently deleted for 30 days with instant Undo, Restore, and Empty trash.`,
      actionLabel: gt`Recently deleted`,
      to: "/settings/recently-deleted",
    },
    {
      title: gt`Unified Local AI (LM Studio) & multi-account failover`,
      description: gt`Download and run Qwen, Gemma, and other local models with RAM-safe context sizing and idle auto-unload, or connect multiple cloud accounts with automatic usage-limit failover.`,
      actionLabel: gt`Providers`,
      to: "/settings/providers",
      hash: "lm-studio-setup",
    },
    {
      title: gt`Keep Mac awake (caffeinate), Live Screen & SnapShot`,
      description: gt`Toggle the coffee mug in the composer bar to prevent idle sleep during long runs, watch 24 fps live Mac tasks, and press Shift ×2 for SnapShot capture.`,
      actionLabel: gt`SnapShot`,
      to: "/settings/snap-shot",
    },
    {
      title: gt`Seamless chat import`,
      description: gt`Import local Codex & Claude Code sessions instantly, or bring in ChatGPT, Claude, and Google Gemini exports with automatic cleanup of export formatting.`,
      actionLabel: gt`Import chats`,
      to: "/settings/general",
      hash: "m3-import-chats",
    },
    {
      title: gt`When in doubt, ask your agent`,
      description: gt`Not sure where a setting lives or how a shortcut works? Ask any AI agent right inside M3 Code — it can walk you through features, shortcuts, and setup steps anytime.`,
      actionLabel: gt`Open tutorial`,
      onClick: () => {
        void closeAppModal();
        openM3SetupTutorial();
      },
    },
  ];

  return (
    <SettingsSection
      {...setting("m3-features-directory")}
      title={gt`Everything in M3 Code`}
      icon={<CompassIcon aria-hidden className="size-4 text-primary" />}
      description={gt`A quick index of M3 Code's desktop features and where to customize each one.`}
      headerAction={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="default"
            onClick={() => {
              void closeAppModal();
              openM3GuidedTour(0);
            }}
          >
            <T>Interactive tour</T>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void closeAppModal();
              openM3SetupTutorial();
            }}
          >
            <T>Setup tutorial</T>
          </Button>
        </div>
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
