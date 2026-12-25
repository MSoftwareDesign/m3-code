import type { LocalSecurityAuditCheck, LocalSecurityAuditReport } from "@t3tools/contracts";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CopyIcon,
  CpuIcon,
  LaptopIcon,
  LockIcon,
  RefreshCwIcon,
  SendIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  SparklesIcon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";

import { cn } from "../../lib/utils";
import { requestModels, type LocalModel } from "../chat/LocalModelLibrary";
import { Button } from "../ui/button";

interface EphemeralMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly content: string;
}

const usePrivacyIncognitoStore = create<{
  readonly open: boolean;
  readonly tab: "chat" | "audit";
}>(() => ({ open: false, tab: "audit" }));

export function openPrivacyIncognito(tab: "chat" | "audit" = "audit"): void {
  usePrivacyIncognitoStore.setState({ open: true, tab });
}

export function closePrivacyIncognito(): void {
  usePrivacyIncognitoStore.setState({ open: false });
}

const DEEP_AUDIT_PROMPT =
  "Run a thorough read-only security audit on my Mac and local AI setup (LM Studio plaintext logging, CORS & loopback 127.0.0.1 binding, ~/.lmstudio and ~/.m3-code/userdata permissions, LM Link / Tailscale relay, model weight file formats .safetensors/.gguf vs pickle, M3 Code server exposure, macOS FileVault, Firewall & Stealth Mode, SIP & Gatekeeper, and active SSH/Screen Sharing daemons) and guide me step-by-step on fixing any findings.";

const AUDIT_SECTIONS: ReadonlyArray<{
  readonly key: "local-ai" | "app" | "macos";
  readonly title: string;
  readonly description: string;
  readonly icon: typeof CpuIcon;
}> = [
  {
    key: "local-ai",
    title: "Local AI Runtime (LM Studio)",
    description: "Prompt logging, loopback/CORS isolation, file permissions, plugins, and weights.",
    icon: CpuIcon,
  },
  {
    key: "app",
    title: "M3 Code Isolation",
    description: "Local server exposure, userdata/secrets permissions, and RAM-only incognito mode.",
    icon: LockIcon,
  },
  {
    key: "macos",
    title: "macOS System Hardening",
    description: "FileVault disk encryption, Firewall & Stealth Mode, SIP/Gatekeeper, and sharing.",
    icon: LaptopIcon,
  },
];

function inferCategory(check: LocalSecurityAuditCheck): "local-ai" | "app" | "macos" {
  if (check.category) return check.category;
  if (check.id.startsWith("macos-")) return "macos";
  if (check.id.startsWith("m3-")) return "app";
  return "local-ai";
}

/**
 * Local-Only Privacy / Incognito Mode & Mac Security Audit overlay.
 * - Matches M3 Code's native design tokens, liquid-glass specular rim, buttons, and typography.
 * - Private Chat switches to a deeper obsidian surface so you always know you're in RAM-only
 *   local-only mode (127.0.0.1:1234, zero cloud AI, zero disk persistence).
 * - Mac & Local AI Security Audit checks 13 controls across LM Studio, M3 Code, and macOS with
 *   1-click Auto-Harden.
 */
export function PrivacyIncognitoHost() {
  const open = usePrivacyIncognitoStore((s) => s.open);
  const tab = usePrivacyIncognitoStore((s) => s.tab);

  const [audit, setAudit] = useState<LocalSecurityAuditReport | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [hardening, setHardening] = useState(false);
  const [hardenNote, setHardenNote] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const [localModels, setLocalModels] = useState<readonly LocalModel[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [messages, setMessages] = useState<readonly EphemeralMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const runAudit = useCallback(async () => {
    const fn = window.desktopBridge?.runLocalSecurityAudit;
    if (!fn) return;
    setAuditing(true);
    try {
      const report = await fn();
      setAudit(report);
    } finally {
      setAuditing(false);
    }
  }, []);

  const loadLocalModels = useCallback(async () => {
    try {
      const data = await requestModels<{ readonly models?: readonly LocalModel[] }>("");
      const models = (data.models ?? []).filter((m) => m.type === "llm");
      setLocalModels(models);
      if (models.length > 0 && !selectedModel) {
        const loaded = models.find((m) => (m.loaded_instances?.length ?? 0) > 0);
        setSelectedModel((loaded ?? models[0])!.key);
      }
    } catch {
      // LM Studio bridge offline; user can still inspect audit or start LM Studio.
    }
  }, [selectedModel]);

  useEffect(() => {
    if (!open) return;
    void runAudit();
    void loadLocalModels();
  }, [open, runAudit, loadLocalModels]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closePrivacyIncognito();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!open || typeof document === "undefined") return null;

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
          : "All auto-fixable controls are already hardened.",
      );
    } finally {
      setHardening(false);
    }
  };

  const handleWipeAndClose = () => {
    setMessages([]);
    setDraft("");
    setChatError(null);
    closePrivacyIncognito();
  };

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    const modelKey = selectedModel.trim() || localModels[0]?.key || "";
    if (!modelKey) {
      setChatError("Select a local LM Studio model first (cloud models are blocked in Privacy Mode).");
      return;
    }
    const nextUser: EphemeralMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
    };
    const nextHistory = [...messages, nextUser];
    setMessages(nextHistory);
    setDraft("");
    setChatError(null);
    setSending(true);
    try {
      const sendFn = window.desktopBridge?.sendIncognitoLocalPrompt;
      if (!sendFn) {
        setChatError("Incognito local prompt IPC requires the desktop app binary.");
        return;
      }
      const res = await sendFn({
        model: modelKey,
        messages: [
          {
            role: "system",
            content:
              "You are running inside M3 Code Private Incognito Mode strictly on the user's local machine. Be concise and helpful.",
          },
          ...nextHistory.map((m) => ({ role: m.role, content: m.content })),
        ],
      });
      if (!res.ok || !res.reply) {
        setChatError(res.error ?? "Local model did not return a reply.");
        return;
      }
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: "assistant", content: res.reply! },
      ]);
      window.setTimeout(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
      }, 30);
    } finally {
      setSending(false);
    }
  };

  const isReady = audit?.readyForPrivacyMode ?? false;
  const autoFixableCount = (audit?.checks ?? []).filter((c) => c.autoFixable).length;
  const passPercent =
    audit && audit.totalCount > 0 ? Math.round((audit.passedCount / audit.totalCount) * 100) : 0;
  const isChatTab = tab === "chat";

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="M3 Code Security Audit and Private Local-Only Mode"
      data-testid="privacy-incognito-modal"
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/65 p-4 backdrop-blur-md [-webkit-app-region:no-drag]"
    >
      <div
        className={cn(
          "flex h-[min(48rem,calc(100vh-2rem))] w-full max-w-[56rem] flex-col overflow-hidden rounded-[22px] border text-foreground shadow-[0_28px_80px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-200",
          isChatTab
            ? "border-border/80 bg-[color-mix(in_srgb,var(--background)_84%,#000)]"
            : "border-border bg-card",
        )}
      >
        {/* Native M3 Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 bg-background/60 px-6 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className={cn(
                "inline-flex size-9 shrink-0 items-center justify-center rounded-xl border",
                isReady
                  ? "border-success/30 bg-success/12 text-success"
                  : "border-warning/35 bg-warning/12 text-warning",
              )}
            >
              {isChatTab ? (
                <LockIcon className="size-4" aria-hidden />
              ) : (
                <ShieldCheckIcon className="size-4" aria-hidden />
              )}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold tracking-tight text-foreground">
                  {isChatTab ? "Private Incognito Mode" : "Security Audit & Privacy"}
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-secondary/70 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                  <span
                    aria-hidden
                    className={cn("size-1.5 rounded-full", isReady ? "bg-success" : "bg-warning")}
                  />
                  Local-Only · Zero Disk Logging
                </span>
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {isChatTab
                  ? "Cloud AI models are blocked. Prompts go strictly to 127.0.0.1:1234 and vanish on close."
                  : "Audits LM Studio, M3 Code isolation, and macOS system hardening before private sessions."}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {audit ? (
              <button
                type="button"
                onClick={() => usePrivacyIncognitoStore.setState({ tab: "audit" })}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors",
                  isReady
                    ? "border-success/30 bg-success/12 text-success hover:bg-success/18"
                    : "border-warning/35 bg-warning/12 text-warning hover:bg-warning/18",
                )}
              >
                {isReady ? (
                  <ShieldCheckIcon className="size-3.5" aria-hidden />
                ) : (
                  <AlertTriangleIcon className="size-3.5" aria-hidden />
                )}
                {audit.passedCount}/{audit.totalCount} Passing
              </button>
            ) : null}
            <Button
              size="xs"
              variant="outline"
              onClick={handleWipeAndClose}
              aria-label="Wipe and close Private Mode"
              className="rounded-full"
            >
              <Trash2Icon className="mr-1.5 size-3" aria-hidden />
              Wipe &amp; Close
            </Button>
          </div>
        </header>

        {/* M3 Segmented Control Bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/60 bg-background/35 px-6 py-2.5">
          <div className="inline-flex items-center rounded-full border border-border/70 bg-secondary/50 p-0.5">
            <button
              type="button"
              onClick={() => usePrivacyIncognitoStore.setState({ tab: "audit" })}
              className={cn(
                "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors",
                tab === "audit"
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Security Audit
            </button>
            <button
              type="button"
              onClick={() => usePrivacyIncognitoStore.setState({ tab: "chat" })}
              className={cn(
                "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors",
                tab === "chat"
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Private Local Chat
            </button>
          </div>

          {isChatTab ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">Local Model</span>
              <select
                aria-label="Local model for Private Mode"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="h-7 rounded-full border border-border/80 bg-secondary/70 px-3 text-xs text-foreground outline-none transition-colors hover:border-border focus:border-primary"
              >
                {localModels.length === 0 ? (
                  <option value="">No LM Studio models detected</option>
                ) : (
                  localModels.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.display_name || m.key}
                    </option>
                  ))
                )}
              </select>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={auditing}
                onClick={() => void runAudit()}
              >
                <RefreshCwIcon className={cn("mr-1.5 size-3", auditing && "animate-spin")} />
                Re-run
              </Button>
              <Button
                size="xs"
                variant="default"
                disabled={hardening}
                onClick={() => void handleAutoHarden()}
              >
                <SparklesIcon className="mr-1.5 size-3" aria-hidden />
                {hardening
                  ? "Hardening…"
                  : autoFixableCount > 0
                    ? `Auto-Harden (${autoFixableCount})`
                    : "Auto-Harden"}
              </Button>
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(DEEP_AUDIT_PROMPT);
                  setCopiedPrompt(true);
                  window.setTimeout(() => setCopiedPrompt(false), 1800);
                }}
              >
                <CopyIcon className="mr-1.5 size-3" aria-hidden />
                {copiedPrompt ? "Copied prompt" : "Copy Deep AI Audit Prompt"}
              </Button>
            </div>
          )}
        </div>

        {/* Body */}
        {isChatTab ? (
          <div className="flex min-h-0 flex-1 flex-col">
            {audit && !audit.readyForPrivacyMode ? (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-warning/25 bg-warning/10 px-6 py-2.5 text-xs text-warning">
                <div className="flex items-center gap-2">
                  <ShieldOffIcon className="size-4 shrink-0" aria-hidden />
                  <span>
                    Security audit found critical privacy issues (such as LM Studio plaintext prompt
                    logging). Harden before entering sensitive data.
                  </span>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={hardening}
                  onClick={() => void handleAutoHarden()}
                >
                  {hardening ? "Hardening…" : "Auto-Harden Now"}
                </Button>
              </div>
            ) : null}

            <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-5">
              {messages.length === 0 ? (
                <div className="mx-auto my-10 max-w-md space-y-3 rounded-2xl border border-border/70 bg-card/60 p-6 text-center shadow-xs">
                  <ShieldCheckIcon className="mx-auto size-7 text-success" aria-hidden />
                  <h3 className="text-sm font-semibold text-foreground">
                    Ephemeral Local-Only Session Ready
                  </h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Ask privately about finances, health, or confidential notes. Prompts go strictly
                    to <code className="rounded bg-secondary px-1 py-0.5 text-foreground">127.0.0.1:1234</code>,
                    never touch cloud AI providers, and are never written to M3&apos;s database.
                  </p>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn("flex", msg.role === "user" ? "justify-end" : "justify-start")}
                  >
                    <div
                      className={cn(
                        "max-w-[82%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed",
                        msg.role === "user"
                          ? "border border-border bg-secondary text-foreground"
                          : "border border-border/70 bg-card/80 text-foreground",
                      )}
                    >
                      {msg.content}
                    </div>
                  </div>
                ))
              )}
              {chatError ? (
                <div className="rounded-xl border border-warning/30 bg-warning/10 px-4 py-2.5 text-xs text-warning">
                  {chatError}
                </div>
              ) : null}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="flex shrink-0 items-center gap-2 border-t border-border/70 bg-background/60 px-6 py-3.5"
            >
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Ask your local model privately (never saved to disk or sent to cloud)…"
                className="h-10 min-w-0 flex-1 rounded-full border border-border/80 bg-card/80 px-4 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-primary"
              />
              <Button
                type="submit"
                size="sm"
                disabled={sending || !draft.trim()}
                className="h-10 rounded-full px-4"
              >
                <SendIcon className="mr-1.5 size-3.5" aria-hidden />
                {sending ? "Thinking locally…" : "Send"}
              </Button>
            </form>
          </div>
        ) : (
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {/* Summary Readiness Card */}
            <div className="rounded-2xl border border-border/80 bg-background/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <span>
                      {isReady
                        ? "Ready for Private Local-Only Mode"
                        : "Action Recommended Before Private Mode"}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {audit
                      ? `${audit.passedCount} of ${audit.totalCount} security controls passing (${passPercent}%).`
                      : "Running security checks…"}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant={isReady ? "default" : "outline"}
                  onClick={() => usePrivacyIncognitoStore.setState({ tab: "chat" })}
                  className="rounded-full"
                >
                  <LockIcon className="mr-1.5 size-3.5" aria-hidden />
                  Open Private Local Chat
                </Button>
              </div>
              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className={cn(
                    "h-full rounded-full transition-all duration-300",
                    isReady ? "bg-success" : "bg-warning",
                  )}
                  style={{ width: `${passPercent}%` }}
                />
              </div>
            </div>

            {hardenNote ? (
              <div className="rounded-xl border border-success/30 bg-success/10 px-4 py-2.5 text-xs text-success">
                {hardenNote}
              </div>
            ) : null}

            {/* Grouped Audit Sections */}
            {AUDIT_SECTIONS.map((section) => {
              const SectionIcon = section.icon;
              const items = (audit?.checks ?? []).filter((c) => inferCategory(c) === section.key);
              if (items.length === 0) return null;
              const sectionPassed = items.filter((c) => c.status === "pass").length;

              return (
                <section key={section.key} className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <div className="flex items-center gap-2">
                      <SectionIcon className="size-3.5 text-muted-foreground" aria-hidden />
                      <h3 className="text-xs font-semibold tracking-tight text-foreground">
                        {section.title}
                      </h3>
                      <span className="text-[11px] text-muted-foreground">
                        · {section.description}
                      </span>
                    </div>
                    <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
                      {sectionPassed}/{items.length}
                    </span>
                  </div>

                  <div className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/80 bg-background/50">
                    {items.map((check) => (
                      <div
                        key={check.id}
                        className="flex items-start justify-between gap-4 px-4 py-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                            {check.status === "pass" ? (
                              <CheckCircle2Icon className="size-3.5 shrink-0 text-success" aria-hidden />
                            ) : check.status === "fail" ? (
                              <XCircleIcon className="size-3.5 shrink-0 text-destructive" aria-hidden />
                            ) : (
                              <AlertTriangleIcon className="size-3.5 shrink-0 text-warning" aria-hidden />
                            )}
                            <span>{check.title}</span>
                          </div>
                          <p className="pl-5.5 text-xs text-muted-foreground">{check.summary}</p>
                          {check.remediation ? (
                            <p className="pl-5.5 text-[11.5px] font-medium text-foreground/85">
                              {check.remediation}
                            </p>
                          ) : null}
                        </div>
                        <span
                          className={cn(
                            "shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                            check.status === "pass"
                              ? "border-success/25 bg-success/10 text-success"
                              : check.status === "fail"
                                ? "border-destructive/30 bg-destructive/12 text-destructive"
                                : "border-warning/30 bg-warning/12 text-warning",
                          )}
                        >
                          {check.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
