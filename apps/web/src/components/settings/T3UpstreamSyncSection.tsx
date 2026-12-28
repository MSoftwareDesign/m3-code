import { useGT } from "gt-react";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  ExternalLinkIcon,
  EyeIcon,
  GitBranchIcon,
  GitMergeIcon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { useProjects } from "../../state/entities";
import { Button } from "../ui/button";
import { SettingsSection } from "./settingsLayout";
import {
  buildUpstreamAiPrompt,
  fetchUpstreamSyncReport,
  M3_REPO,
  resolveLocalM3RepoPath,
  type UpstreamCommitCategory,
  type UpstreamSyncReport,
} from "./t3UpstreamSync.logic";

const CATEGORY_BADGE_CLASS: Record<UpstreamCommitCategory, string> = {
  feature: "border-primary/35 bg-primary/12 text-primary",
  fix: "border-emerald-500/35 bg-emerald-500/12 text-emerald-500",
  perf: "border-sky-500/35 bg-sky-500/12 text-sky-500",
  other: "border-border bg-muted/60 text-muted-foreground",
};

const CATEGORY_LABEL: Record<UpstreamCommitCategory, string> = {
  feature: "Feature",
  fix: "Fix",
  perf: "Perf",
  other: "Change",
};

export function T3UpstreamSyncSection({
  fetchImpl = fetch,
  localRepoPathOverride,
}: {
  readonly fetchImpl?: typeof fetch;
  readonly localRepoPathOverride?: string | null;
}) {
  const gt = useGT();
  const projects = useProjects();
  const localRepoPath =
    localRepoPathOverride !== undefined ? localRepoPathOverride : resolveLocalM3RepoPath(projects);
  const [report, setReport] = useState<UpstreamSyncReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedShas, setSelectedShas] = useState<ReadonlySet<string>>(() => new Set());
  const [filterMode, setFilterMode] = useState<"all" | "features">("all");
  const [showConflicts, setShowConflicts] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [promptCopied, setPromptCopied] = useState(false);

  const runCheck = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchUpstreamSyncReport(fetchImpl);
      setReport(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not check upstream T3 Code updates.");
    } finally {
      setLoading(false);
    }
  }, [fetchImpl]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches upstream sync report when About settings opens
  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  const toggleHighlight = (sha: string) => {
    setSelectedShas((current) => {
      const next = new Set(current);
      if (next.has(sha)) next.delete(sha);
      else next.add(sha);
      return next;
    });
    setPromptCopied(false);
  };

  const aiPrompt = report ? buildUpstreamAiPrompt(report, selectedShas, localRepoPath) : "";
  const visibleHighlights = report
    ? report.highlights.filter((item) => filterMode === "all" || item.category === "feature")
    : [];
  const featureCount = report
    ? report.highlights.filter((item) => item.category === "feature").length
    : 0;

  const statusMeta = !report
    ? null
    : report.status === "up_to_date"
      ? {
          icon: CheckCircle2Icon,
          badge: gt`Up to date`,
          badgeClass: "border-emerald-500/35 bg-emerald-500/12 text-emerald-500",
          headline: gt`M3 Code is up to date with upstream T3 Code.`,
        }
      : report.status === "clean_ready"
        ? {
            icon: GitMergeIcon,
            badge: gt`Clean T3 Upstream Update`,
            badgeClass: "border-sky-500/35 bg-sky-500/12 text-sky-500",
            headline: gt`${report.commitsAhead.toLocaleString()} upstream T3 commit(s) ready with no detected conflicts.`,
          }
        : {
            icon: AlertTriangleIcon,
            badge: gt`Intertwined T3 Updates`,
            badgeClass: "border-amber-500/35 bg-amber-500/12 text-amber-500",
            headline: gt`${report.commitsAhead.toLocaleString()} upstream T3 commit(s) ahead · ${report.conflictingFiles.length} overlapping M3 file(s).`,
          };

  const handleCopyPrompt = () => {
    if (!aiPrompt) return;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(aiPrompt).catch(() => undefined);
    }
    setPromptCopied(true);
    setShowPromptPreview(true);
  };

  return (
    <SettingsSection
      id="t3-upstream-sync"
      title={gt`Smart T3 Upstream Sync`}
      headerAction={
        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            variant="ghost"
            render={
              <a
                href={`https://github.com/${M3_REPO}/actions/workflows/sync-upstream.yml`}
                target="_blank"
                rel="noreferrer noopener"
              />
            }
          >
            {gt`Sync workflow ↗`}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={loading}
            onClick={() => void runCheck()}
            data-testid="t3-upstream-check-btn"
          >
            <RefreshCwIcon
              className={cn("mr-1.5 size-3.5", loading && "animate-spin")}
              aria-hidden
            />
            {loading ? gt`Checking…` : gt`Check now`}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 px-3 py-3 text-xs sm:px-4">
        <p className="leading-relaxed text-muted-foreground">
          {gt`Compares M3 Code against upstream T3 Code (pingdotgg/t3code). Clean updates can merge as a labeled T3 Upstream Update; intertwined updates generate a ready-to-send AI review & selective-merge prompt.`}
        </p>

        {error ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive"
          >
            <span>{error}</span>
            <Button size="xs" variant="outline" onClick={() => void runCheck()}>
              {gt`Retry`}
            </Button>
          </div>
        ) : null}

        {loading && !report ? (
          <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/25 px-3 py-2.5 text-muted-foreground">
            <RefreshCwIcon className="size-3.5 animate-spin" aria-hidden />
            <span>{gt`Comparing M3 Code with upstream T3 Code…`}</span>
          </div>
        ) : null}

        {report && statusMeta ? (
          <div className="space-y-3" data-testid="t3-upstream-report" data-status={report.status}>
            {/* Status summary card */}
            <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  data-testid="t3-upstream-status-badge"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                    statusMeta.badgeClass,
                  )}
                >
                  <statusMeta.icon className="size-3.5 shrink-0" aria-hidden />
                  {statusMeta.badge}
                </span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  base {report.mergeBaseSha.slice(0, 7)} → upstream {report.upstreamSha.slice(0, 7)}
                </span>
              </div>
              <p className="mt-1.5 font-medium text-foreground">{statusMeta.headline}</p>
              {report.staleNotice ? (
                <p className="mt-1 text-[11px] text-muted-foreground">{report.staleNotice}</p>
              ) : null}

              {/* Action buttons */}
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {report.status !== "up_to_date" ? (
                  <>
                    <Button
                      size="xs"
                      variant="default"
                      onClick={handleCopyPrompt}
                      data-testid="t3-upstream-copy-prompt-btn"
                    >
                      {selectedShas.size > 0 ? (
                        <SparklesIcon className="mr-1.5 size-3.5 shrink-0" aria-hidden />
                      ) : (
                        <CopyIcon className="mr-1.5 size-3.5 shrink-0" aria-hidden />
                      )}
                      {promptCopied
                        ? gt`Prompt Copied`
                        : selectedShas.size > 0
                          ? gt`Copy AI Merge Prompt (${selectedShas.size} selected)`
                          : gt`Copy AI Review & Merge Prompt`}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setShowPromptPreview((v) => !v)}
                      data-testid="t3-upstream-toggle-prompt-btn"
                    >
                      <EyeIcon className="mr-1.5 size-3.5 shrink-0" aria-hidden />
                      {showPromptPreview ? gt`Hide prompt` : gt`View prompt`}
                    </Button>
                  </>
                ) : null}
                {report.prUrl ? (
                  <Button
                    size="xs"
                    variant="outline"
                    render={<a href={report.prUrl} target="_blank" rel="noreferrer noopener" />}
                  >
                    <GitBranchIcon className="mr-1.5 size-3.5 shrink-0" aria-hidden />
                    {gt`Open Clean Sync PR ↗`}
                  </Button>
                ) : null}
                <Button
                  size="xs"
                  variant="outline"
                  render={<a href={report.compareUrl} target="_blank" rel="noreferrer noopener" />}
                >
                  <ExternalLinkIcon className="mr-1.5 size-3.5 shrink-0" aria-hidden />
                  {gt`Diff on GitHub`}
                </Button>
              </div>
            </div>

            {/* Prompt preview */}
            {showPromptPreview && aiPrompt ? (
              <div
                data-testid="t3-upstream-prompt-preview"
                className="space-y-1.5 rounded-lg border border-primary/30 bg-primary/6 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">
                    {gt`AI Review & Selective Merge Prompt`}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {gt`Paste into your M3 Code chat`}
                  </span>
                </div>
                <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-md border border-border/60 bg-background/80 p-2.5 font-mono text-[11px] leading-relaxed text-foreground">
                  {aiPrompt}
                </pre>
              </div>
            ) : null}

            {/* Collapsible conflicting / overlapping files */}
            {report.conflictingFiles.length > 0 ? (
              <div className="rounded-lg border border-border/60 bg-background/50">
                <button
                  type="button"
                  onClick={() => setShowConflicts((v) => !v)}
                  data-testid="t3-upstream-conflicts-toggle"
                  className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left font-medium text-foreground hover:bg-muted/30"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {showConflicts ? (
                      <ChevronDownIcon className="size-3.5 text-muted-foreground" aria-hidden />
                    ) : (
                      <ChevronRightIcon className="size-3.5 text-muted-foreground" aria-hidden />
                    )}
                    {gt`Overlapping M3 files (${report.conflictingFiles.length})`}
                  </span>
                  <span className="text-[11px] font-normal text-muted-foreground">
                    {showConflicts ? gt`Hide` : gt`Inspect`}
                  </span>
                </button>
                {showConflicts ? (
                  <ul
                    data-testid="t3-upstream-conflicts-list"
                    className="max-h-40 space-y-1 overflow-auto border-t border-border/50 px-3 py-2 font-mono text-[11px] text-muted-foreground"
                  >
                    {report.conflictingFiles.map((file) => (
                      <li key={file} className="truncate">
                        {file}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}

            {/* Selectable notable upstream highlights */}
            {report.highlights.length > 0 ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-foreground">
                    {gt`Recent notable upstream T3 changes`}
                  </span>
                  <div className="inline-flex items-center gap-1">
                    <Button
                      size="xs"
                      variant={filterMode === "all" ? "secondary" : "ghost"}
                      onClick={() => setFilterMode("all")}
                    >
                      {gt`All (${report.highlights.length})`}
                    </Button>
                    {featureCount > 0 ? (
                      <Button
                        size="xs"
                        variant={filterMode === "features" ? "secondary" : "ghost"}
                        onClick={() => setFilterMode("features")}
                        data-testid="t3-upstream-filter-features"
                      >
                        {gt`Features (${featureCount})`}
                      </Button>
                    ) : null}
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {gt`Optionally check any items below to include them specifically in your AI merge prompt.`}
                </p>
                <ul className="max-h-60 divide-y divide-border/50 overflow-auto rounded-lg border border-border/60 bg-background/50">
                  {visibleHighlights.map((item) => {
                    const checked = selectedShas.has(item.sha);
                    return (
                      <li
                        key={item.sha}
                        className="flex items-start gap-2 px-2.5 py-2 hover:bg-muted/25"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleHighlight(item.sha)}
                          aria-label={`Select ${item.title}`}
                          className="mt-0.5 size-3.5 shrink-0 cursor-pointer accent-primary"
                        />
                        <span
                          data-testid="t3-upstream-category-badge"
                          className={cn(
                            "mt-px inline-flex h-[18px] w-14 shrink-0 items-center justify-center rounded border text-center text-[10px] font-medium leading-none",
                            CATEGORY_BADGE_CLASS[item.category],
                          )}
                        >
                          {CATEGORY_LABEL[item.category]}
                        </span>
                        <span className="min-w-0 flex-1 leading-snug text-foreground">
                          {item.title}
                        </span>
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="shrink-0 font-mono text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                        >
                          {item.prNumber !== null ? `#${item.prNumber}` : item.shortSha.slice(0, 7)}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </SettingsSection>
  );
}
