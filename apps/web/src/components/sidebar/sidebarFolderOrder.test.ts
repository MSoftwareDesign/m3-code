import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  dedupeScratchProjectGroups,
  isChatGptArchiveProject,
  orderFolderThreads,
  orderFoldersWithPinnedScratch,
  reorderKeysByPlacement,
} from "./sidebarFolderOrder";

const envId = EnvironmentId.make("local");

function makeFolder(projectKey: string, displayName: string, isScratch = false) {
  return { projectKey, displayName, isScratch };
}

function makeThread(
  id: string,
  title: string,
  createdAt: string,
  updatedAt = createdAt,
  latestUserAuthoredMessageAt: string | null = null,
) {
  return {
    id: ThreadId.make(id),
    environmentId: envId,
    title,
    createdAt,
    updatedAt,
    latestUserAuthoredMessageAt,
  };
}

describe("reorderKeysByPlacement", () => {
  it("moves selected siblings together without pulling in other projects", () => {
    const keys = ["a", "b", "c", "d"];
    const selection = new Set(["d", "other", "b"]);
    expect(reorderKeysByPlacement(keys, "d", "a", "before", selection)).toEqual([
      "b",
      "d",
      "a",
      "c",
    ]);
    expect(reorderKeysByPlacement(keys, "b", "d", "after", selection)).toBeNull();
    expect(reorderKeysByPlacement(keys, "a", "c", "after", selection)).toEqual([
      "b",
      "c",
      "a",
      "d",
    ]);
  });
  it("moves a key before or after another key", () => {
    expect(reorderKeysByPlacement(["a", "b", "c"], "c", "a", "before")).toEqual(["c", "a", "b"]);
    expect(reorderKeysByPlacement(["a", "b", "c"], "a", "b", "after")).toEqual(["b", "a", "c"]);
    expect(reorderKeysByPlacement(["a", "b", "c"], "a", "b", "before")).toBeNull();
  });
});

describe("orderFoldersWithPinnedScratch", () => {
  const folders = [
    makeFolder("proj:zeta", "Zeta"),
    makeFolder("proj:archive", "ChatGPT Archive"),
    makeFolder("proj:scratch", "No project", true),
    makeFolder("proj:alpha", "Alpha"),
    makeFolder("proj:beta", "Beta"),
  ];

  it("always keeps No project first and ChatGPT Archive last across az, za, and manual sorting", () => {
    const az = orderFoldersWithPinnedScratch({
      groups: folders,
      mode: "az",
      preferredOrder: [],
      getLabel: (f) => f.displayName,
      getActivityMs: () => 0,
    });
    expect(az.map((f) => f.displayName)).toEqual([
      "No project",
      "Alpha",
      "Beta",
      "Zeta",
      "ChatGPT Archive",
    ]);

    const za = orderFoldersWithPinnedScratch({
      groups: folders,
      mode: "za",
      preferredOrder: [],
      getLabel: (f) => f.displayName,
      getActivityMs: () => 0,
    });
    expect(za.map((f) => f.displayName)).toEqual([
      "No project",
      "Zeta",
      "Beta",
      "Alpha",
      "ChatGPT Archive",
    ]);

    const manual = orderFoldersWithPinnedScratch({
      groups: folders,
      mode: "manual",
      preferredOrder: ["proj:beta", "proj:zeta", "proj:alpha"],
      getLabel: (f) => f.displayName,
      getActivityMs: () => 0,
    });
    expect(manual.map((f) => f.displayName)).toEqual([
      "No project",
      "Beta",
      "Zeta",
      "Alpha",
      "ChatGPT Archive",
    ]);
  });

  it("keeps ChatGPT Archive pinned even after renaming it, and honors top/sorted placement", () => {
    const renamedArchive = {
      projectKey: "proj:archive",
      displayName: "Old GPT Chats",
      workspaceRoot: "/Users/me/ChatGPT Archive",
      isScratch: false,
    };
    expect(isChatGptArchiveProject(renamedArchive)).toBe(true);
    const list = [
      makeFolder("proj:zeta", "Zeta"),
      renamedArchive,
      makeFolder("proj:scratch", "No project", true),
      makeFolder("proj:alpha", "Alpha"),
    ];
    expect(
      orderFoldersWithPinnedScratch({
        groups: list,
        mode: "az",
        preferredOrder: [],
        getLabel: (f) => f.displayName,
        getActivityMs: () => 0,
      }).map((f) => f.displayName),
    ).toEqual(["No project", "Alpha", "Zeta", "Old GPT Chats"]);

    expect(
      orderFoldersWithPinnedScratch({
        groups: list,
        mode: "az",
        preferredOrder: [],
        archivePlacement: "top",
        getLabel: (f) => f.displayName,
        getActivityMs: () => 0,
      }).map((f) => f.displayName),
    ).toEqual(["No project", "Old GPT Chats", "Alpha", "Zeta"]);

    expect(
      orderFoldersWithPinnedScratch({
        groups: list,
        mode: "az",
        preferredOrder: [],
        archivePlacement: "sorted",
        getLabel: (f) => f.displayName,
        getActivityMs: () => 0,
      }).map((f) => f.displayName),
    ).toEqual(["No project", "Alpha", "Old GPT Chats", "Zeta"]);
  });

  it("deduplicates empty duplicate No project scratch folders", () => {
    const deduped = dedupeScratchProjectGroups(
      [
        {
          projectKey: "scratch-new",
          displayName: "No project",
          isScratch: true,
          workspaceRoot: "/Users/me/.m3-code/scratch",
          memberProjects: [{ environmentId: "local" }],
        },
        {
          projectKey: "scratch-old",
          displayName: "No project",
          isScratch: true,
          workspaceRoot: "/Users/me/.t3/scratch",
          memberProjects: [{ environmentId: "local" }],
        },
        {
          projectKey: "proj-a",
          displayName: "Alpha",
          isScratch: false,
          memberProjects: [{ environmentId: "local" }],
        },
      ],
      (g) => (g.projectKey === "scratch-old" ? 12 : 0),
    );
    expect(deduped.map((g) => g.projectKey)).toEqual(["scratch-old", "proj-a"]);
  });
});

describe("orderFolderThreads", () => {
  const t1 = makeThread("t1", "Beta Chat", "2026-12-01T00:00:00Z", "2026-12-10T00:00:00Z");
  const t2 = makeThread(
    "t2",
    "Alpha Chat",
    "2026-12-02T00:00:00Z",
    "2026-12-02T00:00:00Z",
    "2026-12-18T12:00:00Z",
  );
  const t3 = makeThread("t3", "10 Homework", "2026-12-03T00:00:00Z");
  const t4 = makeThread("t4", "2 Homework", "2026-12-04T00:00:00Z");

  it("never reorders saved manual threads when later messages arrive", () => {
    const ordered = orderFolderThreads({
      threads: [t2, t1],
      mode: "manual",
      preferredKeys: ["local:t1", "local:t2"],
      getKey: (t) => `${t.environmentId}:${t.id}`,
    });
    expect(ordered.map((t) => t.id)).toEqual(["t1", "t2"]);
  });

  it("places brand-new unseen threads above saved ones without scrambling saved order", () => {
    const ordered = orderFolderThreads({
      threads: [t1, t2, t3],
      mode: "manual",
      preferredKeys: ["local:t1", "local:t2"],
      getKey: (t) => `${t.environmentId}:${t.id}`,
    });
    expect(ordered.map((t) => t.id)).toEqual(["t3", "t1", "t2"]);
  });

  it("sorts naturally A-Z and Z-A", () => {
    const az = orderFolderThreads({
      threads: [t1, t2, t3, t4],
      mode: "az",
      preferredKeys: [],
      getKey: (t) => `${t.environmentId}:${t.id}`,
    });
    expect(az.map((t) => t.title)).toEqual([
      "2 Homework",
      "10 Homework",
      "Alpha Chat",
      "Beta Chat",
    ]);

    const za = orderFolderThreads({
      threads: [t1, t2, t3, t4],
      mode: "za",
      preferredKeys: [],
      getKey: (t) => `${t.environmentId}:${t.id}`,
    });
    expect(za.map((t) => t.title)).toEqual([
      "Beta Chat",
      "Alpha Chat",
      "10 Homework",
      "2 Homework",
    ]);
  });
});
