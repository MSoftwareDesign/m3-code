import type { PeekabooHealthStatus } from "@t3tools/contracts";
import { useLocation } from "@tanstack/react-router";
import {
  AppWindowIcon,
  BellIcon,
  CheckCircle2Icon,
  CheckIcon,
  CircleAlertIcon,
  CopyIcon,
  CpuIcon,
  GitBranchIcon,
  LayersIcon,
  MessageSquarePlusIcon,
  MonitorIcon,
  PaletteIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TerminalIcon,
  Trash2Icon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { create } from "zustand";

import { useClientSettings, useClientSettingsHydrated } from "../../hooks/useSettings";
import { readLocalApi } from "../../localApi";
import { Button } from "../ui/button";

const TUTORIAL_STORAGE_KEY = "m3.setupTutorialCompleted.v1";
const PEEKABOO_PREF_KEY = "m3.peekabooSetupChoice.v1";
const PEEKABOO_INSTALL_CMD = "brew install peekaboo";

type PeekabooChoice = "skip" | "install";

function readPeekabooChoice(): PeekabooChoice {
  if (typeof window === "undefined") return "skip";
  try {
    return window.localStorage.getItem(PEEKABOO_PREF_KEY) === "install" ? "install" : "skip";
  } catch {
    return "skip";
  }
}

function writePeekabooChoice(choice: PeekabooChoice): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PEEKABOO_PREF_KEY, choice);
  } catch {
    // Ignore storage errors.
  }
}

const useM3TutorialStore = create<{
  readonly open: boolean;
  readonly step: number;
}>(() => ({ open: false, step: 0 }));

export function openM3SetupTutorial(): void {
  useM3TutorialStore.setState({ open: true, step: 0 });
}

function closeTutorial(markCompleted: boolean): void {
  if (markCompleted && typeof window !== "undefined") {
    try {
      window.localStorage.setItem(TUTORIAL_STORAGE_KEY, "1");
    } catch {
      // Ignore storage errors in restricted contexts.
    }
  }
  useM3TutorialStore.setState({ open: false, step: 0 });
}

const STEPS = [
  {
    id: "welcome",
    title: "Welcome to M3 Code",
    subtitle: "Make M3 Code your own.",
    icon: SparklesIcon,
  },
  {
    id: "permissions",
    title: "Mac Permissions",
    subtitle: "All optional — turn on only what you want to use.",
    icon: ShieldCheckIcon,
  },
  {
    id: "models",
    title: "AI & Smart Failover",
    subtitle: "Multi-account cloud AI, offline local models, and automatic switching.",
    icon: CpuIcon,
  },
  {
    id: "workflow",
    title: "Side Chats & Safety",
    subtitle: "Designed to stay fast, readable, and hard to lose work in.",
    icon: MessageSquarePlusIcon,
  },
  {
    id: "ready",
    title: "You're All Set",
    subtitle: "Four shortcuts worth remembering.",
    icon: LayersIcon,
  },
] as const;

const GLASS_PANEL_STYLE: CSSProperties = {
  background: [
    "radial-gradient(120% 80% at 10% 0%, color-mix(in oklab, var(--primary) 16%, transparent) 0%, transparent 58%)",
    "radial-gradient(90% 70% at 95% 100%, color-mix(in oklab, var(--primary) 9%, transparent) 0%, transparent 55%)",
    "color-mix(in oklab, var(--card) 72%, transparent)",
  ].join(", "),
  borderColor: "color-mix(in oklab, var(--foreground) 14%, transparent)",
  boxShadow: [
    "0 28px 80px -24px rgba(0, 0, 0, 0.52)",
    "inset 0 1px 0 0 color-mix(in oklab, white 20%, transparent)",
    "inset 0 -1px 0 0 color-mix(in oklab, var(--foreground) 6%, transparent)",
  ].join(", "),
  backdropFilter: "blur(28px) saturate(165%)",
  WebkitBackdropFilter: "blur(28px) saturate(165%)",
};

const GLASS_TILE_STYLE: CSSProperties = {
  background: "color-mix(in oklab, var(--foreground) 4.5%, transparent)",
  borderColor: "color-mix(in oklab, var(--foreground) 10%, transparent)",
  boxShadow: "inset 0 1px 0 0 color-mix(in oklab, white 8%, transparent)",
};

const GLASS_TILE_ACTIVE_STYLE: CSSProperties = {
  background: "color-mix(in oklab, var(--primary) 14%, transparent)",
  borderColor: "color-mix(in oklab, var(--primary) 48%, transparent)",
  boxShadow: "inset 0 1px 0 0 color-mix(in oklab, white 12%, transparent)",
};

const GLASS_ICON_PILL_STYLE: CSSProperties = {
  background: "color-mix(in oklab, var(--primary) 16%, transparent)",
  borderColor: "color-mix(in oklab, var(--primary) 30%, transparent)",
  boxShadow: "inset 0 1px 0 0 color-mix(in oklab, white 14%, transparent)",
};

function GlassFeatureTile({
  icon: Icon,
  title,
  meta,
  children,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly meta?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex gap-3.5 rounded-2xl border p-4" style={GLASS_TILE_STYLE}>
      <span
        className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-xl border text-primary"
        style={GLASS_ICON_PILL_STYLE}
      >
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <div className="text-[13.5px] font-semibold tracking-tight text-foreground">{title}</div>
          {meta ? <span className="text-[11px] font-medium text-primary/90">{meta}</span> : null}
        </div>
        <p className="text-[12.5px] leading-relaxed text-foreground/75">{children}</p>
      </div>
    </div>
  );
}

export function M3SetupTutorialHost() {
  const { open, step } = useM3TutorialStore();
  const pathname = useLocation({ select: (location) => location.pathname });
  const hydrated = useClientSettingsHydrated();
  const onboardingCompletedAt = useClientSettings((s) => s.onboardingCompletedAt);
  const [peekabooChoice, setPeekabooChoice] = useState<PeekabooChoice>(() => readPeekabooChoice());
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [peekabooStatus, setPeekabooStatus] = useState<PeekabooHealthStatus | null>(null);
  const [permError, setPermError] = useState<string | null>(null);
  const [checkingPerms, setCheckingPerms] = useState(false);

  const isWelcome = pathname === "/welcome";

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("tutorial") === "1") {
      useM3TutorialStore.setState({ open: true, step: 0 });
      return;
    }
    // Wait until initial onboarding finishes so this guide never covers the /welcome screen.
    if (!hydrated || onboardingCompletedAt === null || isWelcome) return;
    try {
      const done = window.localStorage.getItem(TUTORIAL_STORAGE_KEY) === "1";
      if (!done) {
        useM3TutorialStore.setState({ open: true, step: 0 });
      }
    } catch {
      // Ignore storage errors.
    }
  }, [hydrated, onboardingCompletedAt, isWelcome]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeTutorial(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!open) return null;

  const current = STEPS[step] ?? STEPS[0];
  const isFirst = step === 0;
  const isLast = step === STEPS.length - 1;

  const selectPeekabooChoice = (choice: PeekabooChoice) => {
    setPeekabooChoice(choice);
    writePeekabooChoice(choice);
    setPermError(null);
  };

  const copyInstallCommand = async () => {
    try {
      await navigator.clipboard.writeText(PEEKABOO_INSTALL_CMD);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      setPermError(`Copy failed. Run this in Terminal: ${PEEKABOO_INSTALL_CMD}`);
    }
  };

  const openPane = async (pane: "screen-recording" | "accessibility", label: string) => {
    setPermError(null);
    try {
      const api = readLocalApi();
      const opened = api
        ? await api.shell.openSystemSettings(pane)
        : await window.desktopBridge?.openSystemSettings(pane);
      if (!opened) {
        setPermError(
          `Open macOS System Settings → Privacy & Security → ${label} to manage this permission.`,
        );
      }
    } catch {
      setPermError(
        `Could not open System Settings automatically. Check Privacy & Security → ${label}.`,
      );
    }
  };

  const runPermissionCheck = async () => {
    const checker = window.desktopBridge?.checkPeekabooStatus;
    if (!checker) {
      setPermError(
        "Live check is available in the M3 Code Mac app. You can also run `peekaboo permissions status --json` in Terminal.",
      );
      return;
    }
    setCheckingPerms(true);
    setPermError(null);
    try {
      const result = await checker();
      setPeekabooStatus(result);
      if (result.error) setPermError(result.error);
    } catch (error) {
      setPermError(error instanceof Error ? error.message : "Could not check Peekaboo status.");
    } finally {
      setCheckingPerms(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-5 backdrop-blur-md"
      style={{
        background: "color-mix(in oklab, var(--background) 42%, rgba(0, 0, 0, 0.28))",
      }}
      role="dialog"
      aria-modal="true"
      aria-label="M3 Code setup tutorial"
    >
      <div
        className="flex w-full max-w-[40rem] flex-col overflow-hidden rounded-[26px] border text-foreground"
        style={GLASS_PANEL_STYLE}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-7 pt-6 pb-4">
          <div className="flex items-start gap-3.5">
            <span
              className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-2xl border text-primary"
              style={GLASS_ICON_PILL_STYLE}
            >
              <current.icon className="size-5" aria-hidden />
            </span>
            <div className="space-y-0.5">
              <div className="flex items-center gap-2.5">
                <h2 className="text-lg font-semibold tracking-tight text-foreground">
                  {current.title}
                </h2>
                <span
                  className="rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums text-foreground/70"
                  style={GLASS_TILE_STYLE}
                >
                  {step + 1} / {STEPS.length}
                </span>
              </div>
              <p className="text-[13px] text-foreground/70">{current.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => closeTutorial(true)}
            aria-label="Skip tutorial"
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground/60 transition-colors hover:bg-foreground/10 hover:text-foreground"
          >
            <XIcon className="size-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-[310px] space-y-3 px-7 py-2">
          {step === 0 ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <GlassFeatureTile icon={AppWindowIcon} title="Pop-out windows">
                Right-click any chat, drag it off the sidebar, or press{" "}
                <strong className="font-semibold text-foreground">⌘⇧N</strong>.
              </GlassFeatureTile>
              <GlassFeatureTile icon={MessageSquarePlusIcon} title="Upgraded side chats">
                Open in split view or their own window. Refresh context silently anytime.
              </GlassFeatureTile>
              <GlassFeatureTile icon={Trash2Icon} title="30-day Recently deleted">
                Deleted chats and side chats stay recoverable with Undo and Restore.
              </GlassFeatureTile>
              <GlassFeatureTile icon={MonitorIcon} title="Live Screen & offline AI">
                Smooth 24 fps preview during Mac tasks, plus auto-starting LM Studio.
              </GlassFeatureTile>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="space-y-3">
              <div className="divide-y rounded-2xl border" style={GLASS_TILE_STYLE}>
                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <div>
                    <div className="text-[13.5px] font-semibold text-foreground">
                      Screen Recording
                    </div>
                    <div className="text-[12px] text-foreground/70">
                      For the live 24 fps Screen view box and SnapShot.
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0 rounded-xl"
                    onClick={() => void openPane("screen-recording", "Screen Recording")}
                  >
                    Open
                  </Button>
                </div>
                <div
                  className="flex items-center justify-between gap-4 px-4 py-3"
                  style={{ borderColor: "color-mix(in oklab, var(--foreground) 8%, transparent)" }}
                >
                  <div>
                    <div className="text-[13.5px] font-semibold text-foreground">Accessibility</div>
                    <div className="text-[12px] text-foreground/70">
                      Lets Mac automation tools interact with native apps.
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0 rounded-xl"
                    onClick={() => void openPane("accessibility", "Accessibility")}
                  >
                    Open
                  </Button>
                </div>
              </div>

              <div className="space-y-2.5 rounded-2xl border p-4" style={GLASS_TILE_STYLE}>
                <div className="space-y-0.5">
                  <div className="text-[13px] font-semibold text-foreground">
                    Peekaboo <span className="font-normal text-foreground/60">· Optional</span>
                  </div>
                  <p className="text-[12px] text-foreground/70">
                    Codex has its own Mac helper. Add Peekaboo only if local models should click
                    native apps.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => selectPeekabooChoice("skip")}
                    className="cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors"
                    style={peekabooChoice === "skip" ? GLASS_TILE_ACTIVE_STYLE : GLASS_TILE_STYLE}
                  >
                    <div className="text-[12.5px] font-semibold text-foreground">Skip for now</div>
                    <div className="text-[11px] text-foreground/65">Add anytime later</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => selectPeekabooChoice("install")}
                    className="cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors"
                    style={
                      peekabooChoice === "install" ? GLASS_TILE_ACTIVE_STYLE : GLASS_TILE_STYLE
                    }
                  >
                    <div className="text-[12.5px] font-semibold text-foreground">
                      Set up Peekaboo
                    </div>
                    <div className="text-[11px] text-foreground/65">Guided install steps</div>
                  </button>
                </div>

                {peekabooChoice === "install" ? (
                  <div
                    className="space-y-2 border-t pt-2.5"
                    style={{
                      borderColor: "color-mix(in oklab, var(--foreground) 8%, transparent)",
                    }}
                  >
                    <div
                      className="flex items-center gap-2 rounded-xl border px-3 py-2 font-mono text-[11.5px]"
                      style={{
                        background: "color-mix(in oklab, var(--background) 60%, transparent)",
                        borderColor: "color-mix(in oklab, var(--foreground) 12%, transparent)",
                      }}
                    >
                      <TerminalIcon className="size-3.5 shrink-0 text-primary" />
                      <code className="min-w-0 flex-1 truncate text-foreground">
                        {PEEKABOO_INSTALL_CMD}
                      </code>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 gap-1 rounded-lg px-2 text-[11px]"
                        onClick={() => void copyInstallCommand()}
                      >
                        {copiedCmd ? (
                          <>
                            <CheckIcon className="size-3 text-emerald-500" />
                            Copied
                          </>
                        ) : (
                          <>
                            <CopyIcon className="size-3" />
                            Copy
                          </>
                        )}
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-foreground/70">
                      <span>Run in Terminal (macOS 15+), enable switches above, then check:</span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 rounded-xl px-2.5 text-xs"
                        disabled={checkingPerms}
                        onClick={() => void runPermissionCheck()}
                      >
                        <RefreshCwIcon
                          className={`mr-1.5 size-3 ${checkingPerms ? "animate-spin" : ""}`}
                        />
                        Check status
                      </Button>
                    </div>
                    {peekabooStatus && !permError ? (
                      <div className="inline-flex items-center gap-1.5 text-[12px] text-foreground/80">
                        {peekabooStatus.available &&
                        peekabooStatus.permissions.every((p) => !p.isRequired || p.isGranted) ? (
                          <>
                            <CheckCircle2Icon className="size-3.5 text-emerald-500" />
                            Ready ({peekabooStatus.socketName ?? "local"})
                          </>
                        ) : (
                          <>
                            <CircleAlertIcon className="size-3.5 text-amber-500" />
                            Permissions still needed
                          </>
                        )}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {permError ? (
                <p className="rounded-xl border border-amber-500/30 bg-amber-500/12 px-3.5 py-2 text-[12px] text-amber-700 dark:text-amber-300">
                  {permError}
                </p>
              ) : null}
            </div>
          ) : null}

          {step === 2 ? (
            <div className="space-y-3">
              <GlassFeatureTile
                icon={CpuIcon}
                title="Multiple Cloud Accounts"
                meta="Settings → Providers"
              >
                Sign into Codex, Antigravity, or Claude — even two accounts of the same provider,
                each with its own color badge and usage bar.
              </GlassFeatureTile>
              <GlassFeatureTile
                icon={SparklesIcon}
                title="Offline Local AI"
                meta="Settings → Providers"
              >
                Pick an LM Studio model and M3 starts it automatically, sets RAM-safe context sizes,
                and unloads it when idle.
              </GlassFeatureTile>
              <GlassFeatureTile
                icon={GitBranchIcon}
                title="Smart Limit Switching"
                meta="Settings → Threads"
              >
                <strong className="font-semibold text-foreground">Fallback model</strong> handles{" "}
                <em>new</em> chats when your default is out of usage.{" "}
                <strong className="font-semibold text-foreground">When a usage limit is hit</strong>{" "}
                handles <em>mid-task</em> failover — drag to reorder providers and cap local AI by
                task complexity.
              </GlassFeatureTile>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <GlassFeatureTile icon={MessageSquarePlusIcon} title="Side Chats">
                  Type <strong className="font-semibold text-foreground">/side</strong> anywhere.
                  Rename inline, refresh context quietly, or drag the tab into its own window.
                </GlassFeatureTile>
                <GlassFeatureTile icon={Trash2Icon} title="Safe Close & Trash">
                  Side chats confirm before closing. Deleted chats stay in{" "}
                  <strong className="font-semibold text-foreground">Recently deleted</strong> for 30
                  days.
                </GlassFeatureTile>
                <GlassFeatureTile
                  icon={BellIcon}
                  title="Completion Chimes"
                  meta="General → Notifications"
                >
                  Pick Glass, Ping, Chime, Subtle, or Default. Sound plays for the open chat too.
                </GlassFeatureTile>
                <GlassFeatureTile
                  icon={PaletteIcon}
                  title="Theme-Matched Colors"
                  meta="Appearance & Diffs"
                >
                  Match your side-chat color to any theme and enjoy blue/orange diffs by default.
                </GlassFeatureTile>
              </div>
              <p className="px-1 text-[12px] text-foreground/65">
                Tip: Settings now remembers your last page, search query, and scroll position when
                you hop back to a chat.
              </p>
            </div>
          ) : null}

          {step === 4 ? (
            <div className="space-y-4">
              <div className="divide-y rounded-2xl border" style={GLASS_TILE_STYLE}>
                {[
                  ["Open chat in a new window", "⌘⇧N"],
                  ["Start a side chat (even in a pop-out)", "/side"],
                  ["Capture anything on screen (SnapShot)", "Shift ×2"],
                  ["Reload interface", "⌘R"],
                ].map(([label, key], index) => (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-4 px-4 py-3 text-[13px]"
                    style={
                      index > 0
                        ? {
                            borderColor: "color-mix(in oklab, var(--foreground) 8%, transparent)",
                          }
                        : undefined
                    }
                  >
                    <span className="text-foreground/85">{label}</span>
                    <kbd
                      className="rounded-lg border px-2.5 py-1 font-mono text-[11.5px] font-medium text-foreground"
                      style={GLASS_TILE_STYLE}
                    >
                      {key}
                    </kbd>
                  </div>
                ))}
              </div>
              <p className="px-1 text-[12.5px] leading-relaxed text-foreground/70">
                Reopen anytime from{" "}
                <strong className="font-semibold text-foreground">
                  Settings → General → Setup tutorial
                </strong>
                . <strong className="font-semibold text-foreground">Restore device defaults</strong>{" "}
                always asks for confirmation before resetting anything.
              </p>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div
          className="mt-2 flex items-center justify-between gap-4 border-t px-7 py-4"
          style={{ borderColor: "color-mix(in oklab, var(--foreground) 9%, transparent)" }}
        >
          <button
            type="button"
            onClick={() => closeTutorial(true)}
            className="cursor-pointer text-[13px] font-medium text-foreground/60 transition-colors hover:text-foreground"
          >
            Skip tutorial
          </button>

          <div className="flex items-center gap-1.5" aria-label="Tutorial steps">
            {STEPS.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => useM3TutorialStore.setState({ step: idx })}
                aria-label={`Step ${idx + 1}: ${item.title}`}
                className="h-1.5 cursor-pointer rounded-full transition-all duration-200"
                style={{
                  width: idx === step ? "22px" : "6px",
                  background:
                    idx === step
                      ? "var(--primary)"
                      : idx < step
                        ? "color-mix(in oklab, var(--primary) 50%, transparent)"
                        : "color-mix(in oklab, var(--foreground) 18%, transparent)",
                }}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {!isFirst ? (
              <Button
                size="sm"
                variant="outline"
                className="rounded-xl px-3.5"
                onClick={() => useM3TutorialStore.setState({ step: step - 1 })}
              >
                Back
              </Button>
            ) : null}
            <Button
              size="sm"
              className="rounded-xl px-4 shadow-sm"
              onClick={() => {
                if (isLast) closeTutorial(true);
                else useM3TutorialStore.setState({ step: step + 1 });
              }}
            >
              {isLast ? "Get started" : "Next"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
