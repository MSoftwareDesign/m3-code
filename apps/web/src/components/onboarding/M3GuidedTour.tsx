import { useNavigate } from "@tanstack/react-router";
import {
  AppWindowIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  BotIcon,
  CoffeeIcon,
  CompassIcon,
  CpuIcon,
  FolderOpenIcon,
  LockIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PaletteIcon,
  PencilIcon,
  PlayIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  UsersIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";

import { useCloseAppModal } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";

type InteractiveDemoKind = "peek-tabs" | "status-pills" | "hover-rename";

interface TourStep {
  readonly id: string;
  readonly title: string;
  readonly badge: string;
  readonly icon: LucideIcon;
  readonly selector?: string;
  readonly preferredSide?: "right" | "left" | "bottom" | "top";
  readonly summary: string;
  readonly bullets: ReadonlyArray<string>;
  readonly tip?: string;
  readonly demo?: InteractiveDemoKind;
  readonly settingsLink?: { readonly label: string; readonly to: string };
}

const TOUR_STEPS: ReadonlyArray<TourStep> = [
  {
    id: "agent-basics",
    title: "Meet Your Agents",
    badge: "Start",
    icon: BotIcon,
    summary:
      "In M3 Code, an agent is an AI assistant that can do more than answer questions: it can read files, run commands, search your history, and work with apps on your Mac.",
    bullets: [
      "Every chat pairs you with whichever cloud or local model you choose.",
      "This quick walkthrough spotlights M3 Code's key controls right inside your live workspace.",
    ],
    tip: "Need a refresher on a shortcut or setting? Ask any agent inside M3 Code anytime.",
  },
  {
    id: "search-reveal",
    title: "Smart Search & Auto-Reveal",
    badge: "Sidebar",
    icon: SearchIcon,
    selector: '[data-m3-tour="sidebar-search"]',
    preferredSide: "right",
    summary: "Find any conversation across every project and archive in one keystroke.",
    bullets: [
      "Results display each chat's folder name directly below its title.",
      "Click any result to clear search, expand its folder (including ChatGPT, Claude, or Gemini Archives), scroll straight to it, and highlight it.",
      "Double-click a search result to pin it as a permanent tab.",
    ],
  },
  {
    id: "sidebar-toolbar",
    title: "Top Sidebar Controls",
    badge: "Sidebar",
    icon: SlidersHorizontalIcon,
    selector: '[data-m3-tour="sidebar-toolbar"]',
    preferredSide: "right",
    summary: "Sort, filter, multi-select, and create chats directly from the sidebar header.",
    bullets: [
      "Sort & Group: switch between folders and flat lists, or sort by recent activity.",
      "Filter & Selection mode: narrow to shared/personal chats, or enter selection mode to multi-select across folders and bulk-move, archive, or delete.",
      "New chat: start a fresh thread immediately (Shift+click starts one inside the active project).",
    ],
  },
  {
    id: "folders-rename",
    title: "Multi-Open Folders & Hover-Rename",
    badge: "Sidebar",
    icon: FolderOpenIcon,
    selector: '[data-slot="sidebar-content"]',
    preferredSide: "right",
    summary: "Keep as many project folders open simultaneously as you like, in your own order.",
    bullets: [
      "Hover any folder, chat, or side-chat icon to morph it into a rename pencil.",
      "Drag folders and chats to reorder them; your Move to project menu mirrors your exact sidebar order.",
    ],
    demo: "hover-rename",
  },
  {
    id: "peek-tabs",
    title: "Peek Tabs & Permanent Tabs",
    badge: "Tabs",
    icon: AppWindowIcon,
    selector: '[data-slot="sidebar-content"]',
    preferredSide: "right",
    summary: "Browse chats in your sidebar rapidly without piling up dozens of open tabs.",
    bullets: [
      "Single-click any chat in the sidebar to peek at it in a temporary italic tab that gets reused as you browse.",
      "Double-click that chat in the sidebar (or start typing) to keep it open as a permanent tab.",
      "Drag any tab out to pop it into its own window; window positions persist across updates.",
    ],
    demo: "peek-tabs",
    tip: "Shortcuts: ⌘1–9 switch tabs, ⌘T opens a new tab, ⌘W closes the active tab, ⌘⇧T reopens the last closed tab.",
  },
  {
    id: "status-shortcuts",
    title: "Live Status Pills & Quick Actions",
    badge: "Workflow",
    icon: CompassIcon,
    selector: '[data-slot="sidebar-content"]',
    preferredSide: "right",
    summary: "Track background runs at a glance and act without opening extra menus.",
    bullets: [
      "Hold ⌘ to show ⌘1–9 jump badges cleanly in place of sidebar chat icons.",
      "Right-click any chat for Make a copy, Move to project, Open in new window, Archive, or Delete.",
    ],
    demo: "status-pills",
  },
  {
    id: "side-chats",
    title: "Side Chats & Add to Chat",
    badge: "Chat",
    icon: MessageSquarePlusIcon,
    selector: '[data-m3-tour="header-side-chat"]',
    preferredSide: "bottom",
    summary: "Spin off a quick tangent or deep dive without cluttering your main thread.",
    bullets: [
      "Open a side chat from the header icon or by typing /side.",
      "Click Add to chat to attach the side chat as a referenced context chip for your main agent to read on demand.",
      "Drag a side-chat tab into its own window and dock it back directly into its parent conversation. When focused inside a side chat, ⌘W and ⌘T act on that side chat.",
    ],
  },
  {
    id: "private-vault",
    title: "Private Chats, AES-256 Vault & Touch ID",
    badge: "Privacy",
    icon: LockIcon,
    selector: '[data-testid="private-mode-header-trigger"]',
    preferredSide: "bottom",
    summary: "Keep sensitive chats strictly on your Mac, even before sending message #1.",
    bullets: [
      "Turn On Private Mode to restrict a chat to local LM Studio models and isolate it from cloud agents.",
      "Add Password / Touch ID Lock to seal the full chat on disk with AES-256-GCM; Touch ID unlocks it in place without reloading the app.",
    ],
    tip: "Zero-knowledge encryption has no password reset: if lost, a sealed chat cannot be recovered. Save your password in Apple Passwords or Touch ID Keychain.",
  },
  {
    id: "shared-drive",
    title: "Shared Chats & Projects (Google Drive)",
    badge: "Collaboration",
    icon: UsersIcon,
    selector: '[data-testid="chat-header-share-btn"]',
    preferredSide: "bottom",
    summary:
      "Collaborate with teammates using your own Google Drive, with zero third-party cloud storage.",
    bullets: [
      "Share any chat or project folder by email or link (new chats inside a shared folder auto-share). Connect multiple Google accounts in Settings → Connections.",
      "Toggle People in the composer footer to message collaborators directly without waking the AI.",
      "Highlight text to leave author-colored comments (click any comment to jump straight to it), or use Transfer ownership / Delete for me when handing off.",
    ],
    settingsLink: { label: "Open Connections", to: "/settings/connections" },
  },
  {
    id: "models-local",
    title: "Models, Local AI & Auto-Failover",
    badge: "Models",
    icon: CpuIcon,
    selector: "[data-composer-footer]",
    preferredSide: "top",
    summary:
      "Your cloud providers are set up on first launch; switch models or add offline AI anytime.",
    bullets: [
      "Open the model picker for collapsible Liquid Glass provider folders and indented model rows.",
      "Download and run offline models (Qwen, Gemma, and more) via LM Studio with RAM-safe sizing and idle auto-unload.",
      "Connect multiple cloud accounts for automatic usage-limit failover.",
    ],
    settingsLink: { label: "Open Providers", to: "/settings/providers" },
  },
  {
    id: "power-tools",
    title: "Keep Mac Awake, Live Screen & SnapShot",
    badge: "Mac Tools",
    icon: CoffeeIcon,
    selector: '[data-m3-tour="composer-keep-awake"]',
    preferredSide: "top",
    summary: "Purpose-built macOS controls for long-running and visual agent tasks.",
    bullets: [
      "Click the coffee mug in the composer bar to keep your Mac awake (caffeinate) while agents work.",
      "Watch live 24 fps Mac tasks in the Screen view box without losing control of your machine.",
      "Double-tap Shift anywhere to launch SnapShot screen capture and drop annotated screenshots straight into chat.",
    ],
    settingsLink: { label: "Open SnapShot settings", to: "/settings/snap-shot" },
  },
  {
    id: "archive-trash",
    title: "Archive vs. 30-Day Recently Deleted",
    badge: "Organization",
    icon: Trash2Icon,
    selector: '[data-slot="sidebar-footer"]',
    preferredSide: "right",
    summary: "Keep your sidebar clean without risking accidental data loss.",
    bullets: [
      "Archive tucks finished chats out of your sidebar forever while keeping them searchable and intact.",
      "Delete closes open tabs automatically and moves chats or side chats into Settings → Recently deleted for 30 days with instant Undo.",
    ],
    settingsLink: { label: "Open Recently deleted", to: "/settings/recently-deleted" },
  },
  {
    id: "themes-finish",
    title: "Narenj, Espresso Gold & Glass Opacity",
    badge: "Finish",
    icon: PaletteIcon,
    summary: "Tailor M3 Code's look while keeping idle GPU usage at 0%.",
    bullets: [
      "Try Narenj (warm espresso + anodized orange) or Espresso Gold (warm espresso + burnished gold) in Dark or Light mode.",
      "Adjust the Glass opacity slider in Settings → Appearance to dial translucency across every theme.",
      "Reopen this tour or the Setup Guide anytime from Settings → General.",
    ],
    settingsLink: { label: "Open Appearance", to: "/settings/appearance" },
  },
];

const useM3GuidedTourStore = create<{
  readonly open: boolean;
  readonly index: number;
  readonly pausedIndex: number | null;
}>(() => ({ open: false, index: 0, pausedIndex: null }));

export function openM3GuidedTour(startIndex = 0): void {
  const clamped = Math.max(0, Math.min(TOUR_STEPS.length - 1, startIndex));
  useM3GuidedTourStore.setState({ open: true, index: clamped, pausedIndex: null });
}

export function pauseM3GuidedTour(): void {
  const { index } = useM3GuidedTourStore.getState();
  useM3GuidedTourStore.setState({ open: false, pausedIndex: index });
}

export function resumeM3GuidedTour(): void {
  const { pausedIndex, index } = useM3GuidedTourStore.getState();
  const target = pausedIndex ?? index;
  useM3GuidedTourStore.setState({ open: true, index: target, pausedIndex: null });
}

export function closeM3GuidedTour(): void {
  useM3GuidedTourStore.setState({ open: false, index: 0, pausedIndex: null });
}

interface Rect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

function measureTarget(selector: string | undefined): Rect | null {
  if (!selector || typeof window === "undefined") return null;
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return null;
  if (
    rect.bottom < 0 ||
    rect.top > window.innerHeight ||
    rect.right < 0 ||
    rect.left > window.innerWidth
  ) {
    return null;
  }
  const pad = 4;
  const left = Math.max(4, Math.round(rect.left - pad));
  const top = Math.max(4, Math.round(rect.top - pad));
  const right = Math.min(window.innerWidth - 4, Math.round(rect.right + pad));
  const bottom = Math.min(window.innerHeight - 4, Math.round(rect.bottom + pad));
  return {
    top,
    left,
    width: Math.max(8, right - left),
    height: Math.max(8, bottom - top),
  };
}

function computeCardPosition(
  target: Rect | null,
  preferredSide: TourStep["preferredSide"],
): CSSProperties {
  if (typeof window === "undefined") {
    return { top: "50%", left: "50%", transform: "translate(-50%, -50%)" };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cardWidth = Math.min(404, vw - 24);
  const estimatedHeight = 380;
  const margin = 12;
  const gap = 14;

  if (!target || vw < 560) {
    return {
      width: cardWidth,
      top: "50%",
      left: "50%",
      transform: "translate(-50%, -50%)",
    };
  }

  const clampX = (x: number) => Math.max(margin, Math.min(vw - cardWidth - margin, x));
  const clampY = (y: number) => Math.max(margin, Math.min(vh - estimatedHeight - margin, y));

  const fitsRight = target.left + target.width + gap + cardWidth <= vw - margin;
  const fitsLeft = target.left - gap - cardWidth >= margin;
  const fitsBottom = target.top + target.height + gap + estimatedHeight <= vh - margin;
  const fitsTop = target.top - gap - estimatedHeight >= margin;

  const order: ReadonlyArray<"right" | "left" | "bottom" | "top"> =
    preferredSide === "right"
      ? ["right", "bottom", "left", "top"]
      : preferredSide === "left"
        ? ["left", "bottom", "right", "top"]
        : preferredSide === "top"
          ? ["top", "bottom", "right", "left"]
          : ["bottom", "top", "right", "left"];

  for (const side of order) {
    if (side === "right" && fitsRight) {
      return {
        width: cardWidth,
        left: target.left + target.width + gap,
        top: clampY(target.top),
      };
    }
    if (side === "left" && fitsLeft) {
      return {
        width: cardWidth,
        left: target.left - gap - cardWidth,
        top: clampY(target.top),
      };
    }
    if (side === "bottom" && fitsBottom) {
      return {
        width: cardWidth,
        left: clampX(target.left + target.width / 2 - cardWidth / 2),
        top: target.top + target.height + gap,
      };
    }
    if (side === "top" && fitsTop) {
      return {
        width: cardWidth,
        left: clampX(target.left + target.width / 2 - cardWidth / 2),
        top: Math.max(margin, target.top - gap - estimatedHeight),
      };
    }
  }

  return {
    width: cardWidth,
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
  };
}

function StatusPillsPreview() {
  return (
    <div
      className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 px-2.5 py-2"
      style={{ background: "color-mix(in oklab, var(--card) 75%, transparent)" }}
    >
      <span className="m3-status-pill m3-status-pill-working inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-[11px] font-medium text-foreground">
        <span className="m3-status-pill-dot size-1.5 rounded-full" />
        Working
      </span>
      <span className="m3-status-pill m3-status-pill-waiting inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-[11px] font-medium text-foreground">
        <span className="m3-status-pill-dot size-1.5 rounded-full" />
        Waiting
      </span>
      <span className="m3-status-pill m3-status-pill-done inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-[11px] font-medium text-foreground">
        <span className="m3-status-pill-dot size-1.5 rounded-full" />
        Done
      </span>
    </div>
  );
}

function HoverRenamePractice() {
  const [label, setLabel] = useState("Q4 Release Plan");
  const [editing, setEditing] = useState(false);

  return (
    <div
      className="space-y-1.5 rounded-xl border border-border/60 p-2.5"
      style={{ background: "color-mix(in oklab, var(--card) 75%, transparent)" }}
    >
      <div className="text-[10.5px] font-medium text-muted-foreground">
        Try it: hover the chat icon and click the pencil to rename
      </div>
      <div className="flex h-8 items-center gap-2 rounded-lg bg-foreground/5 px-2">
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label="Try hover rename"
          className="m3-chat-icon-vessel group/demo relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-primary/15 hover:text-primary"
        >
          <MessageSquareIcon className="size-3 transition-all duration-150 group-hover/demo:scale-75 group-hover/demo:opacity-0" />
          <PencilIcon className="absolute size-2.5 scale-75 opacity-0 transition-all duration-150 group-hover/demo:scale-100 group-hover/demo:opacity-100" />
        </button>
        {editing ? (
          <input
            autoFocus
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            onBlur={() => setEditing(false)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === "Escape") {
                event.stopPropagation();
                setEditing(false);
              }
            }}
            className="h-6 min-w-0 flex-1 rounded bg-background px-1.5 text-xs text-foreground outline-none ring-1 ring-primary/60"
          />
        ) : (
          <span className="truncate text-xs font-medium text-foreground">{label}</span>
        )}
      </div>
    </div>
  );
}

const DEMO_CHATS = ["API Latency Notes", "Design Review", "Release Checklist"] as const;

function PeekTabsPractice() {
  const [pinnedTabs, setPinnedTabs] = useState<ReadonlyArray<string>>(["API Latency Notes"]);
  const [peekTab, setPeekTab] = useState<string | null>(null);
  const [active, setActive] = useState<string>("API Latency Notes");

  const handleSingleClick = (name: string) => {
    setActive(name);
    if (!pinnedTabs.includes(name)) {
      setPeekTab(name);
    }
  };

  const handleDoubleClick = (name: string) => {
    setActive(name);
    if (!pinnedTabs.includes(name)) {
      setPinnedTabs((prev) => [...prev, name]);
    }
    if (peekTab === name) {
      setPeekTab(null);
    }
  };

  return (
    <div
      className="space-y-2 rounded-xl border border-border/60 p-2.5"
      style={{ background: "color-mix(in oklab, var(--card) 75%, transparent)" }}
    >
      <div className="text-[10.5px] font-medium text-muted-foreground">
        Try it: single-click a chat to peek, double-click to keep its tab
      </div>
      {/* Mini tab strip */}
      <div className="flex flex-wrap items-center gap-1 border-b border-border/60 pb-1.5">
        {pinnedTabs.map((name) => (
          <span
            key={name}
            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-medium ${
              active === name
                ? "border-primary/50 bg-primary/15 text-foreground"
                : "border-border/60 bg-background/60 text-muted-foreground"
            }`}
          >
            {name}
          </span>
        ))}
        {peekTab ? (
          <span
            className={`inline-flex items-center rounded-md border border-dashed px-2 py-0.5 text-[10.5px] italic ${
              active === peekTab
                ? "border-primary/50 bg-primary/10 text-foreground"
                : "border-border/60 text-muted-foreground"
            }`}
          >
            {peekTab}
          </span>
        ) : null}
      </div>
      {/* Mini sidebar list */}
      <div className="flex flex-col gap-1">
        {DEMO_CHATS.map((name) => {
          const isCurrent = active === name;
          const isPinned = pinnedTabs.includes(name);
          return (
            <button
              key={name}
              type="button"
              onClick={() => handleSingleClick(name)}
              onDoubleClick={() => handleDoubleClick(name)}
              className={`flex cursor-pointer items-center justify-between rounded-md px-2 py-1 text-left text-[11px] transition-colors ${
                isCurrent
                  ? "bg-primary/15 font-medium text-foreground"
                  : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
              }`}
            >
              <span className="truncate">{name}</span>
              <span className="shrink-0 text-[10px] opacity-75">
                {isPinned ? "Pinned" : peekTab === name ? "Peeking" : "Click / 2×"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function M3GuidedTourHost() {
  const open = useM3GuidedTourStore((s) => s.open);
  const index = useM3GuidedTourStore((s) => s.index);
  const pausedIndex = useM3GuidedTourStore((s) => s.pausedIndex);
  const navigate = useNavigate();
  const closeAppModal = useCloseAppModal();
  const [targetRect, setTargetRect] = useState<Rect | null>(null);

  const step = TOUR_STEPS[index] ?? TOUR_STEPS[0]!;
  const isFirst = index === 0;
  const isLast = index === TOUR_STEPS.length - 1;

  const refreshRect = useCallback(() => {
    setTargetRect(measureTarget(step.selector));
  }, [step.selector]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to viewport resize/scroll and keyboard shortcuts while the spotlight overlay is open
  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(refreshRect);
    const timer = window.setTimeout(refreshRect, 140);
    const onResize = () => refreshRect();
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        closeM3GuidedTour();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        if (index >= TOUR_STEPS.length - 1) closeM3GuidedTour();
        else useM3GuidedTourStore.setState({ index: index + 1 });
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (index > 0) useM3GuidedTourStore.setState({ index: index - 1 });
      }
    };
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("scroll", onResize, { passive: true, capture: true });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, index, refreshRect]);

  if (typeof document === "undefined") return null;

  // Compact floating Resume pill while user inspects a Settings page linked from the tour.
  if (!open && pausedIndex !== null) {
    const pausedStep = TOUR_STEPS[pausedIndex] ?? TOUR_STEPS[0]!;
    return createPortal(
      <div
        data-testid="m3-guided-tour-resume"
        className="fixed right-4 bottom-4 z-[10002] flex items-center gap-1.5 rounded-full border p-1 ps-3 shadow-xl"
        style={{
          background: "color-mix(in oklab, var(--popover) 94%, var(--background))",
          borderColor: "color-mix(in oklab, var(--primary) 42%, var(--border))",
          backdropFilter: "blur(20px) saturate(140%)",
          WebkitBackdropFilter: "blur(20px) saturate(140%)",
        }}
      >
        <button
          type="button"
          onClick={() => {
            void closeAppModal();
            window.setTimeout(() => resumeM3GuidedTour(), 80);
          }}
          className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-foreground transition-colors hover:text-primary"
        >
          <PlayIcon aria-hidden className="size-3 fill-primary text-primary" />
          <span>
            Resume tour ({pausedIndex + 1}/{TOUR_STEPS.length}: {pausedStep.title})
          </span>
        </button>
        <button
          type="button"
          aria-label="End tour"
          onClick={closeM3GuidedTour}
          className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
        >
          <XIcon aria-hidden className="size-3" />
        </button>
      </div>,
      document.body,
    );
  }

  if (!open) return null;

  const cardStyle = computeCardPosition(targetRect, step.preferredSide);
  const StepIcon = step.icon;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`M3 Code Guided Tour: ${step.title}`}
      data-testid="m3-guided-tour"
      className="fixed inset-0 z-[10002]"
    >
      {/* Backdrop: click outside to dismiss */}
      <div
        aria-hidden="true"
        onClick={closeM3GuidedTour}
        className="fixed inset-0"
        style={{
          background: targetRect ? "transparent" : "rgba(0, 0, 0, 0.44)",
        }}
      />

      {/* Static spotlight cutout ring around the highlighted UI control (0% idle GPU) */}
      {targetRect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-lg transition-[top,left,width,height] duration-200 ease-out"
          style={{
            top: targetRect.top,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height,
            boxShadow:
              "0 0 0 9999px rgba(0, 0, 0, 0.46), 0 0 0 2px var(--primary), inset 0 0 0 1px color-mix(in srgb, white 22%, transparent)",
          }}
        />
      ) : null}

      {/* Floating Liquid Glass Tour Card */}
      <div
        className="fixed flex max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-2xl border p-4 shadow-2xl"
        style={{
          ...cardStyle,
          background: "color-mix(in oklab, var(--popover) 94%, var(--background))",
          borderColor: "color-mix(in oklab, var(--primary) 34%, var(--border))",
          boxShadow:
            "0 22px 60px -14px rgba(0, 0, 0, 0.55), inset 0 1px 0 color-mix(in srgb, white 14%, transparent)",
          backdropFilter: "blur(24px) saturate(140%)",
          WebkitBackdropFilter: "blur(24px) saturate(140%)",
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="flex size-8 shrink-0 items-center justify-center rounded-xl border text-primary"
              style={{
                background: "color-mix(in oklab, var(--primary) 16%, transparent)",
                borderColor: "color-mix(in oklab, var(--primary) 34%, transparent)",
              }}
            >
              <StepIcon aria-hidden className="size-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[10.5px] font-semibold tracking-wide text-primary uppercase">
                  {step.badge}
                </span>
                <span className="text-[10.5px] text-muted-foreground tabular-nums">
                  {index + 1} / {TOUR_STEPS.length}
                </span>
              </div>
              <h3 className="truncate text-sm font-semibold text-foreground">{step.title}</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={closeM3GuidedTour}
            aria-label="Close tour"
            className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
          >
            <XIcon aria-hidden className="size-3.5" />
          </button>
        </div>

        <div className="mt-2.5 min-h-0 flex-1 space-y-2.5 overflow-y-auto text-xs leading-relaxed text-muted-foreground">
          <p className="text-foreground/90">{step.summary}</p>
          <ul className="space-y-1.5 ps-4">
            {step.bullets.map((bullet) => (
              <li key={bullet} className="list-disc">
                {bullet}
              </li>
            ))}
          </ul>
          {step.demo === "status-pills" ? <StatusPillsPreview /> : null}
          {step.demo === "hover-rename" ? <HoverRenamePractice /> : null}
          {step.demo === "peek-tabs" ? <PeekTabsPractice /> : null}
          {step.tip ? (
            <p
              className="rounded-xl border px-2.5 py-2 text-[11.5px] leading-snug text-foreground/85"
              style={{
                background: "color-mix(in oklab, var(--primary) 9%, transparent)",
                borderColor: "color-mix(in oklab, var(--primary) 24%, transparent)",
              }}
            >
              {step.tip}
            </p>
          ) : null}
          {step.settingsLink ? (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  const dest = step.settingsLink!.to;
                  pauseM3GuidedTour();
                  void navigate({ to: dest as "/settings/general" });
                }}
              >
                {step.settingsLink.label}
              </Button>
              <span className="text-[10.5px] text-muted-foreground/80">
                Tour pauses here so you can resume
              </span>
            </div>
          ) : null}
        </div>

        {/* Footer navigation */}
        <div className="mt-3.5 space-y-2 border-t border-border/60 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1" aria-label="Tour progress">
              {TOUR_STEPS.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => useM3GuidedTourStore.setState({ index: idx })}
                  aria-label={`Jump to step ${idx + 1}: ${item.title}`}
                  className="h-1.5 cursor-pointer rounded-full transition-all duration-150"
                  style={{
                    width: idx === index ? "14px" : "5px",
                    background:
                      idx === index
                        ? "var(--primary)"
                        : idx < index
                          ? "color-mix(in oklab, var(--primary) 48%, transparent)"
                          : "color-mix(in oklab, var(--foreground) 18%, transparent)",
                  }}
                />
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {!isLast ? (
                <Button type="button" size="xs" variant="ghost" onClick={closeM3GuidedTour}>
                  Skip
                </Button>
              ) : null}
              {!isFirst ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => useM3GuidedTourStore.setState({ index: index - 1 })}
                >
                  <ArrowLeftIcon aria-hidden className="size-3" />
                  Back
                </Button>
              ) : null}
              <Button
                type="button"
                size="xs"
                variant="default"
                onClick={() => {
                  if (isLast) closeM3GuidedTour();
                  else useM3GuidedTourStore.setState({ index: index + 1 });
                }}
              >
                {isLast ? "Done" : "Next"}
                {!isLast ? <ArrowRightIcon aria-hidden className="size-3" /> : null}
              </Button>
            </div>
          </div>
          <div className="text-[10.5px] text-muted-foreground/75">
            Reopen this tour anytime in Settings → General.
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
