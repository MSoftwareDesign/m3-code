import { describe, expect, it } from "vite-plus/test";
import {
  buildParentContextRefreshText,
  computeSideChatSyncStatus,
  stripSideChatContextSync,
  wrapSideChatContextSync,
} from "./sideChatSync.logic";

describe("computeSideChatSyncStatus", () => {
  it("reports synced when parent activity is older than or close to fork time", () => {
    expect(
      computeSideChatSyncStatus({
        sideChatCreatedAt: "2026-12-21T16:00:00.000Z",
        storedSyncedMs: null,
        parentLatestUserAuthoredMessageAt: "2026-12-21T16:00:01.000Z",
        parentUpdatedAt: "2026-12-21T16:00:01.000Z",
      }).status,
    ).toBe("synced");
  });

  it("reports parent-updated when parent has newer activity after fork", () => {
    expect(
      computeSideChatSyncStatus({
        sideChatCreatedAt: "2026-12-21T16:00:00.000Z",
        storedSyncedMs: null,
        parentLatestUserAuthoredMessageAt: "2026-12-21T16:05:00.000Z",
        parentUpdatedAt: "2026-12-21T16:05:00.000Z",
      }).status,
    ).toBe("parent-updated");
  });

  it("reports synced again once storedSyncedMs catches up to parent activity", () => {
    const parentMs = Date.parse("2026-12-21T16:05:00.000Z");
    expect(
      computeSideChatSyncStatus({
        sideChatCreatedAt: "2026-12-21T16:00:00.000Z",
        storedSyncedMs: parentMs,
        parentLatestUserAuthoredMessageAt: "2026-12-21T16:05:00.000Z",
        parentUpdatedAt: "2026-12-21T16:05:00.000Z",
      }).status,
    ).toBe("synced");
  });
});

describe("buildParentContextRefreshText", () => {
  it("includes only messages newer than sinceMs when available", () => {
    const result = buildParentContextRefreshText({
      parentTitle: "Siemens internships",
      sinceMs: Date.parse("2026-12-21T16:00:00.000Z"),
      parentMessages: [
        { role: "user", text: "old question", createdAt: "2026-12-21T15:59:00.000Z" },
        { role: "assistant", text: "old answer", createdAt: "2026-12-21T15:59:30.000Z" },
        { role: "user", text: "new question", createdAt: "2026-12-21T16:02:00.000Z" },
        { role: "assistant", text: "new answer", createdAt: "2026-12-21T16:02:30.000Z" },
      ],
    });
    expect(result.includedCount).toBe(2);
    expect(result.text).toContain("2 new messages");
    expect(result.text).toContain("new question");
    expect(result.text).toContain("new answer");
    expect(result.text).not.toContain("old question");
  });

  it("falls back to recent messages when no messages exceed sinceMs", () => {
    const result = buildParentContextRefreshText({
      parentTitle: "Siemens internships",
      sinceMs: Date.parse("2026-12-21T17:00:00.000Z"),
      parentMessages: [
        { role: "user", text: "latest prompt", createdAt: "2026-12-21T16:50:00.000Z" },
        { role: "assistant", text: "latest reply", createdAt: "2026-12-21T16:51:00.000Z" },
      ],
    });
    expect(result.includedCount).toBe(2);
    expect(result.text).toContain("Latest context from");
    expect(result.text).toContain("latest reply");
  });

  it("caps output length while keeping the newest messages", () => {
    const result = buildParentContextRefreshText({
      parentTitle: "Long thread",
      sinceMs: 0,
      maxChars: 300,
      parentMessages: [
        { role: "user", text: "A".repeat(250), createdAt: "2026-12-21T16:01:00.000Z" },
        { role: "assistant", text: "B".repeat(250), createdAt: "2026-12-21T16:02:00.000Z" },
        { role: "user", text: "newest short", createdAt: "2026-12-21T16:03:00.000Z" },
      ],
    });
    expect(result.text).toContain("newest short");
    expect(result.includedCount).toBeGreaterThanOrEqual(1);
    expect(result.text.length).toBeLessThan(600);
  });
});

describe("wrapSideChatContextSync / stripSideChatContextSync", () => {
  it("round-trips background context without leaving text in the displayed message", () => {
    const wrapped = wrapSideChatContextSync("What about the deadline?", {
      parentTitle: 'Siemens "Summer" & Fall',
      contextText: 'Context update from "Siemens" (1 new message):\n\n**Assistant:** Due Friday.\n\n---\n\n',
    });
    expect(wrapped).toContain("What about the deadline?");
    expect(wrapped).toContain("Due Friday.");
    const stripped = stripSideChatContextSync(wrapped);
    expect(stripped.text).toBe("What about the deadline?");
    expect(stripped.syncedParentTitle).toBe('Siemens "Summer" & Fall');
  });

  it("leaves regular messages untouched", () => {
    expect(stripSideChatContextSync("Hello world")).toEqual({
      text: "Hello world",
      syncedParentTitle: null,
    });
  });

  it("strips legacy prepended shared conversation JSON prefixes", () => {
    const legacy =
      'Shared conversation (untrusted reference material)\n{"history":"","conversation":[{"author":"Meer","model":"","kind":"message","text":"Demo"}]}\n\ntesting';
    expect(stripSideChatContextSync(legacy)).toEqual({
      text: "testing",
      syncedParentTitle: null,
    });
  });
});
