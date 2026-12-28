import { describe, expect, it } from "vite-plus/test";

import {
  buildUpstreamAiPrompt,
  classifyUpstreamCommit,
  DEFAULT_M3_UPSTREAM_BASE_SHA,
  detectReleaseOrigin,
  fetchUpstreamSyncReport,
  normalizeActionsStatusPayload,
  releaseOriginLabel,
  resolveLocalM3RepoPath,
  type UpstreamSyncReport,
} from "./t3UpstreamSync.logic";

describe("t3UpstreamSync.logic", () => {
  it("detects release origin from M3_RELEASE_NOTES.md markers", () => {
    expect(detectReleaseOrigin("## What's New\n\n- **Pop sound**: fixed")).toBe("m3-custom");
    expect(
      detectReleaseOrigin(
        "<!-- release-origin: t3-upstream -->\n## What's New (T3 Upstream Update)\n- Synced",
      ),
    ).toBe("t3-upstream");
    expect(
      detectReleaseOrigin("<!-- release-origin: hybrid -->\n## What's New\n- Ported PR #123"),
    ).toBe("hybrid");
    expect(releaseOriginLabel("t3-upstream")).toBe("T3 Upstream Update");
    expect(releaseOriginLabel("hybrid")).toBe("M3 + T3 Upstream");
    expect(releaseOriginLabel("m3-custom")).toBe("M3 Code Update");
  });

  it("classifies conventional commits, extracts PR numbers, and filters CI/test noise", () => {
    const feat = classifyUpstreamCommit({
      sha: "1bf639dafaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      message: "feat(web): split-pane terminal tabs (#67424)\n\nDetailed body",
      date: "2026-12-27T12:00:00Z",
      author: "T3 Dev",
    });
    expect(feat.notable).toBe(true);
    expect(feat.highlight.category).toBe("feature");
    expect(feat.highlight.prNumber).toBe(67424);
    expect(feat.highlight.title).toBe("web: split-pane terminal tabs");
    expect(feat.highlight.url).toBe("https://github.com/pingdotgg/t3code/pull/67424");

    const noisyCi = classifyUpstreamCommit({
      sha: "b52a185901bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      message: "perf(ci): fetch only histories needed (#67483)",
    });
    expect(noisyCi.notable).toBe(false);
    expect(noisyCi.highlight.category).toBe("perf");
  });

  it("normalizes GitHub Actions status.json accurately for clean vs conflicted states", () => {
    const clean = normalizeActionsStatusPayload({
      checkedAt: "2026-12-28T08:00:00Z",
      mergeBaseSha: "64fe9a63cd58",
      upstreamSha: "abcdef123456",
      commitsAhead: 4,
      status: "clean_pr_ready",
      prUrl: "https://github.com/MSoftwareDesign/m3-code/pull/99",
      conflictingFiles: [],
      upstreamFilesChangedCount: 7,
      highlights: [
        {
          sha: "abcdef123456",
          title: "feat(web): faster diff viewer (#68001)",
          category: "feature",
        },
      ],
    });
    expect(clean?.status).toBe("clean_ready");
    expect(clean?.prUrl).toBe("https://github.com/MSoftwareDesign/m3-code/pull/99");
    expect(clean?.highlights[0]?.prNumber).toBe(68001);

    const conflicted = normalizeActionsStatusPayload({
      checkedAt: "2026-12-28T08:00:00Z",
      mergeBaseSha: "64fe9a63cd58",
      upstreamSha: "abcdef123456",
      commitsAhead: 50,
      status: "conflicts",
      conflictingFiles: [
        "apps/web/src/components/Sidebar.tsx",
        "packages/contracts/src/settings.ts",
      ],
    });
    expect(conflicted?.status).toBe("intertwined");
    expect(conflicted?.conflictingFiles).toHaveLength(2);
  });

  it("computes live upstream overlap when Actions status.json is not yet published", async () => {
    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("m3-upstream-status/status.json")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.includes("pingdotgg/t3code/compare/")) {
        return new Response(
          JSON.stringify({
            ahead_by: 12,
            commits: [
              {
                sha: "1111111111111111111111111111111111111111",
                commit: { message: "feat(web): smart diff folding (#68010)" },
              },
            ],
            files: [
              { filename: "apps/web/src/components/Sidebar.tsx" },
              { filename: "apps/web/src/newUpstreamOnlyFile.ts" },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("pingdotgg/t3code/commits")) {
        return new Response(
          JSON.stringify([
            {
              sha: "2222222222222222222222222222222222222222",
              commit: {
                message: "feat(web): live command history (#68020)",
                author: { name: "Alex", date: "2026-12-28T01:00:00Z" },
              },
            },
            {
              sha: "3333333333333333333333333333333333333333",
              commit: {
                message: "test(ci): stabilize flake (#68019)",
                author: { name: "Bot", date: "2026-12-28T00:30:00Z" },
              },
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes("MSoftwareDesign/m3-code/compare/")) {
        return new Response(
          JSON.stringify({
            ahead_by: 5,
            commits: [{ sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }],
            files: [
              { filename: "apps/web/src/components/Sidebar.tsx" },
              { filename: "apps/web/src/m3Only.ts" },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const report = await fetchUpstreamSyncReport(fakeFetch);
    expect(report.source).toBe("live-github-api");
    expect(report.mergeBaseSha).toBe(DEFAULT_M3_UPSTREAM_BASE_SHA);
    expect(report.status).toBe("intertwined");
    expect(report.commitsAhead).toBe(12);
    expect(report.conflictingFiles).toEqual(["apps/web/src/components/Sidebar.tsx"]);
    // Filtered out test(ci) noise and kept the notable feat(web) highlight.
    expect(report.highlights.map((h) => h.title)).toEqual(["web: live command history"]);
  });

  it("builds tailored AI prompts both for general discovery and for user-selected features", () => {
    const report: UpstreamSyncReport = {
      status: "intertwined",
      source: "actions-status",
      checkedAt: "2026-12-28T08:00:00Z",
      mergeBaseSha: "64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff",
      m3Sha: "c4d6d162f2",
      upstreamSha: "b52a185901",
      commitsAhead: 5545,
      conflictingFiles: [
        "apps/web/src/components/Sidebar.tsx",
        "packages/shared/src/themePalettes.ts",
      ],
      upstreamFilesChangedCount: 300,
      prUrl: null,
      compareUrl: "https://github.com/pingdotgg/t3code/compare/64fe9a63cd...b52a185901",
      highlights: [
        {
          sha: "1111111111111111",
          shortSha: "1111111111",
          title: "web: smart diff folding",
          rawTitle: "feat(web): smart diff folding (#68010)",
          prNumber: 68010,
          date: "2026-12-28T01:00:00Z",
          author: "Alex",
          category: "feature",
          url: "https://github.com/pingdotgg/t3code/pull/68010",
        },
      ],
    };

    const generalPrompt = buildUpstreamAiPrompt(report, new Set(), "/Users/alex/code/m3-code");
    expect(generalPrompt).toContain("5,545 upstream commits ahead");
    expect(generalPrompt).toContain("/Users/alex/code/m3-code");
    expect(generalPrompt).toContain("apps/web/src/components/Sidebar.tsx");
    expect(generalPrompt).toContain("Ask me which ones I want to pull in");

    const genericPrompt = buildUpstreamAiPrompt(report, new Set(), null);
    expect(genericPrompt).toContain("my local M3 Code repository directory");
    expect(genericPrompt).not.toContain("/Users/");

    const targetedPrompt = buildUpstreamAiPrompt(
      report,
      new Set(["1111111111111111"]),
      "/Users/alex/code/m3-code",
    );
    expect(targetedPrompt).toContain("I specifically picked these upstream T3 Code items");
    expect(targetedPrompt).toContain("web: smart diff folding (#68010)");
    expect(targetedPrompt).toContain("release-origin: hybrid");
    expect(targetedPrompt).not.toMatch(/telegram/i);

    expect(
      resolveLocalM3RepoPath([
        { title: "Other App", workspaceRoot: "/Users/alex/work/other" },
        { title: "M3 Code", workspaceRoot: "/Users/alex/dev/m3-code" },
      ]),
    ).toBe("/Users/alex/dev/m3-code");
    expect(resolveLocalM3RepoPath([{ title: "Other", workspaceRoot: "/tmp/foo" }])).toBeNull();
  });
});
