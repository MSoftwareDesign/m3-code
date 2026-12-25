import type { LocalSecurityAuditReport } from "@t3tools/contracts";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CopyIcon,
  LockIcon,
  RefreshCwIcon,
  SendIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";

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
}>(() => ({ open: false, tab: "chat" }));

export function openPrivacyIncognito(tab: "chat" | "audit" = "chat"): void {
  usePrivacyIncognitoStore.setState({ open: true, tab });
}

export function closePrivacyIncognito(): void {
  usePrivacyIncognitoStore.setState({ open: false });
}

const DEEP_AUDIT_PROMPT =
  "Run a thorough read-only security audit on my Mac and local AI setup (LM Studio plaintext logging, ~/.lmstudio permissions, LM Link / Tailscale relay, local API loopback binding, model weight file formats .safetensors/.gguf vs pickle, macOS FileVault, Firewall & Stealth Mode) and guide me step-by-step on fixing any findings.";

/**
 * Local-Only Privacy / Incognito Mode & Mac Security Audit overlay.
 * - Distinct obsidian ultra-dark UI so you always know you're in private local-only mode.
 * - Runs exclusively against local LM Studio loopback (127.0.0.1:1234) — ZERO cloud AI models.
 * - Messages live strictly in React memory (NEVER written to statev2.sqlite, localStorage, or disk).
 * - Verifies Mac & LM Studio privacy controls before chatting, with 1-click Auto-Harden.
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
      // LM Studio bridge offline; user can still type a model key or start LM Studio.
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
          : "All auto-fixable checks are already hardened.",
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

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="M3 Code Private Local-Only Mode"
      data-testid="privacy-incognito-modal"
      className="fixed inset-0 z-[75] flex items-center justify-center bg-[#040407]/85 p-4 backdrop-blur-xl [-webkit-app-region:no-drag]"
    >
      <div className="flex h-[min(46rem,calc(100vh-2rem))] w-full max-w-[54rem] flex-col overflow-hidden rounded-[26px] border border-indigo-400/20 bg-[#0b0b12] text-zinc-100 shadow-[0_32px_90px_rgba(0,0,0,0.75)]">
        {/* Ultra-dark Incognito Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#0f101a] px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex size-10 items-center justify-center rounded-2xl border border-indigo-400/30 bg-indigo-500/15 text-indigo-300">
              <LockIcon className="size-5" aria-hidden />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight text-white">
                  Private Incognito Mode
                </h2>
                <span className="rounded-full border border-indigo-400/30 bg-indigo-500/15 px-2 py-0.5 text-[10.5px] font-medium text-indigo-200">
                  Local-Only · Zero Disk Logging
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                Cloud AI models are completely blocked. Conversations live strictly in RAM and vanish
                on close.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {audit ? (
              <button
                type="button"
                onClick={() => usePrivacyIncognitoStore.setState({ tab: "audit" })}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                  isReady
                    ? "border-emerald-400/30 bg-emerald-500/15 text-emerald-300"
                    : "border-amber-400/35 bg-amber-500/15 text-amber-300"
                }`}
              >
                {isReady ? (
                  <ShieldCheckIcon className="size-3.5" aria-hidden />
                ) : (
                  <AlertTriangleIcon className="size-3.5" aria-hidden />
                )}
                {audit.passedCount}/{audit.totalCount} Checks
              </button>
            ) : null}
            <button
              type="button"
              onClick={handleWipeAndClose}
              aria-label="Wipe and close Private Mode"
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-200 transition-colors hover:bg-red-500/20 hover:text-red-200"
            >
              <Trash2Icon className="size-3.5" aria-hidden />
              Wipe &amp; Close
            </button>
          </div>
        </header>

        {/* Sub-navigation */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#0d0d16] px-6 py-2.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => usePrivacyIncognitoStore.setState({ tab: "chat" })}
              className={`cursor-pointer rounded-full px-3.5 py-1 text-xs font-medium transition-colors ${
                tab === "chat"
                  ? "bg-indigo-500/25 text-indigo-100 ring-1 ring-indigo-400/40"
                  : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
              }`}
            >
              Private Local Chat
            </button>
            <button
              type="button"
              onClick={() => usePrivacyIncognitoStore.setState({ tab: "audit" })}
              className={`cursor-pointer rounded-full px-3.5 py-1 text-xs font-medium transition-colors ${
                tab === "audit"
                  ? "bg-indigo-500/25 text-indigo-100 ring-1 ring-indigo-400/40"
                  : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
              }`}
            >
              Mac &amp; Local AI Security Audit
            </button>
          </div>

          {tab === "chat" ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-zinc-400">Local Model:</span>
              <select
                aria-label="Local model for Private Mode"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="h-7 rounded-full border border-white/15 bg-[#151624] px-3 text-xs text-zinc-100 outline-none focus:border-indigo-400"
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
          ) : null}
        </div>

        {/* Body */}
        {tab === "chat" ? (
          <div className="flex min-h-0 flex-1 flex-col">
            {audit && !audit.readyForPrivacyMode ? (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-amber-500/25 bg-amber-500/10 px-6 py-2.5 text-xs text-amber-200">
                <div className="flex items-center gap-2">
                  <ShieldOffIcon className="size-4 shrink-0 text-amber-400" aria-hidden />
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
                <div className="mx-auto my-8 max-w-md space-y-3 rounded-2xl border border-white/10 bg-[#11121d] p-5 text-center">
                  <ShieldCheckIcon className="mx-auto size-8 text-indigo-400" aria-hidden />
                  <h3 className="text-sm font-semibold text-white">
                    Ephemeral Local-Only Session Ready
                  </h3>
                  <p className="text-xs leading-relaxed text-zinc-400">
                    Talk freely about private finances, health, or confidential notes. Prompts go
                    strictly to <code className="text-indigo-300">127.0.0.1:1234</code>, never touch
                    OpenAI/Google/Anthropic, and are never written to M3&apos;s database.
                  </p>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[82%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                        msg.role === "user"
                          ? "border border-indigo-400/30 bg-indigo-500/20 text-white"
                          : "border border-white/10 bg-[#141523] text-zinc-100"
                      }`}
                    >
                      {msg.content}
                    </div>
                  </div>
                ))
              )}
              {chatError ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
                  {chatError}
                </div>
              ) : null}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="flex shrink-0 items-center gap-2 border-t border-white/10 bg-[#0f101a] px-6 py-4"
            >
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Ask your local model privately (never saved to disk or sent to cloud)…"
                className="h-10 min-w-0 flex-1 rounded-full border border-white/15 bg-[#151624] px-4 text-sm text-white placeholder:text-zinc-500 outline-none focus:border-indigo-400"
              />
              <Button
                type="submit"
                size="sm"
                disabled={sending || !draft.trim()}
                className="h-10 rounded-full bg-indigo-500 px-4 text-white hover:bg-indigo-400"
              >
                <SendIcon className="mr-1.5 size-3.5" aria-hidden />
                {sending ? "Thinking locally…" : "Send"}
              </Button>
            </form>
          </div>
        ) : (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#121320] p-4">
              <div>
                <div className="text-sm font-semibold text-white">
                  Mac &amp; Local AI Privacy Audit
                </div>
                <p className="text-xs text-zinc-400">
                  Checks LM Studio plaintext logging, permissions, remote relays, loopback isolation,
                  safe model formats, FileVault, and macOS Firewall.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={auditing}
                  onClick={() => void runAudit()}
                >
                  <RefreshCwIcon className={`mr-1.5 size-3.5 ${auditing ? "animate-spin" : ""}`} />
                  Re-run audit
                </Button>
                <Button
                  size="sm"
                  disabled={hardening}
                  className="bg-indigo-500 text-white hover:bg-indigo-400"
                  onClick={() => void handleAutoHarden()}
                >
                  <SparklesIcon className="mr-1.5 size-3.5" aria-hidden />
                  {hardening ? "Hardening…" : "Auto-Harden LM Studio"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard.writeText(DEEP_AUDIT_PROMPT);
                    setCopiedPrompt(true);
                    window.setTimeout(() => setCopiedPrompt(false), 1800);
                  }}
                >
                  <CopyIcon className="mr-1.5 size-3.5" aria-hidden />
                  {copiedPrompt ? "Copied AI prompt" : "Copy Deep AI Audit Prompt"}
                </Button>
              </div>
            </div>

            {hardenNote ? (
              <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
                {hardenNote}
              </div>
            ) : null}

            <div className="space-y-2">
              {(audit?.checks ?? []).map((check) => (
                <div
                  key={check.id}
                  className="flex items-start justify-between gap-4 rounded-xl border border-white/10 bg-[#11121d] px-4 py-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      {check.status === "pass" ? (
                        <CheckCircle2Icon className="size-4 text-emerald-400" aria-hidden />
                      ) : (
                        <AlertTriangleIcon
                          className={`size-4 ${check.status === "fail" ? "text-red-400" : "text-amber-400"}`}
                          aria-hidden
                        />
                      )}
                      {check.title}
                    </div>
                    <p className="text-xs text-zinc-400">{check.summary}</p>
                    {check.remediation ? (
                      <p className="text-[11.5px] text-indigo-300">{check.remediation}</p>
                    ) : null}
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase ${
                      check.status === "pass"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : check.status === "fail"
                          ? "bg-red-500/20 text-red-300"
                          : "bg-amber-500/20 text-amber-300"
                    }`}
                  >
                    {check.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
