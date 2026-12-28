import { describe, expect, it } from "vite-plus/test";

import {
  buildSharedThreadBundle,
  buildShareHandoffPrompt,
  buildShareMarkdown,
  DEFAULT_SHARE_PREFERENCES,
  encodeShareHandoffCode,
  parseSharedThreadInput,
  redactLocalPathsInText,
  safeShareFilename,
  type SharePreferences,
} from "./threadShare.logic";

describe("threadShare.logic", () => {
  it("redacts macOS, Linux, and Windows home directory usernames cleanly", () => {
    expect(redactLocalPathsInText("Check /Users/alice/dev/app and /home/bob/src")).toBe(
      "Check ~/dev/app and ~/src",
    );
    expect(redactLocalPathsInText("Open C:\\Users\\carol\\Projects\\demo\\index.ts")).toBe(
      "Open ~\\Projects\\demo\\index.ts",
    );
  });

  it("builds a sanitized bundle respecting message limits, metadata, timestamps, and redaction", () => {
    const messages = Array.from({ length: 15 }, (_, idx) => ({
      role: idx % 2 === 0 ? "user" : "assistant",
      text: `Message ${idx + 1} at /Users/alice/code/repo`,
      createdAt: `2026-12-27T10:${String(idx).padStart(2, "0")}:00.000Z`,
    }));

    const prefs: SharePreferences = {
      ...DEFAULT_SHARE_PREFERENCES,
      redactLocalPaths: true,
      includeMetadata: true,
      includeTimestamps: true,
      messageLimit: "10",
    };

    const bundle = buildSharedThreadBundle(
      {
        title: "Refactor auth in /Users/alice/code/repo",
        projectTitle: "M3 Code",
        branch: "feat/share",
        messages,
      },
      prefs,
    );

    expect(bundle.totalMessageCount).toBe(15);
    expect(bundle.messages).toHaveLength(10);
    expect(bundle.title).toBe("Refactor auth in ~/code/repo");
    expect(bundle.messages[0]?.text).toBe("Message 6 at ~/code/repo");
    expect(bundle.messages[0]?.createdAt).toBe("2026-12-27T10:05:00.000Z");

    const markdown = buildShareMarkdown(bundle, prefs);
    expect(markdown).toContain("# Refactor auth in ~/code/repo");
    expect(markdown).toContain("Project: M3 Code");
    expect(markdown).toContain("Branch: `feat/share`");
    expect(markdown).toContain("Showing latest 10 of 15 messages");
    expect(markdown).toContain("2026-12-27 10:05 UTC");

    const handoffPrompt = buildShareHandoffPrompt(bundle, prefs);
    expect(handoffPrompt).toContain("<shared-thread-context>");
    expect(handoffPrompt).toContain("Message 15 at ~/code/repo");
  });

  it("round-trips UTF-8 handoff codes and raw JSON bundles seamlessly", () => {
    const bundle = buildSharedThreadBundle(
      {
        title: "Launch Plan 🚀",
        projectTitle: "M3 Code",
        branch: "m3",
        messages: [
          { role: "user", text: "Let's ship café mode ☕️", createdAt: "2026-12-27T12:00:00Z" },
          {
            role: "assistant",
            text: "Done — check ~/src/app.ts",
            createdAt: "2026-12-27T12:01:00Z",
          },
        ],
      },
      DEFAULT_SHARE_PREFERENCES,
    );

    const code = encodeShareHandoffCode(bundle);
    expect(code.startsWith("m3chat:v1:")).toBe(true);

    const decodedFromCode = parseSharedThreadInput(code);
    expect(decodedFromCode?.title).toBe("Launch Plan 🚀");
    expect(decodedFromCode?.messages[0]?.text).toBe("Let's ship café mode ☕️");

    const decodedFromJson = parseSharedThreadInput(JSON.stringify(bundle));
    expect(decodedFromJson?.messages).toHaveLength(2);

    expect(parseSharedThreadInput("not-a-valid-bundle")).toBeNull();
    expect(safeShareFilename("My Cool Chat!! (v2)", "m3chat.json")).toBe(
      "my-cool-chat-v2.m3chat.json",
    );
  });
});
