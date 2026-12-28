export type M3ReleaseOrigin = "m3-custom" | "t3-upstream" | "hybrid";

export type UpstreamCommitCategory = "feature" | "fix" | "perf" | "other";

export interface UpstreamHighlight {
  readonly sha: string;
  readonly shortSha: string;
  readonly title: string;
  readonly rawTitle: string;
  readonly prNumber: number | null;
  readonly date: string | null;
  readonly author: string | null;
  readonly category: UpstreamCommitCategory;
  readonly url: string;
}

export type UpstreamSyncStatus = "up_to_date" | "clean_ready" | "intertwined";

export interface UpstreamSyncReport {
  readonly status: UpstreamSyncStatus;
  readonly source: "actions-status" | "live-github-api";
  readonly checkedAt: string;
  readonly mergeBaseSha: string;
  readonly m3Sha: string | null;
  readonly upstreamSha: string;
  readonly commitsAhead: number;
  readonly conflictingFiles: readonly string[];
  readonly upstreamFilesChangedCount: number;
  readonly prUrl: string | null;
  readonly compareUrl: string;
  readonly highlights: readonly UpstreamHighlight[];
  readonly staleNotice?: string | undefined;
}

export const M3_REPO = "MSoftwareDesign/m3-code";
export const T3_UPSTREAM_REPO = "pingdotgg/t3code";
export const DEFAULT_M3_UPSTREAM_BASE_SHA = "64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff";
export const UPSTREAM_STATUS_JSON_URL = `https://raw.githubusercontent.com/${M3_REPO}/m3-upstream-status/status.json`;

/**
 * Detects whether a release's notes represent an M3 Code customization release,
 * a clean upstream T3 Code sync, or a hybrid merge release.
 */
export function detectReleaseOrigin(rawNotes: string): M3ReleaseOrigin {
  const normalized = rawNotes.trim();
  if (/<!--\s*release-origin:\s*t3-upstream\s*-->/i.test(normalized)) {
    return "t3-upstream";
  }
  if (/<!--\s*release-origin:\s*hybrid\s*-->/i.test(normalized)) {
    return "hybrid";
  }
  if (
    /^##\s+What's New\s*\(T3 Upstream/im.test(normalized) ||
    /\bT3 Upstream Update\b/i.test(normalized)
  ) {
    return "t3-upstream";
  }
  return "m3-custom";
}

export function releaseOriginLabel(origin: M3ReleaseOrigin): string {
  switch (origin) {
    case "t3-upstream":
      return "T3 Upstream Update";
    case "hybrid":
      return "M3 + T3 Upstream";
    default:
      return "M3 Code Update";
  }
}

const PR_SUFFIX_PATTERN = /\s*\(#(\d+)\)\s*$/;
const CONVENTIONAL_PREFIX_PATTERN = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i;

export function classifyUpstreamCommit(input: {
  readonly sha: string;
  readonly message: string;
  readonly date?: string | null | undefined;
  readonly author?: string | null | undefined;
}): { readonly highlight: UpstreamHighlight; readonly notable: boolean } {
  const firstLine = (input.message.split(/\r?\n/)[0] ?? "").trim();
  const prMatch = PR_SUFFIX_PATTERN.exec(firstLine);
  const prNumber = prMatch ? Number.parseInt(prMatch[1]!, 10) : null;
  const withoutPr = firstLine.replace(PR_SUFFIX_PATTERN, "").trim();

  const conv = CONVENTIONAL_PREFIX_PATTERN.exec(withoutPr);
  const rawType = conv?.[1]?.toLowerCase() ?? "";
  const scope = conv?.[2]?.trim() ?? "";
  const subject = conv?.[4]?.trim() || withoutPr;

  let category: UpstreamCommitCategory = "other";
  if (rawType === "feat") category = "feature";
  else if (rawType === "fix") category = "fix";
  else if (rawType === "perf") category = "perf";

  const isNoisyScope = /^(ci|test|tests|deps|build|release|chore|docs|i18n|mobile-nitro)$/i.test(
    scope,
  );
  const isNoisyType = /^(test|ci|chore|build|docs|style|revert)$/i.test(rawType);
  const isMergeNoise = /^merge\b/i.test(firstLine);

  const notable =
    !isMergeNoise &&
    !isNoisyType &&
    !isNoisyScope &&
    (category === "feature" || category === "fix" || category === "perf");

  const shortSha = input.sha.slice(0, 10);
  const formattedTitle = scope ? `${scope}: ${subject}` : subject;
  const url =
    prNumber !== null
      ? `https://github.com/${T3_UPSTREAM_REPO}/pull/${prNumber}`
      : `https://github.com/${T3_UPSTREAM_REPO}/commit/${input.sha}`;

  return {
    notable,
    highlight: {
      sha: input.sha,
      shortSha,
      title: formattedTitle,
      rawTitle: firstLine,
      prNumber,
      date: input.date ?? null,
      author: input.author ?? null,
      category,
      url,
    },
  };
}

interface RawActionsStatusPayload {
  readonly checkedAt?: string;
  readonly m3Sha?: string | null;
  readonly mergeBaseSha?: string;
  readonly upstreamSha?: string;
  readonly commitsAhead?: number;
  readonly status?: string;
  readonly prUrl?: string | null;
  readonly conflictingFiles?: readonly string[];
  readonly upstreamFilesChangedCount?: number;
  readonly highlights?: ReadonlyArray<{
    readonly sha: string;
    readonly title: string;
    readonly prNumber?: number | null;
    readonly date?: string | null;
    readonly author?: string | null;
    readonly category?: string;
  }>;
}

interface GitHubCompareCommit {
  readonly sha: string;
  readonly commit?: {
    readonly message?: string;
    readonly author?: { readonly name?: string; readonly date?: string };
  };
}

interface GitHubCompareFile {
  readonly filename?: string;
}

interface GitHubCompareResponse {
  readonly ahead_by?: number;
  readonly commits?: readonly GitHubCompareCommit[];
  readonly files?: readonly GitHubCompareFile[];
}

export function normalizeActionsStatusPayload(
  raw: RawActionsStatusPayload,
): UpstreamSyncReport | null {
  if (!raw || typeof raw !== "object") return null;
  const mergeBaseSha =
    typeof raw.mergeBaseSha === "string" && raw.mergeBaseSha.length >= 7
      ? raw.mergeBaseSha
      : DEFAULT_M3_UPSTREAM_BASE_SHA;
  const upstreamSha =
    typeof raw.upstreamSha === "string" && raw.upstreamSha.length >= 7 ? raw.upstreamSha : "";
  if (!upstreamSha) return null;

  const commitsAhead = typeof raw.commitsAhead === "number" ? Math.max(0, raw.commitsAhead) : 0;
  const conflictingFiles = Array.isArray(raw.conflictingFiles)
    ? raw.conflictingFiles.filter((f): f is string => typeof f === "string" && f.length > 0)
    : [];

  let status: UpstreamSyncStatus = "up_to_date";
  if (commitsAhead === 0 || raw.status === "up_to_date") {
    status = "up_to_date";
  } else if (
    raw.status === "clean_pr_ready" ||
    (raw.status !== "conflicts" && conflictingFiles.length === 0)
  ) {
    status = "clean_ready";
  } else {
    status = "intertwined";
  }

  const highlights: UpstreamHighlight[] = Array.isArray(raw.highlights)
    ? raw.highlights
        .filter((h) => h && typeof h.sha === "string" && typeof h.title === "string")
        .map((h) => {
          const classified = classifyUpstreamCommit({
            sha: h.sha,
            message: h.title,
            date: h.date,
            author: h.author,
          });
          const category: UpstreamCommitCategory =
            h.category === "feature" ||
            h.category === "fix" ||
            h.category === "perf" ||
            h.category === "other"
              ? h.category
              : classified.highlight.category;
          const prNumber =
            typeof h.prNumber === "number" ? h.prNumber : classified.highlight.prNumber;
          return {
            ...classified.highlight,
            prNumber,
            category,
            url:
              prNumber !== null
                ? `https://github.com/${T3_UPSTREAM_REPO}/pull/${prNumber}`
                : `https://github.com/${T3_UPSTREAM_REPO}/commit/${h.sha}`,
          };
        })
    : [];

  return {
    status,
    source: "actions-status",
    checkedAt: typeof raw.checkedAt === "string" ? raw.checkedAt : new Date().toISOString(),
    mergeBaseSha,
    m3Sha: typeof raw.m3Sha === "string" ? raw.m3Sha : null,
    upstreamSha,
    commitsAhead,
    conflictingFiles,
    upstreamFilesChangedCount:
      typeof raw.upstreamFilesChangedCount === "number" ? raw.upstreamFilesChangedCount : 0,
    prUrl: typeof raw.prUrl === "string" && raw.prUrl.length > 0 ? raw.prUrl : null,
    compareUrl: `https://github.com/${T3_UPSTREAM_REPO}/compare/${mergeBaseSha.slice(0, 10)}...${upstreamSha.slice(0, 10)}`,
    highlights,
  };
}

/**
 * Fetches the latest Smart T3 Upstream Sync analysis.
 * 1. Reads the exact conflict analysis from `m3-upstream-status/status.json` (published by GitHub Actions).
 * 2. Also checks live commits/file overlap via GitHub's public REST API so results are always
 *    available immediately—even before the first scheduled Action runs or right after a new T3 push.
 */
export async function fetchUpstreamSyncReport(
  fetchImpl: typeof fetch = fetch,
): Promise<UpstreamSyncReport> {
  const checkedAt = new Date().toISOString();
  let actionsReport: UpstreamSyncReport | null = null;

  try {
    const statusRes = await fetchImpl(`${UPSTREAM_STATUS_JSON_URL}?t=${Date.now()}`, {
      cache: "no-store",
    });
    if (statusRes.ok) {
      const parsed = (await statusRes.json()) as RawActionsStatusPayload;
      actionsReport = normalizeActionsStatusPayload(parsed);
    }
  } catch {
    // Fall back gracefully to live GitHub REST API below.
  }

  const baseSha = actionsReport?.mergeBaseSha ?? DEFAULT_M3_UPSTREAM_BASE_SHA;

  try {
    const headers = { Accept: "application/vnd.github+json" };
    const [upstreamCompareRes, upstreamCommitsRes, m3CompareRes] = await Promise.all([
      fetchImpl(`https://api.github.com/repos/${T3_UPSTREAM_REPO}/compare/${baseSha}...main`, {
        headers,
      }),
      fetchImpl(`https://api.github.com/repos/${T3_UPSTREAM_REPO}/commits?sha=main&per_page=80`, {
        headers,
      }),
      fetchImpl(`https://api.github.com/repos/${M3_REPO}/compare/${baseSha}...m3`, { headers }),
    ]);

    if (!upstreamCompareRes.ok) {
      if (actionsReport) {
        return {
          ...actionsReport,
          staleNotice: `Showing last GitHub Actions scan (live GitHub API returned ${upstreamCompareRes.status}).`,
        };
      }
      throw new Error(`GitHub upstream compare failed (${upstreamCompareRes.status})`);
    }

    const upstreamCompare = (await upstreamCompareRes.json()) as GitHubCompareResponse;
    const recentCommits = upstreamCommitsRes.ok
      ? ((await upstreamCommitsRes.json()) as readonly GitHubCompareCommit[])
      : [];
    const m3Compare = m3CompareRes.ok
      ? ((await m3CompareRes.json()) as GitHubCompareResponse)
      : null;

    const commitsAhead = upstreamCompare.ahead_by ?? 0;
    const newestCommit =
      recentCommits[0] ?? upstreamCompare.commits?.[upstreamCompare.commits.length - 1];
    const liveUpstreamSha = newestCommit?.sha ?? actionsReport?.upstreamSha ?? baseSha;
    const m3Commits = m3Compare?.commits ?? [];
    const liveM3Sha = m3Commits[m3Commits.length - 1]?.sha ?? actionsReport?.m3Sha ?? null;

    // Build notable highlights from the newest upstream commits (newest first).
    const commitPool =
      recentCommits.length > 0
        ? recentCommits
        : [...(upstreamCompare.commits ?? [])].reverse().slice(0, 40);
    const classified = commitPool
      .filter((commit) => commit.sha !== baseSha && typeof commit.commit?.message === "string")
      .map((commit) =>
        classifyUpstreamCommit({
          sha: commit.sha,
          message: commit.commit?.message ?? "",
          date: commit.commit?.author?.date ?? null,
          author: commit.commit?.author?.name ?? null,
        }),
      );
    const notableHighlights = classified
      .filter((item) => item.notable)
      .map((item) => item.highlight);
    const liveHighlights = (
      notableHighlights.length > 0 ? notableHighlights : classified.map((item) => item.highlight)
    ).slice(0, 24);

    // If Actions already ran an exact `git merge` check on this exact upstream SHA, trust its exact conflict list!
    if (
      actionsReport !== null &&
      actionsReport.upstreamSha.slice(0, 10) === liveUpstreamSha.slice(0, 10)
    ) {
      return {
        ...actionsReport,
        checkedAt,
        m3Sha: liveM3Sha ?? actionsReport.m3Sha,
        highlights: liveHighlights.length > 0 ? liveHighlights : actionsReport.highlights,
      };
    }

    // Otherwise estimate overlapping files directly by intersecting M3-modified files & upstream-modified files.
    const m3ChangedFiles = new Set(
      (m3Compare?.files ?? [])
        .map((f) => f.filename)
        .filter((f): f is string => typeof f === "string" && f.length > 0),
    );
    const upstreamChangedFiles = (upstreamCompare.files ?? [])
      .map((f) => f.filename)
      .filter((f): f is string => typeof f === "string" && f.length > 0);
    const liveOverlaps = upstreamChangedFiles
      .filter((filename) => m3ChangedFiles.has(filename))
      .sort();

    // Merge with any previously known exact conflict files from Actions if Actions had an older snapshot.
    const mergedConflicts = Array.from(
      new Set([...(actionsReport?.conflictingFiles ?? []), ...liveOverlaps]),
    ).sort();

    const status: UpstreamSyncStatus =
      commitsAhead === 0
        ? "up_to_date"
        : mergedConflicts.length > 0
          ? "intertwined"
          : "clean_ready";

    return {
      status,
      source: "live-github-api",
      checkedAt,
      mergeBaseSha: baseSha,
      m3Sha: liveM3Sha,
      upstreamSha: liveUpstreamSha,
      commitsAhead,
      conflictingFiles: mergedConflicts,
      upstreamFilesChangedCount: Math.max(
        upstreamChangedFiles.length,
        actionsReport?.upstreamFilesChangedCount ?? 0,
      ),
      prUrl: actionsReport?.prUrl ?? null,
      compareUrl: `https://github.com/${T3_UPSTREAM_REPO}/compare/${baseSha.slice(0, 10)}...${liveUpstreamSha.slice(0, 10)}`,
      highlights: liveHighlights.length > 0 ? liveHighlights : (actionsReport?.highlights ?? []),
    };
  } catch (error) {
    if (actionsReport) {
      return {
        ...actionsReport,
        staleNotice: `Showing last GitHub Actions scan (live check unavailable).`,
      };
    }
    throw error;
  }
}

/**
 * Resolves the user's local M3 Code repository path dynamically from their open projects
 * (never hardcoding a specific machine or username path).
 */
export function resolveLocalM3RepoPath(
  projects: ReadonlyArray<{
    readonly title?: string | null | undefined;
    readonly workspaceRoot?: string | null | undefined;
    readonly repositoryIdentity?:
      | { readonly canonicalKey?: string | null | undefined }
      | null
      | undefined;
  }>,
): string | null {
  for (const project of projects) {
    const root = project.workspaceRoot?.trim();
    if (!root) continue;
    const canonical = project.repositoryIdentity?.canonicalKey?.toLowerCase() ?? "";
    if (canonical.includes("m3-code")) {
      return root;
    }
    if (/(?:^|[\\/])m3-code(?:[\\/]?$)/i.test(root)) {
      return root;
    }
    const title = project.title?.trim().toLowerCase() ?? "";
    if (title === "m3 code" || title === "m3-code") {
      return root;
    }
  }
  return null;
}

/**
 * Generates a ready-to-send AI review & selective-merge prompt tailored to M3 Code.
 */
export function buildUpstreamAiPrompt(
  report: UpstreamSyncReport,
  selectedHighlightShas: ReadonlySet<string> = new Set(),
  localRepoPath?: string | null,
): string {
  const selected = report.highlights.filter((item) => selectedHighlightShas.has(item.sha));
  const topConflicts = report.conflictingFiles.slice(0, 20);
  const remainingConflicts = Math.max(0, report.conflictingFiles.length - topConflicts.length);
  const trimmedRepoPath = localRepoPath?.trim() || null;
  const repoDisplay = trimmedRepoPath
    ? `${trimmedRepoPath}, branch m3`
    : "my local M3 Code repository directory, branch m3";
  const repoTarget = trimmedRepoPath
    ? `\`${trimmedRepoPath}\``
    : "my local M3 Code repository directory";

  const lines: string[] = [
    `Please analyze upstream T3 Code updates (${T3_UPSTREAM_REPO}@main, currently at ${report.upstreamSha.slice(0, 10)}) against my M3 Code fork (${repoDisplay}, last synced base ${report.mergeBaseSha.slice(0, 10)}, ${report.commitsAhead.toLocaleString()} upstream commits ahead).`,
    "",
  ];

  if (selected.length > 0) {
    lines.push(
      "I specifically picked these upstream T3 Code items to inspect & potentially port into M3 Code:",
    );
    for (const item of selected) {
      const prTag = item.prNumber ? ` (#${item.prNumber})` : "";
      lines.push(`- [${item.category}] ${item.title}${prTag} — ${item.shortSha} (${item.url})`);
    }
    lines.push("");
  } else {
    const sample = report.highlights.slice(0, 12);
    if (sample.length > 0) {
      lines.push("Recent notable upstream T3 Code changes include:");
      for (const item of sample) {
        const prTag = item.prNumber ? ` (#${item.prNumber})` : "";
        lines.push(`- [${item.category}] ${item.title}${prTag} — ${item.shortSha}`);
      }
      lines.push("");
    }
  }

  if (topConflicts.length > 0) {
    lines.push(
      `Overlapping / conflicting files with M3 Code customizations (${report.conflictingFiles.length} detected):`,
    );
    for (const file of topConflicts) {
      lines.push(`- ${file}`);
    }
    if (remainingConflicts > 0) {
      lines.push(`- …and ${remainingConflicts} more overlapping file(s)`);
    }
    lines.push("");
  }

  if (selected.length > 0) {
    lines.push("Please do the following step by step:");
    lines.push(
      `1. Fetch \`upstream/main\` in ${repoTarget} and inspect the exact diffs for the selected upstream T3 Code commits above.`,
    );
    lines.push(
      "2. Summarize what each change does, whether it overlaps any M3 Code customizations, and confirm the cleanest way to port it (cherry-pick vs. targeted adaptation).",
    );
    lines.push(
      "3. Port the selected features cleanly while preserving ALL existing M3 Code customizations (Settings popout window, Dynamic Island PiP, LM Studio integration, sidebar hover-morph rename icons, Pop/Tap notification sounds, Private Mode, etc.) and keeping `apps/web/src/data/chatGptArchiveFolders.json` empty (`[]`).",
    );
    lines.push(
      "4. Run typechecks, Chromium click-through tests, and `vp build`, then bump `M3_VERSION` and add `<!-- release-origin: hybrid -->` to `M3_RELEASE_NOTES.md` before pushing.",
    );
  } else {
    lines.push("Please do the following step by step:");
    lines.push(
      `1. Fetch \`upstream/main\` in ${repoTarget} and concisely group & list the coolest/highest-impact new T3 Code features and bug fixes since my last sync (\`${report.mergeBaseSha.slice(0, 10)}\`), flagging which ones are clean vs. intertwined with M3 customizations.`,
    );
    lines.push(
      "2. Ask me which ones I want to pull in (or whether I want a full conflict-resolved merge) BEFORE modifying any code.",
    );
    lines.push(
      "3. Once I pick, cleanly cherry-pick or adapt only the chosen T3 features (or resolve the full merge) while preserving all M3 Code customizations and keeping `apps/web/src/data/chatGptArchiveFolders.json` empty (`[]`).",
    );
    lines.push(
      "4. Verify with typechecks, Chromium tests, and `vp build`, and tag `M3_RELEASE_NOTES.md` with `<!-- release-origin: t3-upstream -->` (for pure T3 syncs) or `<!-- release-origin: hybrid -->` (for selective ports) before releasing.",
    );
  }

  return lines.join("\n");
}
