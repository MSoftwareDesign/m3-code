import type { ClientSettings } from "@t3tools/contracts/settings";

import { useClientSettings } from "../../hooks/useSettings";

export type SideChatAccentColor = ClientSettings["sideChatAccentColor"];

export interface SideChatAccentStyles {
  readonly id: SideChatAccentColor;
  readonly label: string;
  readonly swatchClass: string;
  readonly text: string;
  readonly banner: string;
  readonly badge: string;
  readonly renameHover: string;
  readonly input: string;
  readonly tabText: string;
}

export const SIDE_CHAT_ACCENT_OPTIONS: ReadonlyArray<SideChatAccentStyles> = [
  {
    id: "theme",
    label: "Match theme",
    swatchClass: "bg-primary ring-1 ring-inset ring-black/10 dark:ring-white/20",
    text: "text-primary",
    banner: "border-primary/25 bg-primary/[0.06]",
    badge: "border-primary/35 bg-primary/15 text-primary",
    renameHover: "hover:bg-primary/10",
    input: "text-primary ring-primary/40 focus:ring-primary",
    tabText: "text-primary",
  },
  {
    id: "orange",
    label: "Orange",
    swatchClass: "bg-orange-500",
    text: "text-orange-600 dark:text-orange-400",
    banner: "border-orange-500/20 bg-orange-500/[0.04]",
    badge: "border-orange-500/35 bg-orange-500/15 text-orange-600 dark:text-orange-400",
    renameHover: "hover:bg-orange-500/10",
    input: "text-orange-600 ring-orange-500/40 focus:ring-orange-500 dark:text-orange-400",
    tabText: "text-orange-600 dark:text-orange-400",
  },
  {
    id: "blue",
    label: "Blue",
    swatchClass: "bg-sky-500",
    text: "text-sky-600 dark:text-sky-400",
    banner: "border-sky-500/25 bg-sky-500/[0.05]",
    badge: "border-sky-500/35 bg-sky-500/15 text-sky-600 dark:text-sky-400",
    renameHover: "hover:bg-sky-500/10",
    input: "text-sky-600 ring-sky-500/40 focus:ring-sky-500 dark:text-sky-400",
    tabText: "text-sky-600 dark:text-sky-400",
  },
  {
    id: "teal",
    label: "Teal",
    swatchClass: "bg-teal-500",
    text: "text-teal-600 dark:text-teal-400",
    banner: "border-teal-500/25 bg-teal-500/[0.05]",
    badge: "border-teal-500/35 bg-teal-500/15 text-teal-600 dark:text-teal-400",
    renameHover: "hover:bg-teal-500/10",
    input: "text-teal-600 ring-teal-500/40 focus:ring-teal-500 dark:text-teal-400",
    tabText: "text-teal-600 dark:text-teal-400",
  },
  {
    id: "violet",
    label: "Violet",
    swatchClass: "bg-violet-500",
    text: "text-violet-600 dark:text-violet-400",
    banner: "border-violet-500/25 bg-violet-500/[0.05]",
    badge: "border-violet-500/35 bg-violet-500/15 text-violet-600 dark:text-violet-400",
    renameHover: "hover:bg-violet-500/10",
    input: "text-violet-600 ring-violet-500/40 focus:ring-violet-500 dark:text-violet-400",
    tabText: "text-violet-600 dark:text-violet-400",
  },
  {
    id: "rose",
    label: "Rose",
    swatchClass: "bg-rose-500",
    text: "text-rose-600 dark:text-rose-400",
    banner: "border-rose-500/25 bg-rose-500/[0.05]",
    badge: "border-rose-500/35 bg-rose-500/15 text-rose-600 dark:text-rose-400",
    renameHover: "hover:bg-rose-500/10",
    input: "text-rose-600 ring-rose-500/40 focus:ring-rose-500 dark:text-rose-400",
    tabText: "text-rose-600 dark:text-rose-400",
  },
];

export function sideChatAccentStyles(color: SideChatAccentColor): SideChatAccentStyles {
  return SIDE_CHAT_ACCENT_OPTIONS.find((option) => option.id === color) ?? SIDE_CHAT_ACCENT_OPTIONS[0]!;
}

export function useSideChatAccent(): SideChatAccentStyles {
  const color = useClientSettings((settings) => settings.sideChatAccentColor);
  return sideChatAccentStyles(color);
}
