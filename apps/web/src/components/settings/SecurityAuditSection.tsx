import type { LocalSecurityAuditCheck, LocalSecurityAuditReport } from "@t3tools/contracts";
import {
  ChevronDownIcon,
  CopyIcon,
  CpuIcon,
  ExternalLinkIcon,
  LaptopIcon,
  LockIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";

const DEEP_AUDIT_PROMPT =
  "Run a thorough read-only security audit on my Mac and local AI setup (LM Studio plaintext logging, CORS & loopback 127.0.0.1 binding, ~/.lmstudio and ~/.m3-code/userdata permissions, LM Link / Tailscale relay, model weight file formats .safetensors/.gguf vs pickle, M3 Code server exposure, macOS FileVault, Firewall & Stealth Mode, SIP & Gatekeeper, and active SSH/Screen Sharing daemons) and guide me step-by-step on fixing any findings.";

interface AuditGuidance {
  readonly why: string;
  readonly steps: readonly string[];
  readonly systemSettingsUrl?: string;
  readonly systemSettingsLabel?: string;
}

const CHECK_GUIDANCE: Readonly<Record<string, AuditGuidance>> = {
  "lmstudio-logging": {
    why: "Old server-logs files can retain plaintext prompts and replies on disk even after verbose logging is disabled.",
    steps: [
      "Click Fix Automatically below to disable logSensitiveData/verbose and wipe ~/.lmstudio/server-logs.",
      "Or manually inspect and clear ~/.lmstudio/server-logs in Finder.",
    ],
  },
  "lmstudio-loopback-only": {
    why: "Restricting LM Studio to 127.0.0.1 with CORS off prevents other devices on Wi-Fi or websites in your browser from querying local models.",
    steps: [
      "Click Fix Automatically (or verify ~/.lmstudio/.internal/http-server-config.json).",
      "Keep Serve on Local Network and Enable CORS turned off in LM Studio → Developer → Server Settings.",
    ],
  },
  "lmstudio-permissions": {
    why: "Owner-only 0700/0600 permissions prevent other local macOS accounts or background processes from reading LM Studio configs or keys.",
    steps: [
      "Click Fix Automatically to enforce 0700 on ~/.lmstudio and 0600 on internal key files.",
    ],
  },
  "lmstudio-dev-plugins": {
    why: "Disabling unverified local development plugins prevents untrusted code from executing inside LM Studio.",
    steps: [
      "Click Fix Automatically to set allowDevelopmentPlugins: false in ~/.lmstudio/settings.json.",
    ],
  },
  "lmstudio-remote-relay": {
    why: "Signing out of LM Studio cloud and disabling LM Link ensures no background Tailscale relay exposes your local models.",
    steps: [
      "Open LM Studio → Account and sign out if you don't use LM Link.",
      "Quit and reopen LM Studio to ensure lmlink-connector is stopped.",
    ],
  },
  "model-weights-safe": {
    why: ".safetensors and .gguf weights are pure tensor data, whereas pickle (.pt/.pkl/.bin) or .py files can execute arbitrary code when loaded.",
    steps: [
      "Stick to .safetensors (MLX) or .gguf models from trusted publishers.",
      "Inspect ~/.lmstudio/models if any flagged pickle or .py files appear.",
    ],
  },
  "m3-server-exposure": {
    why: "Network-accessible mode lets your phone or another Mac connect over LAN. Switching to Local-only removes LAN listeners if you don't use companion devices.",
    steps: [
      "Toggle Local-only right above in Settings → Sharing & access.",
      "Private local chats remain isolated from cloud AI providers regardless of this setting.",
    ],
  },
  "m3-userdata-permissions": {
    why: "Owner-only 0700 permissions protect your local chat database and provider credentials from other macOS user accounts.",
    steps: [
      "Click Fix Automatically to lock ~/.m3-code/userdata and ~/.m3-code/userdata/secrets to 0700.",
    ],
  },
  "m3-ephemeral-storage": {
    why: "Verifies M3's local-only isolation guarantees for private local sessions.",
    steps: [
      "No action required — local-only private sessions block all cloud providers automatically.",
    ],
  },
  "macos-filevault": {
    why: "Full-disk encryption ensures nobody can read your local files, models, or chats if your Mac is lost or stolen.",
    steps: [
      "Open System Settings → Privacy & Security → FileVault.",
      "Confirm FileVault is On and your recovery key is stored safely.",
    ],
    systemSettingsUrl:
      "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_FileVault",
    systemSettingsLabel: "Open FileVault Settings",
  },
  "macos-firewall": {
    why: "Application Firewall blocks unsolicited incoming connections, and Stealth Mode stops your Mac from responding to network probes on public Wi-Fi.",
    steps: [
      "Open System Settings → Network → Firewall.",
      "Turn on Firewall and enable Stealth Mode under Options (AirDrop and AirPlay keep working).",
    ],
    systemSettingsUrl: "x-apple.systempreferences:com.apple.Network-Settings.extension",
    systemSettingsLabel: "Open Firewall Settings",
  },
  "macos-sip-gatekeeper": {
    why: "System Integrity Protection and Gatekeeper stop unsigned malware from modifying macOS system files or running silently.",
    steps: [
      "Open System Settings → Privacy & Security → Security.",
      "Verify apps are allowed from App Store & Known Developers.",
    ],
    systemSettingsUrl: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension",
    systemSettingsLabel: "Open Privacy & Security",
  },
  "macos-remote-services": {
    why: "Leaving Remote Login (SSH) or Screen Sharing enabled opens listening ports on your network.",
    steps: [
      "Open System Settings → General → Sharing.",
      "Turn off Remote Login and Screen Sharing unless you actively use them.",
    ],
    systemSettingsUrl: "x-apple.systempreferences:com.apple.Sharing-Settings.extension",
    systemSettingsLabel: "Open Sharing Settings",
  },
};

const AUDIT_SECTIONS: ReadonlyArray<{
  readonly key: "local-ai" | "app" | "macos";
  readonly title: string;
  readonly description: string;
  readonly icon: typeof CpuIcon;
}> = [
  {
    key: "local-ai",
    title: "Local AI Runtime (LM Studio)",
    description: "Logging, loopback/CORS, file permissions, weights",
    icon: CpuIcon,
  },
  {
    key: "app",
    title: "M3 Code Isolation",
    description: "Network exposure, userdata & secrets",
    icon: LockIcon,
  },
  {
    key: "macos",
    title: "macOS System Hardening",
    description: "FileVault, Firewall & Stealth Mode, SIP, sharing",
    icon: LaptopIcon,
  },
];

const STATUS_BADGE_LABEL = {
  pass: "Protected",
  warn: "Review",
  fail: "At Risk",
} as const;

function inferCategory(check: LocalSecurityAuditCheck): "local-ai" | "app" | "macos" {
  if (check.category) return check.category;
  if (check.id.startsWith("macos-")) return "macos";
  if (check.id.startsWith("m3-")) return "app";
  return "local-ai";
}

/**
 * Standalone Mac & Local AI Security Audit panel.
 * Embedded in Settings → Sharing & access and as an optional selectable step in the Setup Tutorial.
 * - Zero AI required for scanning or 1-click auto-fixing.
 * - Uses theme-adaptive liquid-glass surfaces, unified macOS system blue progress bar,
 *   equal-width status ellipses (Protected / Review / At Risk), and expandable Guide drawers on every row.
 */
export function SecurityAuditSection({ compact = false }: { readonly compact?: boolean }) {
  const [audit, setAudit] = useState<LocalSecurityAuditReport | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [hardening, setHardening] = useState(false);
  const [hardenNote, setHardenNote] = useState<string | null>(null);
  const [promptCopied, setPromptCopied] = useState(false);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());

  const runAudit = useCallback(async () => {
    const fn = window.desktopBridge?.runLocalSecurityAudit;
    if (!fn) return;
    setAuditing(true);
    try {
      const report = await fn();
      setAudit(report);
      // Auto-expand the first failing check on initial load so guidance is immediately discoverable.
      setExpandedIds((prev) => {
        if (prev.size > 0) return prev;
        const firstFail = report.checks.find((c) => c.status === "fail");
        return firstFail ? new Set([firstFail.id]) : prev;
      });
    } finally {
      setAuditing(false);
    }
  }, []);

  useEffect(() => {
    void runAudit();
  }, [runAudit]);

  const handleAutoHarden = async () => {
    const fn = window.desktopBridge?.hardenLocalPrivacy;
    if (!fn || hardening) return;
    setHardening(true);
    setHardenNote(null);
    try {
      const result = await fn();
      setAudit(result.report);
      setHardenNote(
        result.appliedSteps.length > 0
          ? result.appliedSteps.join(" ")
          : "All auto-fixable controls are already protected.",
      );
    } finally {
      setHardening(false);
    }
  };

  const toggleRow = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openSystemSettingsUrl = (url: string) => {
    void window.desktopBridge?.openExternal(url);
  };

  const passedCount = audit?.passedCount ?? 0;
  const totalCount = audit?.totalCount ?? 0;
  const failCount = (audit?.checks ?? []).filter((c) => c.status === "fail").length;
  const warnCount = (audit?.checks ?? []).filter((c) => c.status === "warn").length;
  const autoFixableCount = (audit?.checks ?? []).filter((c) => c.autoFixable).length;
  const passPercent = totalCount > 0 ? Math.round((passedCount / totalCount) * 100) : 0;

  const posture: "strong" | "moderate" | "unsafe" =
    failCount > 0 ? "unsafe" : warnCount > 0 ? "moderate" : "strong";
  const postureLabel =
    posture === "strong"
      ? "Strong Security"
      : posture === "moderate"
        ? "Needs Review"
        : "At Risk";

  if (typeof window !== "undefined" && !window.desktopBridge?.runLocalSecurityAudit) {
    return null;
  }

  return (
    <section
      id="security-audit"
      data-testid="security-audit-section"
      className={cn(
        "overflow-hidden rounded-[20px] border border-border/80 bg-card shadow-[0_14px_36px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.14)]",
        compact && "rounded-2xl shadow-sm",
      )}
    >
      {/* Header with subtle theme-matched glow */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-5 py-4"
        style={{
          background:
            "radial-gradient(60% 145% at 12% 0%, color-mix(in srgb, var(--m3-audit-accent, var(--primary)) 22%, transparent), transparent 72%), color-mix(in srgb, var(--background) 45%, transparent)",
        }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border text-foreground shadow-[0_4px_14px_rgba(0,0,0,0.2),inset_0_1px_0_rgba(255,255,255,0.18)]"
            style={{
              borderColor: "color-mix(in srgb, var(--m3-audit-accent, var(--primary)) 42%, transparent)",
              background:
                "linear-gradient(180deg, color-mix(in srgb, var(--m3-audit-accent, var(--primary)) 20%, transparent), rgba(255,255,255,0.03))",
            }}
          >
            <ShieldCheckIcon className="size-4.5" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-foreground">
                Mac &amp; Local AI Security Audit
              </h2>
              {audit ? (
                <span
                  className={cn(
                    "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-semibold",
                    posture === "strong"
                      ? "border-success/30 bg-success/12 text-success"
                      : posture === "moderate"
                        ? "border-warning/35 bg-warning/12 text-warning"
                        : "border-destructive/35 bg-destructive/12 text-destructive",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "size-1.5 rounded-full",
                      posture === "strong"
                        ? "bg-success"
                        : posture === "moderate"
                          ? "bg-warning"
                          : "bg-destructive",
                    )}
                  />
                  {postureLabel}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Checks LM Studio, M3 isolation, and macOS protections locally — zero AI required.
            </p>
          </div>
        </div>

        <Button
          size="xs"
          variant="outline"
          disabled={auditing}
          onClick={() => void runAudit()}
          className="rounded-full"
        >
          <RefreshCwIcon className={cn("mr-1.5 size-3", auditing && "animate-spin")} aria-hidden />
          {auditing ? "Scanning…" : "Re-run"}
        </Button>
      </div>

      {/* Body */}
      <div className={cn("space-y-4 p-5", compact && "space-y-3 p-4")}>
        {/* Readiness Card with unified macOS Blue Progress Bar */}
        <div className="rounded-2xl border border-border/80 bg-background/55 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-[13px] font-semibold text-foreground">
                {audit
                  ? posture === "strong"
                    ? "Strong Security Verified"
                    : autoFixableCount > 0
                      ? `${autoFixableCount} Automated Fix${autoFixableCount === 1 ? "" : "es"} Available`
                      : `${warnCount} Optional Review Item${warnCount === 1 ? "" : "s"}`
                  : "Scanning Mac & Local AI setup…"}
              </div>
              <p className="text-xs text-muted-foreground">
                {audit
                  ? `${passedCount} of ${totalCount} controls protected — click Guide on any row to inspect steps or apply fixes.`
                  : "Checking LM Studio config, permissions, FileVault, and Firewall…"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="xs"
                variant="default"
                disabled={hardening || autoFixableCount === 0}
                onClick={() => void handleAutoHarden()}
                className="rounded-full text-white"
                style={{
                  background:
                    "linear-gradient(180deg, color-mix(in srgb, var(--m3-audit-accent, var(--primary)) 86%, #fff 14%), var(--m3-audit-accent, var(--primary)))",
                  borderColor: "color-mix(in srgb, var(--m3-audit-accent, var(--primary)) 55%, transparent)",
                }}
              >
                <SparklesIcon className="mr-1.5 size-3" aria-hidden />
                {hardening
                  ? "Fixing…"
                  : autoFixableCount > 0
                    ? `Fix Automatically (${autoFixableCount})`
                    : "All Auto-Fixes Applied"}
              </Button>
              <Button
                size="xs"
                variant="outline"
                className="rounded-full"
                onClick={() => {
                  void navigator.clipboard.writeText(DEEP_AUDIT_PROMPT);
                  setPromptCopied(true);
                }}
              >
                <CopyIcon className="mr-1.5 size-3" aria-hidden />
                {promptCopied ? "Prompt Copied" : "Copy Deep AI Audit Prompt"}
              </Button>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-3">
            <div
              role="progressbar"
              aria-valuenow={passPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Security audit completion"
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary shadow-[inset_0_1px_2px_rgba(0,0,0,0.28)]"
            >
              <div
                className="h-full rounded-full bg-[#007aff] transition-[width] duration-300 ease-out dark:bg-[#0a84ff]"
                style={{ width: `${passPercent}%` }}
              />
            </div>
            <span className="min-w-8 text-right text-[11.5px] font-semibold text-muted-foreground tabular-nums">
              {passPercent}%
            </span>
          </div>
        </div>

        {promptCopied ? (
          <div className="rounded-xl border border-primary/35 bg-primary/10 px-4 py-2.5 text-xs leading-relaxed text-foreground">
            <strong className="font-semibold">Deep AI Audit Prompt copied.</strong> Paste it in a
            new chat — for the most thorough audit, pick a strong reasoning model (such as{" "}
            <strong className="font-semibold">Gemini Pro</strong>,{" "}
            <strong className="font-semibold">Claude Opus</strong>, or{" "}
            <strong className="font-semibold">Codex</strong>), or run it on a{" "}
            <strong className="font-semibold">local LM Studio model</strong> to keep the audit
            completely offline.
          </div>
        ) : null}

        {hardenNote ? (
          <div className="rounded-xl border border-success/30 bg-success/10 px-4 py-2.5 text-xs text-success">
            {hardenNote}
          </div>
        ) : null}

        {/* Grouped Audit Controls */}
        {AUDIT_SECTIONS.map((section) => {
          const SectionIcon = section.icon;
          const items = (audit?.checks ?? []).filter((c) => inferCategory(c) === section.key);
          if (items.length === 0) return null;
          const sectionPassed = items.filter((c) => c.status === "pass").length;

          return (
            <div key={section.key} className="space-y-1.5">
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-2">
                  <SectionIcon className="size-3.5 text-muted-foreground" aria-hidden />
                  <h3 className="text-xs font-semibold text-foreground">{section.title}</h3>
                  <span className="hidden text-[11px] text-muted-foreground sm:inline">
                    · {section.description}
                  </span>
                </div>
                <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
                  {sectionPassed}/{items.length} protected
                </span>
              </div>

              <div className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/80 bg-background/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                {items.map((check) => {
                  const isOpen = expandedIds.has(check.id);
                  const guide = CHECK_GUIDANCE[check.id];
                  return (
                    <div key={check.id}>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggleRow(check.id)}
                        className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-secondary/45"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2.5 text-xs font-medium text-foreground">
                            <span
                              aria-hidden
                              className={cn(
                                "size-2 shrink-0 rounded-full",
                                check.status === "pass"
                                  ? "bg-success shadow-[0_0_8px_color-mix(in_srgb,var(--success)_55%,transparent)]"
                                  : check.status === "fail"
                                    ? "bg-destructive shadow-[0_0_8px_color-mix(in_srgb,var(--destructive)_55%,transparent)]"
                                    : "bg-warning shadow-[0_0_8px_color-mix(in_srgb,var(--warning)_55%,transparent)]",
                              )}
                            />
                            <span className="truncate">{check.title}</span>
                          </div>
                          <p className="mt-0.5 pl-4.5 text-xs text-muted-foreground">
                            {check.summary}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span
                            className={cn(
                              "inline-flex h-6 w-[78px] items-center justify-center rounded-full border text-[10.5px] font-semibold",
                              check.status === "pass"
                                ? "border-success/28 bg-success/10 text-success"
                                : check.status === "fail"
                                  ? "border-destructive/32 bg-destructive/12 text-destructive"
                                  : "border-warning/32 bg-warning/12 text-warning",
                            )}
                          >
                            {STATUS_BADGE_LABEL[check.status]}
                          </span>
                          <span
                            className={cn(
                              "inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-[10.5px] font-medium transition-colors",
                              isOpen
                                ? "border-primary/40 bg-primary/15 text-foreground"
                                : "border-border/80 bg-secondary/60 text-muted-foreground",
                            )}
                          >
                            <span>{isOpen ? "Hide" : "Guide"}</span>
                            <ChevronDownIcon
                              className={cn(
                                "size-3 transition-transform duration-150",
                                isOpen && "rotate-180",
                              )}
                              aria-hidden
                            />
                          </span>
                        </div>
                      </button>

                      {isOpen ? (
                        <div className="space-y-2.5 border-t border-border/60 bg-secondary/25 px-4 py-3 pl-8.5 text-xs">
                          {guide?.why ? (
                            <p className="leading-relaxed text-muted-foreground">
                              <strong className="font-semibold text-foreground">
                                Why this matters:{" "}
                              </strong>
                              {guide.why}
                            </p>
                          ) : null}
                          {guide?.steps && guide.steps.length > 0 ? (
                            <ol className="list-decimal space-y-1 pl-4 text-foreground/90">
                              {guide.steps.map((stepText) => (
                                <li key={stepText}>{stepText}</li>
                              ))}
                            </ol>
                          ) : check.remediation ? (
                            <p className="text-foreground/90">{check.remediation}</p>
                          ) : null}

                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {check.autoFixable ? (
                              <Button
                                size="xs"
                                variant="default"
                                disabled={hardening}
                                onClick={() => void handleAutoHarden()}
                                className="rounded-full"
                              >
                                <SparklesIcon className="mr-1.5 size-3" aria-hidden />
                                {hardening ? "Fixing…" : "Fix Automatically"}
                              </Button>
                            ) : null}
                            {guide?.systemSettingsUrl ? (
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => openSystemSettingsUrl(guide.systemSettingsUrl!)}
                                className="rounded-full"
                              >
                                <ExternalLinkIcon className="mr-1.5 size-3" aria-hidden />
                                {guide.systemSettingsLabel ?? "Open System Settings"}
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
