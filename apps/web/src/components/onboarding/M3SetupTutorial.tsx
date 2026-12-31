import type { PeekabooHealthStatus } from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  AppWindowIcon,
  ArrowRightIcon,
  BellIcon,
  CheckCircle2Icon,
  CheckIcon,
  CircleAlertIcon,
  CoffeeIcon,
  CopyIcon,
  CpuIcon,
  GitBranchIcon,
  HardDriveIcon,
  ImportIcon,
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
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";

import { useClientSettings, useClientSettingsHydrated } from "../../hooks/useSettings";
import { readLocalApi } from "../../localApi";
import { LmStudioSetupPanel } from "../chat/LmStudioSetupPanel";
import { ChatImportPanel } from "../settings/ChatImportPanel";
import { SecurityAuditSection } from "../settings/SecurityAuditSection";
import { openM3GuidedTour } from "./M3GuidedTour";
import { isAppModalPage, useCloseAppModal } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";
import { Kbd, KbdGroup } from "../ui/kbd";

const TUTORIAL_STORAGE_KEY = "m3.setupTutorialCompleted.v1";
const PEEKABOO_PREF_KEY = "m3.peekabooSetupChoice.v1";
const LM_STUDIO_PREF_KEY = "m3.lmStudioSetupChoice.v1";
const IMPORT_PREF_KEY = "m3.chatImportSetupChoice.v1";
const SECURITY_AUDIT_PREF_KEY = "m3.securityAuditSetupChoice.v1";
const PEEKABOO_APP_RELEASES_URL = "https://github.com/openclaw/Peekaboo/releases/latest";
const PEEKABOO_INSTALL_CMD = "brew install peekaboo";

type OptionalToolChoice = "skip" | "install";

function readOptionalChoice(key: string): OptionalToolChoice {
  if (typeof window === "undefined") return "skip";
  try {
    return window.localStorage.getItem(key) === "install" ? "install" : "skip";
  } catch {
    return "skip";
  }
}

function writeOptionalChoice(key: string, choice: OptionalToolChoice): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, choice);
  } catch {
    // Ignore storage errors.
  }
}

const useM3TutorialStore = create<{
  readonly open: boolean;
  readonly step: number;
}>(() => ({ open: false, step: 0 }));

export function openM3SetupTutorial(initialStep = 0): void {
  useM3TutorialStore.setState({ open: true, step: initialStep });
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
    subtitle: "Your upgraded Mac workspace for cloud and local AI.",
    icon: SparklesIcon,
  },
  {
    id: "permissions",
    title: "Mac Permissions",
    subtitle: "All optional — turn on only what you want to use.",
    icon: ShieldCheckIcon,
  },
  {
    id: "local-ai",
    title: "Local AI (LM Studio)",
    subtitle: "Optional — run private models offline on this Mac, or skip for cloud AI.",
    icon: HardDriveIcon,
  },
  {
    id: "import-chats",
    title: "Import Your Chats",
    subtitle: "Optional — bring in Codex, Claude Code, ChatGPT, Claude, or Gemini history.",
    icon: ImportIcon,
  },
  {
    id: "security-audit",
    title: "Security Audit",
    subtitle: "Optional — verify Mac & local AI privacy controls with 1-click fixes.",
    icon: ShieldCheckIcon,
  },
  {
    id: "workflow",
    title: "Failover, Power & Polish",
    subtitle: "Built to stay awake, switch providers smartly, and keep your workspace calm.",
    icon: CpuIcon,
  },
  {
    id: "ready",
    title: "You're All Set",
    subtitle: "Key shortcuts and where to explore everything M3 can do.",
    icon: LayersIcon,
  },
] as const;

const GLASS_PANEL_STYLE: CSSProperties = {
  background: [
    "radial-gradient(120% 80% at 10% 0%, color-mix(in oklab, var(--primary) 16%, transparent) 0%, transparent 58%)",
    "radial-gradient(90% 70% at 95% 100%, color-mix(in oklab, var(--primary) 9%, transparent) 0%, transparent 55%)",
    "color-mix(in oklab, var(--card) 78%, transparent)",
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
    <div className="flex gap-3 rounded-2xl border p-3.5" style={GLASS_TILE_STYLE}>
      <span
        className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-xl border text-primary"
        style={GLASS_ICON_PILL_STYLE}
      >
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <div className="text-[13px] font-semibold tracking-tight text-foreground">{title}</div>
          {meta ? <span className="text-[11px] font-medium text-primary/90">{meta}</span> : null}
        </div>
        <p className="text-[12px] leading-relaxed text-foreground/75">{children}</p>
      </div>
    </div>
  );
}

export function M3SetupTutorialHost() {
  const { open, step } = useM3TutorialStore();
  const pathname = useLocation({ select: (location) => location.pathname });
  const navigate = useNavigate();
  const closeAppModal = useCloseAppModal();
  const hydrated = useClientSettingsHydrated();
  const onboardingCompletedAt = useClientSettings((s) => s.onboardingCompletedAt);
  const [peekabooChoice, setPeekabooChoice] = useState<OptionalToolChoice>(() =>
    readOptionalChoice(PEEKABOO_PREF_KEY),
  );
  const [lmStudioChoice, setLmStudioChoice] = useState<OptionalToolChoice>(() =>
    readOptionalChoice(LM_STUDIO_PREF_KEY),
  );
  const [importChoice, setImportChoice] = useState<OptionalToolChoice>(() =>
    readOptionalChoice(IMPORT_PREF_KEY),
  );
  const [securityAuditChoice, setSecurityAuditChoice] = useState<OptionalToolChoice>(() =>
    readOptionalChoice(SECURITY_AUDIT_PREF_KEY),
  );
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [peekabooStatus, setPeekabooStatus] = useState<PeekabooHealthStatus | null>(null);
  const [permError, setPermError] = useState<string | null>(null);
  const [checkingPerms, setCheckingPerms] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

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

  // If the tutorial is opened while Settings or Usage modal is on screen, dismiss Settings cleanly
  // so the tutorial is never hidden behind the Settings modal.
  useEffect(() => {
    if (open && isAppModalPage(pathname)) {
      void closeAppModal();
    }
  }, [open, pathname, closeAppModal]);

  useEffect(() => {
    if (!open) return;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [open, step]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeTutorial(true);
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "ArrowRight" && step < STEPS.length - 1) {
        event.preventDefault();
        useM3TutorialStore.setState({ step: step + 1 });
      } else if (event.key === "ArrowLeft" && step > 0) {
        event.preventDefault();
        useM3TutorialStore.setState({ step: step - 1 });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, step]);

  if (!open || typeof document === "undefined") return null;

  const current = STEPS[step] ?? STEPS[0];
  const isFirst = step === 0;
  const isLast = step === STEPS.length - 1;

  const selectPeekabooChoice = (choice: OptionalToolChoice) => {
    setPeekabooChoice(choice);
    writeOptionalChoice(PEEKABOO_PREF_KEY, choice);
    setPermError(null);
  };

  const selectLmStudioChoice = (choice: OptionalToolChoice) => {
    setLmStudioChoice(choice);
    writeOptionalChoice(LM_STUDIO_PREF_KEY, choice);
  };

  const selectImportChoice = (choice: OptionalToolChoice) => {
    setImportChoice(choice);
    writeOptionalChoice(IMPORT_PREF_KEY, choice);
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

  const openPane = async (
    pane: "screen-recording" | "accessibility" | "notifications",
    label: string,
  ) => {
    setPermError(null);
    const settingsPath =
      pane === "notifications"
        ? "System Settings → Notifications → M3 Code"
        : `System Settings → Privacy & Security → ${label}`;
    try {
      const api = readLocalApi();
      const opened = api
        ? await api.shell.openSystemSettings(pane)
        : await window.desktopBridge?.openSystemSettings(pane);
      if (!opened) {
        setPermError(`Open macOS ${settingsPath} to manage this permission.`);
      }
    } catch {
      setPermError(`Could not open System Settings automatically. Open ${settingsPath}.`);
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

  const openAllFeatures = () => {
    closeTutorial(true);
    void navigate({ to: "/settings/about", hash: "m3-features-directory" });
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-5 backdrop-blur-md [-webkit-app-region:no-drag]"
      style={{
        background: "color-mix(in oklab, var(--background) 42%, rgba(0, 0, 0, 0.28))",
      }}
      role="dialog"
      aria-modal="true"
      aria-label="M3 Code setup tutorial"
    >
      <div
        className="flex h-[min(40rem,calc(100vh-2.5rem))] w-full max-w-[44rem] flex-col overflow-hidden rounded-[26px] border text-foreground"
        style={GLASS_PANEL_STYLE}
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-4 px-7 pt-6 pb-4">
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
        <div ref={bodyRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-7 py-2">
          {step === 0 ? (
            <div className="space-y-2.5">
              <p
                className="rounded-xl border px-3.5 py-2 text-[12px] leading-relaxed text-foreground/80"
                style={GLASS_TILE_STYLE}
              >
                <strong className="font-semibold text-foreground">What is an agent?</strong> An AI
                assistant that can do more than answer questions — it can read files, run commands,
                search your history, and work with apps on your Mac.
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <GlassFeatureTile icon={AppWindowIcon} title="Peek tabs, permanent tabs & pop-outs">
                  <strong className="font-semibold text-foreground">Single-click</strong> any chat
                  to peek in a temporary italic tab;{" "}
                  <strong className="font-semibold text-foreground">double-click</strong> (or start
                  typing) to keep it open. Drag any tab out to pop it into its own window.
                </GlassFeatureTile>
                <GlassFeatureTile icon={MessageSquarePlusIcon} title="Hover-to-rename & side chats">
                  Hover any folder, chat, or side-chat icon to turn it into a rename pencil. Open{" "}
                  <strong className="font-semibold text-foreground">side chats</strong> from the
                  header or <strong className="font-semibold text-foreground">/side</strong>, and
                  drag them out or dock them back.
                </GlassFeatureTile>
                <GlassFeatureTile icon={ShieldCheckIcon} title="Encrypted Private Chats & Touch ID">
                  Click the header <strong className="font-semibold text-foreground">Lock</strong>{" "}
                  icon (even before message #1) for local-only Private Mode or AES-256-GCM password
                  &amp; Touch ID encryption. Save your password in Apple Passwords / Touch ID
                  Keychain — there is no reset if forgotten.
                </GlassFeatureTile>
                <GlassFeatureTile icon={SparklesIcon} title="Shared chats via Google Drive">
                  Click <strong className="font-semibold text-foreground">Share</strong> to
                  collaborate by email or link. Toggle{" "}
                  <strong className="font-semibold text-foreground">People</strong> in the composer
                  to chat directly without AI, or highlight text to leave author-colored comments.
                </GlassFeatureTile>
                <GlassFeatureTile icon={Trash2Icon} title="Search auto-reveal & Trash">
                  Search shows each chat's folder and scrolls straight to it on click. Deleted chats
                  stay recoverable for 30 days in{" "}
                  <strong className="font-semibold text-foreground">
                    Settings → Recently deleted
                  </strong>
                  .
                </GlassFeatureTile>
                <GlassFeatureTile icon={CoffeeIcon} title="Local AI, Caffeinate & Live Screen">
                  Run offline models via LM Studio, toggle the coffee mug to keep your Mac awake,
                  watch 24 fps live Mac tasks, and use{" "}
                  <strong className="font-semibold text-foreground">Shift ×2</strong> SnapShot.
                </GlassFeatureTile>
              </div>
              <div
                className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12px] text-foreground/80"
                style={GLASS_TILE_STYLE}
              >
                <p className="min-w-0 flex-1">
                  <strong className="font-semibold text-foreground">
                    Want a hands-on walkthrough?
                  </strong>{" "}
                  Take the 2-minute interactive spotlight tour across your live workspace — or just
                  ask your agent anytime.
                </p>
                <Button
                  size="xs"
                  variant="outline"
                  className="shrink-0 rounded-lg"
                  onClick={() => {
                    closeTutorial(true);
                    void closeAppModal();
                    openM3GuidedTour(0);
                  }}
                >
                  Start interactive tour
                </Button>
              </div>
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
                <div
                  className="flex items-center justify-between gap-4 px-4 py-3"
                  style={{ borderColor: "color-mix(in oklab, var(--foreground) 8%, transparent)" }}
                >
                  <div>
                    <div className="text-[13.5px] font-semibold text-foreground">Notifications</div>
                    <div className="text-[12px] text-foreground/70">
                      Set alert style to Banners for Mac popups when an agent finishes in the
                      background.
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0 rounded-xl"
                    onClick={() => void openPane("notifications", "Notifications")}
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
                    className="space-y-2.5 border-t pt-2.5"
                    style={{
                      borderColor: "color-mix(in oklab, var(--foreground) 8%, transparent)",
                    }}
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                        <span className="font-medium text-foreground">
                          1. Install &amp; open Peekaboo.app{" "}
                          <span className="font-normal text-foreground/65">
                            (required for Mac privacy switches)
                          </span>
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 rounded-xl px-2.5 text-xs"
                          onClick={() => {
                            if (window.desktopBridge?.openExternal) {
                              void window.desktopBridge.openExternal(PEEKABOO_APP_RELEASES_URL);
                            } else {
                              window.open(PEEKABOO_APP_RELEASES_URL, "_blank", "noopener");
                            }
                          }}
                        >
                          Download Peekaboo.app
                        </Button>
                      </div>
                      <p className="text-[11.5px] text-foreground/65">
                        Download the <strong className="text-foreground/85">.dmg</strong>, drag{" "}
                        <strong className="text-foreground/85">Peekaboo.app</strong> to
                        Applications, and launch it once so macOS shows Peekaboo in Screen Recording
                        &amp; Accessibility.
                      </p>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[12px] font-medium text-foreground">
                        2. Install the CLI bridge{" "}
                        <span className="font-normal text-foreground/65">
                          (lets M3 agents talk to Peekaboo.app)
                        </span>
                      </div>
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
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-foreground/70">
                      <span>
                        3. Turn on Screen Recording &amp; Accessibility above, then check:
                      </span>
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
                    {peekabooStatus ? (
                      <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${
                            peekabooStatus.appInstalled
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          }`}
                        >
                          {peekabooStatus.appInstalled
                            ? "Peekaboo.app found"
                            : "Peekaboo.app missing"}
                        </span>
                        {peekabooStatus.available &&
                        peekabooStatus.permissions.every((p) => !p.isRequired || p.isGranted) ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2Icon className="size-3.5 text-emerald-500" />
                            Ready ({peekabooStatus.socketName ?? "local"})
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                            <CircleAlertIcon className="size-3.5 text-amber-500" />
                            {peekabooStatus.appInstalled === false
                              ? "Install & open Peekaboo.app first"
                              : (() => {
                                  const missing = peekabooStatus.permissions
                                    .filter((p) => p.isRequired && !p.isGranted)
                                    .map((p) => p.name);
                                  return missing.length > 0
                                    ? `${missing.join(" & ")} still needed`
                                    : "Permissions still needed";
                                })()}
                          </span>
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
              <div className="space-y-2.5 rounded-2xl border p-4" style={GLASS_TILE_STYLE}>
                <div className="space-y-0.5">
                  <div className="text-[13px] font-semibold text-foreground">
                    LM Studio <span className="font-normal text-foreground/60">· Optional</span>
                  </div>
                  <p className="text-[12px] text-foreground/70">
                    Run private models like Qwen or Gemma locally on Apple Silicon. M3 tunes context
                    size for your Mac&apos;s RAM and starts the local server automatically.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => selectLmStudioChoice("skip")}
                    className="cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors"
                    style={lmStudioChoice === "skip" ? GLASS_TILE_ACTIVE_STYLE : GLASS_TILE_STYLE}
                  >
                    <div className="text-[12.5px] font-semibold text-foreground">Skip for now</div>
                    <div className="text-[11px] text-foreground/65">Set up anytime later</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => selectLmStudioChoice("install")}
                    className="cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors"
                    style={
                      lmStudioChoice === "install" ? GLASS_TILE_ACTIVE_STYLE : GLASS_TILE_STYLE
                    }
                  >
                    <div className="text-[12.5px] font-semibold text-foreground">
                      Set up LM Studio
                    </div>
                    <div className="text-[11px] text-foreground/65">
                      Guided install &amp; auto-tune
                    </div>
                  </button>
                </div>

                {lmStudioChoice === "install" ? (
                  <div
                    className="border-t pt-3"
                    style={{
                      borderColor: "color-mix(in oklab, var(--foreground) 8%, transparent)",
                    }}
                  >
                    <LmStudioSetupPanel variant="glass" compact />
                  </div>
                ) : (
                  <p className="pt-0.5 text-[12px] leading-relaxed text-foreground/65">
                    Whenever you want offline AI later, click the purple{" "}
                    <strong className="font-semibold text-foreground">LM Studio</strong> icon in the
                    model picker or open{" "}
                    <strong className="font-semibold text-foreground">
                      Settings → Providers → LM Studio (Local AI)
                    </strong>
                    .
                  </p>
                )}
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-3">
              <div className="space-y-2.5 rounded-2xl border p-4" style={GLASS_TILE_STYLE}>
                <div className="space-y-0.5">
                  <div className="text-[13px] font-semibold text-foreground">
                    Chat History Import{" "}
                    <span className="font-normal text-foreground/60">· Optional</span>
                  </div>
                  <p className="text-[12px] text-foreground/70">
                    Bring in local Codex / Claude Code sessions instantly, or import ChatGPT,
                    Claude, and Google Gemini exports whenever your download email arrives.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => selectImportChoice("skip")}
                    className="cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors"
                    style={importChoice === "skip" ? GLASS_TILE_ACTIVE_STYLE : GLASS_TILE_STYLE}
                  >
                    <div className="text-[12.5px] font-semibold text-foreground">Skip for now</div>
                    <div className="text-[11px] text-foreground/65">Import anytime in Settings</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => selectImportChoice("install")}
                    className="cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors"
                    style={importChoice === "install" ? GLASS_TILE_ACTIVE_STYLE : GLASS_TILE_STYLE}
                  >
                    <div className="text-[12.5px] font-semibold text-foreground">Import chats</div>
                    <div className="text-[11px] text-foreground/65">
                      Codex, ChatGPT, Claude, Gemini
                    </div>
                  </button>
                </div>

                {importChoice === "install" ? (
                  <div
                    className="border-t pt-3"
                    style={{
                      borderColor: "color-mix(in oklab, var(--foreground) 8%, transparent)",
                    }}
                  >
                    <ChatImportPanel
                      variant="glass"
                      compact
                      onNavigateAway={() => closeTutorial(true)}
                    />
                  </div>
                ) : (
                  <p className="pt-0.5 text-[12px] leading-relaxed text-foreground/65">
                    Come back anytime in{" "}
                    <strong className="font-semibold text-foreground">
                      Settings → General → Import chats
                    </strong>
                    . If a provider&apos;s export email takes days, you can bookmark it there and
                    drop in the .zip when it arrives.
                  </p>
                )}
              </div>
            </div>
          ) : null}

          {step === 4 ? (
            <div className="space-y-3">
              <div className="space-y-3 rounded-2xl border p-4" style={GLASS_TILE_STYLE}>
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="space-y-0.5">
                    <div className="text-[13px] font-semibold text-foreground">
                      Mac &amp; Local AI Security Audit
                    </div>
                    <p className="text-[12px] text-foreground/70">
                      Optional — check LM Studio logging, permissions, FileVault, and Firewall right
                      now with 1-click fixes.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant={securityAuditChoice === "skip" ? "secondary" : "ghost"}
                      className="rounded-lg"
                      onClick={() => {
                        setSecurityAuditChoice("skip");
                        writeOptionalChoice(SECURITY_AUDIT_PREF_KEY, "skip");
                      }}
                    >
                      Skip for now
                    </Button>
                    <Button
                      size="xs"
                      variant={securityAuditChoice === "install" ? "default" : "outline"}
                      className="rounded-lg"
                      onClick={() => {
                        setSecurityAuditChoice("install");
                        writeOptionalChoice(SECURITY_AUDIT_PREF_KEY, "install");
                      }}
                    >
                      Run audit now
                    </Button>
                  </div>
                </div>

                {securityAuditChoice === "install" ? (
                  <div
                    className="border-t pt-3"
                    style={{
                      borderColor: "color-mix(in oklab, var(--foreground) 8%, transparent)",
                    }}
                  >
                    <SecurityAuditSection compact />
                  </div>
                ) : (
                  <p className="pt-0.5 text-[12px] leading-relaxed text-foreground/65">
                    You can run this audit anytime in{" "}
                    <strong className="font-semibold text-foreground">
                      Settings → Sharing &amp; access
                    </strong>
                    .
                  </p>
                )}
              </div>
            </div>
          ) : null}

          {step === 5 ? (
            <div className="space-y-2.5">
              <div className="grid gap-2.5 sm:grid-cols-2">
                <GlassFeatureTile
                  icon={GitBranchIcon}
                  title="Smart Limit Switching"
                  meta="Settings → Threads"
                >
                  Automatic mid-task failover when a provider hits its usage cap, with drag-to-rank
                  priority and multiple accounts per provider.
                </GlassFeatureTile>
                <GlassFeatureTile
                  icon={CoffeeIcon}
                  title="Keep Mac Awake"
                  meta="Composer bar & General"
                >
                  Built-in <strong className="font-semibold text-foreground">caffeinate</strong>{" "}
                  toggle keeps your Mac awake while agents run long tasks and lets it sleep once
                  finished.
                </GlassFeatureTile>
                <GlassFeatureTile
                  icon={BellIcon}
                  title="Completion Chimes"
                  meta="General → Notifications"
                >
                  Pick Glass, Ping, Chime, Subtle, or Default. Chimes play for the open chat too so
                  you never miss a finished run.
                </GlassFeatureTile>
                <GlassFeatureTile
                  icon={PaletteIcon}
                  title="Themes, Diffs & Sidebar"
                  meta="Appearance & Diffs"
                >
                  Liquid-glass styling, theme-matched side-chat colors, blue/orange diffs, manual
                  drag-sorting, and sticky Settings memory.
                </GlassFeatureTile>
              </div>
              <p className="px-1 text-[12px] text-foreground/65">
                Plus voice dictation &amp; read-aloud, built-in Browser preview, scheduled tasks,
                and unified LM Studio local models.
              </p>
            </div>
          ) : null}

          {step === 6 ? (
            <div className="space-y-3.5">
              <div className="divide-y rounded-2xl border" style={GLASS_TILE_STYLE}>
                {(
                  [
                    ["Close active side chat or chat tab", ["⌘", "W"]],
                    ["Open a new chat tab", ["⌘", "T"]],
                    ["Switch open chat tabs", ["⌘", "1–9"]],
                    ["Open chat in a new window (or drag tab out)", ["⌘", "⇧", "N"]],
                    ["Start a side chat (even in a pop-out)", ["/side"]],
                    ["Capture anything on screen (SnapShot)", ["⇧", "⇧"]],
                  ] as const
                ).map(([label, keys], index) => (
                  <div
                    key={label}
                    className="flex items-center justify-between gap-4 px-4 py-2.5 text-[13px]"
                    style={
                      index > 0
                        ? {
                            borderColor: "color-mix(in oklab, var(--foreground) 8%, transparent)",
                          }
                        : undefined
                    }
                  >
                    <span className="text-foreground/85">{label}</span>
                    <KbdGroup className="gap-1">
                      {keys.map((part, keyIndex) => (
                        <Kbd
                          key={`${label}-${keyIndex}`}
                          className="h-6 min-w-6 rounded-md border px-1.5 text-xs font-medium text-foreground"
                          style={GLASS_TILE_STYLE}
                        >
                          {part}
                        </Kbd>
                      ))}
                    </KbdGroup>
                  </div>
                ))}
              </div>

              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5"
                style={GLASS_TILE_STYLE}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-[13px] font-semibold text-foreground">
                    Settings &amp; Setup Tutorial
                  </div>
                  <p className="text-[12px] text-foreground/70">
                    You can reopen this tutorial anytime or customize permissions, themes, and
                    security in Settings.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-xl"
                  onClick={openAllFeatures}
                >
                  Open Settings
                  <ArrowRightIcon className="size-3.5" aria-hidden />
                </Button>
              </div>

              <p className="px-1 text-[12px] leading-relaxed text-foreground/70">
                Reopen this guide anytime from{" "}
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
          className="mt-2 flex shrink-0 items-center justify-between gap-4 border-t px-7 py-4"
          style={{ borderColor: "color-mix(in oklab, var(--foreground) 9%, transparent)" }}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <button
              type="button"
              onClick={() => closeTutorial(true)}
              className="cursor-pointer text-[13px] font-medium text-foreground/60 transition-colors hover:text-foreground"
            >
              Skip tutorial
            </button>
            <span className="text-[11px] text-foreground/45">
              (reopen anytime in Settings → General)
            </span>
          </div>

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
            {isLast ? (
              <Button
                size="sm"
                variant="outline"
                className="rounded-xl px-3.5"
                onClick={() => {
                  closeTutorial(true);
                  void closeAppModal();
                  openM3GuidedTour(0);
                }}
              >
                Start interactive tour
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
    </div>,
    document.body,
  );
}
