import type { ChatArchiveImportResult, ChatArchiveInspectResult } from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { Link } from "@tanstack/react-router";
import {
  CheckCircle2Icon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  ExternalLinkIcon,
  FolderOpenIcon,
  ImportIcon,
} from "lucide-react";
import { msg, T, useGT } from "gt-react";
import { useState, type CSSProperties } from "react";

import { m } from "../../i18n/messages";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { chatArchiveImport, chatArchiveInspect } from "../../state/agentSessions";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

const PENDING_EXPORTS_KEY = "m3.pendingChatExports.v1";

type WebChatSource = "chatgpt" | "claude" | "gemini";

interface PendingExportEntry {
  readonly status: "waiting" | "imported";
  readonly updatedAt: string;
}

type PendingExportsMap = Partial<Record<WebChatSource, PendingExportEntry>>;

export function readPendingChatExports(): PendingExportsMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PENDING_EXPORTS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as PendingExportsMap)
      : {};
  } catch {
    return {};
  }
}

function writePendingChatExports(next: PendingExportsMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PENDING_EXPORTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
}

export function getWaitingChatExportSources(): readonly WebChatSource[] {
  const map = readPendingChatExports();
  return (["chatgpt", "claude", "gemini"] as const).filter(
    (source) => map[source]?.status === "waiting",
  );
}

const WEB_PROVIDERS: ReadonlyArray<{
  readonly id: WebChatSource;
  readonly name: string;
  readonly url: string;
  readonly urlLabel: () => string;
  readonly hint: () => string;
  readonly typicalWait: () => string;
}> = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    url: "https://chatgpt.com",
    urlLabel: () => m(msg("Open ChatGPT")),
    hint: () =>
      m(
        msg(
          "Open your account settings and look for Data Controls / Export data. OpenAI emails a .zip file.",
        ),
      ),
    typicalWait: () => m(msg("Usually minutes to a few hours")),
  },
  {
    id: "claude",
    name: "Claude",
    url: "https://claude.ai",
    urlLabel: () => m(msg("Open Claude")),
    hint: () =>
      m(
        msg(
          "Open your account settings and look for Privacy / Export data. Anthropic emails a .zip download link.",
        ),
      ),
    typicalWait: () => m(msg("Usually minutes to a day")),
  },
  {
    id: "gemini",
    name: "Gemini (Google)",
    url: "https://takeout.google.com",
    urlLabel: () => m(msg("Open Google Takeout")),
    hint: () =>
      m(
        msg(
          'In Google Takeout, select "My Activity" (not the separate Gemini checkbox), click "All activity data included", choose "Gemini Apps", and export. Google emails a .zip download link.',
        ),
      ),
    typicalWait: () => m(msg("Can take minutes to a few days")),
  },
];

const HELP_PROMPT =
  "Help me export my ChatGPT, Claude, or Gemini chat history right now and import the downloaded archive into M3 Code.";

const GLASS_TILE_STYLE: CSSProperties = {
  background: "color-mix(in oklab, var(--foreground) 4.5%, transparent)",
  borderColor: "color-mix(in oklab, var(--foreground) 10%, transparent)",
  boxShadow: "inset 0 1px 0 0 color-mix(in oklab, white 8%, transparent)",
};

const SOURCE_LABELS: Record<string, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  mixed: "Multiple providers",
  unknown: "Unknown format",
};

export function ChatImportPanel({
  variant = "standard",
  compact = false,
  onNavigateAway,
}: {
  readonly variant?: "standard" | "glass";
  readonly compact?: boolean;
  readonly onNavigateAway?: () => void;
}) {
  const gt = useGT();
  const glass = variant === "glass";
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const runInspect = useAtomCommand(chatArchiveInspect, { reportFailure: false });
  const runImport = useAtomCommand(chatArchiveImport, { reportFailure: false });

  const [pending, setPending] = useState<PendingExportsMap>(() => readPendingChatExports());
  const [archivePath, setArchivePath] = useState("");
  const [inspecting, setInspecting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<ChatArchiveInspectResult | null>(null);
  const [importedResult, setImportedResult] = useState<ChatArchiveImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedHelp, setCopiedHelp] = useState(false);

  const waitingSources = WEB_PROVIDERS.filter((item) => pending[item.id]?.status === "waiting");

  const updatePending = (next: PendingExportsMap) => {
    setPending(next);
    writePendingChatExports(next);
  };

  const toggleWaiting = (source: WebChatSource) => {
    const current = pending[source];
    const next: PendingExportsMap = { ...pending };
    if (current?.status === "waiting") {
      delete next[source];
    } else {
      next[source] = { status: "waiting", updatedAt: new Date().toISOString() };
    }
    updatePending(next);
  };

  const openProviderSite = async (url: string) => {
    const api = readLocalApi();
    if (api) {
      await api.shell.openExternal(url).catch(() => undefined);
      return;
    }
    await window.desktopBridge?.openExternal(url).catch(() => undefined);
  };

  const inspectPath = async (targetPath: string) => {
    const trimmed = targetPath.trim();
    if (!trimmed) return;
    if (!primaryEnvironmentId) {
      setError(gt`Connect to this Mac's M3 server before importing.`);
      return;
    }
    setInspecting(true);
    setError(null);
    setPreview(null);
    setImportedResult(null);
    try {
      const result = await runInspect({
        environmentId: primaryEnvironmentId,
        input: { path: trimmed },
      });
      if (result._tag === "Failure") {
        const failure = squashAtomCommandFailure(result);
        setError(failure instanceof Error ? failure.message : gt`Could not inspect that export.`);
        return;
      }
      setPreview(result.value);
      if (result.value.conversationCount === 0) {
        setError(
          result.value.warnings[0] ??
            gt`No ChatGPT, Claude, or Gemini conversations were found there. Choose the exported .zip, conversations.json, or Google Takeout Gemini folder.`,
        );
      }
    } finally {
      setInspecting(false);
    }
  };

  const handlePickArchive = async () => {
    setError(null);
    const picker = window.desktopBridge?.pickChatArchivePath;
    if (!picker) {
      setError(
        gt`File picker requires the updated M3 Code app binary. Paste the full path to your .zip, .json, or export folder below instead.`,
      );
      return;
    }
    const chosen = await picker().catch(() => null);
    if (!chosen) return;
    setArchivePath(chosen);
    await inspectPath(chosen);
  };

  const handleImport = async () => {
    const trimmed = archivePath.trim();
    if (!trimmed || !primaryEnvironmentId) return;
    setImporting(true);
    setError(null);
    try {
      const result = await runImport({
        environmentId: primaryEnvironmentId,
        input: { path: trimmed },
      });
      if (result._tag === "Failure") {
        const failure = squashAtomCommandFailure(result);
        setError(failure instanceof Error ? failure.message : gt`Import failed.`);
        return;
      }
      setImportedResult(result.value);
      // Mark matching waiting exports as imported.
      const nextPending: PendingExportsMap = { ...pending };
      const nowIso = new Date().toISOString();
      if (result.value.detectedSource === "mixed" && preview) {
        for (const entry of preview.bySource) {
          nextPending[entry.source] = { status: "imported", updatedAt: nowIso };
        }
      } else if (
        result.value.detectedSource === "chatgpt" ||
        result.value.detectedSource === "claude" ||
        result.value.detectedSource === "gemini"
      ) {
        nextPending[result.value.detectedSource] = { status: "imported", updatedAt: nowIso };
      }
      updatePending(nextPending);
    } finally {
      setImporting(false);
    }
  };

  const copyHelpPrompt = async () => {
    try {
      await navigator.clipboard.writeText(HELP_PROMPT);
      setCopiedHelp(true);
      window.setTimeout(() => setCopiedHelp(false), 1800);
    } catch {
      // Ignore clipboard failures.
    }
  };

  const cardClass = glass
    ? "rounded-2xl border p-3"
    : "rounded-xl border border-border bg-background/60 p-3";

  return (
    <div className={cn("space-y-3", compact && "space-y-2.5")}>
      {/* 1. Local coding agent sessions (instant) */}
      <div
        className={cn(cardClass, "flex flex-wrap items-center justify-between gap-2.5")}
        style={glass ? GLASS_TILE_STYLE : undefined}
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="text-xs font-semibold text-foreground">
            <T>Codex &amp; Claude Code on this Mac</T>{" "}
            <span className="font-normal text-success-foreground">{gt`· Instant`}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            <T>
              Existing local Codex and Claude Code sessions import directly without waiting for an
              export email.
            </T>
          </p>
        </div>
        {primaryEnvironmentId ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onNavigateAway?.()}
            render={<Link to="/welcome" hash={`agents:${primaryEnvironmentId}`} />}
          >
            <ImportIcon className="size-3.5" aria-hidden />
            <T>Import local sessions</T>
          </Button>
        ) : null}
      </div>

      {/* 2. Waiting-for-email resume banner */}
      {waitingSources.length > 0 ? (
        <div className="rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <ClockIcon className="size-3.5 text-primary" aria-hidden />
            {gt`Waiting on ${{ providers: waitingSources.map((s) => s.name).join(", ") }} export email`}
          </div>
          <p className="mt-1 leading-relaxed text-muted-foreground">
            <T>
              You can close this and use M3 right away. When your download arrives, come back to{" "}
              <strong className="font-semibold text-foreground">
                Settings → General → Import chats
              </strong>{" "}
              and select the .zip or folder below to finish. Your pending request stays bookmarked
              here.
            </T>
          </p>
        </div>
      ) : null}

      {/* 3. Cloud web chat exports (timeless) */}
      <div className="grid gap-2 sm:grid-cols-3">
        {WEB_PROVIDERS.map((provider) => {
          const entry = pending[provider.id];
          const isWaiting = entry?.status === "waiting";
          const isImported = entry?.status === "imported";
          return (
            <div
              key={provider.id}
              className={cn(cardClass, "flex flex-col justify-between gap-2.5")}
              style={glass ? GLASS_TILE_STYLE : undefined}
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold text-foreground">{provider.name}</span>
                  {isImported ? (
                    <span className="inline-flex items-center gap-1 text-2xs font-medium text-success-foreground">
                      <CheckCircle2Icon className="size-3" aria-hidden />
                      {gt`Imported`}
                    </span>
                  ) : isWaiting ? (
                    <span className="inline-flex items-center gap-1 text-2xs font-medium text-primary">
                      <ClockIcon className="size-3" aria-hidden />
                      {gt`Waiting`}
                    </span>
                  ) : null}
                </div>
                <p className="text-2xs leading-relaxed text-muted-foreground">{provider.hint()}</p>
                <p className="text-2xs text-muted-foreground/80">{provider.typicalWait()}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void openProviderSite(provider.url)}
                >
                  {provider.urlLabel()}
                  <ExternalLinkIcon className="size-3 opacity-70" aria-hidden />
                </Button>
                <Button
                  size="xs"
                  variant={isWaiting ? "secondary" : "ghost"}
                  onClick={() => toggleWaiting(provider.id)}
                >
                  {isWaiting ? gt`Clear reminder` : gt`Waiting for email`}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {/* 4. Universal archive picker & importer */}
      <div className={cn(cardClass, "space-y-2.5")} style={glass ? GLASS_TILE_STYLE : undefined}>
        <div className="space-y-0.5">
          <div className="text-xs font-semibold text-foreground">
            <T>Already have your export file?</T>
          </div>
          <p className="text-xs text-muted-foreground">
            <T>
              Pick the downloaded .zip, conversations.json, or Google Takeout folder. M3
              auto-detects the format, skips duplicates on re-import, and lets you continue any chat
              with any model.
            </T>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={inspecting || importing}
            onClick={() => void handlePickArchive()}
          >
            <FolderOpenIcon className="size-3.5" aria-hidden />
            {inspecting ? gt`Scanning…` : gt`Choose .zip, .json, or folder`}
          </Button>
          <div className="flex min-w-48 flex-1 items-center gap-1.5">
            <Input
              size="sm"
              aria-label={gt`Export file or folder path`}
              placeholder={gt`Or paste path (e.g. ~/Downloads/export.zip)`}
              value={archivePath}
              onChange={(event) => {
                setArchivePath(event.currentTarget.value);
                setPreview(null);
                setImportedResult(null);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && archivePath.trim() && !inspecting && !importing) {
                  event.preventDefault();
                  void inspectPath(archivePath);
                }
              }}
            />
            {archivePath.trim() && !preview ? (
              <Button
                size="sm"
                variant="outline"
                disabled={inspecting || importing}
                onClick={() => void inspectPath(archivePath)}
              >
                {inspecting ? gt`Scanning…` : gt`Scan`}
              </Button>
            ) : null}
          </div>
        </div>

        {preview && preview.conversationCount > 0 ? (
          <div className="space-y-2 rounded-xl border border-border/80 bg-muted/30 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-foreground">
                  {SOURCE_LABELS[preview.detectedSource] ?? preview.detectedSource}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  · {gt`${preview.conversationCount} conversations`} ·{" "}
                  {gt`${preview.messageCount} messages`}
                </span>
              </div>
              <Button size="sm" disabled={importing} onClick={() => void handleImport()}>
                <ImportIcon className="size-3.5" aria-hidden />
                {importing ? gt`Importing…` : gt`Import ${preview.conversationCount} conversations`}
              </Button>
            </div>
            {preview.sampleTitles.length > 0 ? (
              <p className="truncate text-2xs text-muted-foreground">
                {gt`Includes:`} {preview.sampleTitles.slice(0, 4).join(" · ")}
              </p>
            ) : null}
            {preview.warnings.length > 0 ? (
              <p className="text-2xs text-warning-foreground">{preview.warnings.join(" ")}</p>
            ) : null}
          </div>
        ) : null}

        {importedResult ? (
          <div className="rounded-xl border border-success/30 bg-success/10 px-3 py-2 text-xs text-success-foreground">
            <div className="flex items-center gap-1.5 font-medium">
              <CheckCircle2Icon className="size-3.5 shrink-0" aria-hidden />
              {gt`Imported ${importedResult.importedCount} conversation${importedResult.importedCount === 1 ? "" : "s"} into ${importedResult.projectTitle}`}
              {importedResult.skippedCount > 0
                ? gt` (${importedResult.skippedCount} already imported)`
                : ""}
            </div>
          </div>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning-foreground"
          >
            {error}
          </p>
        ) : null}

        {/* Timeless escape hatch if a provider renames their export UI */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-2xs text-muted-foreground">
          <span>
            <T>
              Can&apos;t find a provider&apos;s export button? Menus change over time. Ask any M3
              agent for the latest export steps and drop the downloaded file right here.
            </T>
          </span>
          <Button size="xs" variant="ghost" onClick={() => void copyHelpPrompt()}>
            {copiedHelp ? (
              <>
                <CheckIcon className="size-3 text-success-foreground" />
                {gt`Prompt copied`}
              </>
            ) : (
              <>
                <CopyIcon className="size-3" />
                {gt`Copy help prompt`}
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
