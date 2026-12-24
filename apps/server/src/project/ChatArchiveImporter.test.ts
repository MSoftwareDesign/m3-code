import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_UNIFIED_SETTINGS,
  OrchestrationV2AppThread,
  ProjectId,
  ThreadGroup,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  importChatArchiveWithServices,
  loadChatArchiveFromPath,
  normalizeArchiveInputPath,
  parseChatGptConversations,
  parseClaudeConversations,
  parseGeminiTakeoutHtml,
  parseGeminiTakeoutJson,
} from "./ChatArchiveImporter.ts";

describe("ChatArchiveImporter", () => {
  it("parses ChatGPT conversations.json active branch in chronological order", () => {
    const parsed = parseChatGptConversations([
      {
        id: "conv-1",
        title: "Build a shelf",
        create_time: 1735689600,
        update_time: 1735689700,
        current_node: "n3",
        mapping: {
          root: { id: "root", parent: null, children: ["n1"], message: null },
          n1: {
            id: "n1",
            parent: "root",
            children: ["n2", "n2-alt"],
            message: {
              author: { role: "user" },
              create_time: 1735689610,
              content: { parts: ["How do I size shelf brackets?"] },
            },
          },
          "n2-alt": {
            id: "n2-alt",
            parent: "n1",
            children: [],
            message: {
              author: { role: "assistant" },
              create_time: 1735689620,
              content: { parts: ["Discarded regeneration branch"] },
            },
          },
          n2: {
            id: "n2",
            parent: "n1",
            children: ["n3"],
            message: {
              author: { role: "assistant" },
              create_time: 1735689630,
              content: { parts: ["Space brackets every 16 inches into studs."] },
            },
          },
          n3: {
            id: "n3",
            parent: "n2",
            children: [],
            message: {
              author: { role: "user" },
              create_time: 1735689660,
              content: { parts: ["Thanks!"] },
            },
          },
        },
      },
    ]);

    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]!.source, "chatgpt");
    assert.equal(parsed[0]!.title, "Build a shelf");
    assert.deepEqual(
      parsed[0]!.messages.map((m) => [m.role, m.text]),
      [
        ["user", "How do I size shelf brackets?"],
        ["assistant", "Space brackets every 16 inches into studs."],
        ["user", "Thanks!"],
      ],
    );
  });

  it("parses Claude conversations.json exports", () => {
    const parsed = parseClaudeConversations([
      {
        uuid: "claude-uuid-1",
        name: "Refactor SQLite query",
        created_at: "2026-02-01T10:00:00Z",
        updated_at: "2026-02-01T10:05:00Z",
        chat_messages: [
          {
            sender: "human",
            text: "Speed up this join.",
            created_at: "2026-02-01T10:00:00Z",
          },
          {
            sender: "assistant",
            content: [{ type: "text", text: "Add a composite index on (project_id, updated_at)." }],
            created_at: "2026-02-01T10:01:00Z",
          },
        ],
      },
    ]);

    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]!.source, "claude");
    assert.equal(parsed[0]!.externalId, "claude-uuid-1");
    assert.equal(parsed[0]!.messages.length, 2);
    assert.equal(
      parsed[0]!.messages[1]!.text,
      "Add a composite index on (project_id, updated_at).",
    );
  });

  it("parses Google Takeout Gemini MyActivity.json and MyActivity.html", () => {
    const fromJson = parseGeminiTakeoutJson([
      {
        header: "Gemini Apps",
        title: "Prompted Explain MLX quantization on Apple Silicon",
        time: "2026-03-10T15:00:00.000Z",
        safeHtmlItem: [{ html: "<p>MLX 4-bit quantization halves memory use.</p>" }],
      },
    ]);
    assert.equal(fromJson.length, 1);
    assert.equal(fromJson[0]!.source, "gemini");
    assert.equal(fromJson[0]!.messages[0]!.text, "Explain MLX quantization on Apple Silicon");
    assert.equal(fromJson[0]!.messages[1]!.text, "MLX 4-bit quantization halves memory use.");

    const fromHtml = parseGeminiTakeoutHtml(`
      <div class="outer-cell">
        <div class="content-cell">Prompted Write a haiku about rain<br>Mar 10, 2026, 3:05:00 PM UTC<br><p>Soft drops on glass roofs</p></div>
      </div>
    `);
    assert.equal(fromHtml.length, 1);
    assert.equal(fromHtml[0]!.source, "gemini");
    assert.equal(fromHtml[0]!.messages[0]!.text, "Write a haiku about rain");
    assert.equal(fromHtml[0]!.messages[1]!.text, "Soft drops on glass roofs");
  });

  it("auto-detects mixed ChatGPT + Claude exports in a directory", async () => {
    const tmpDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "m3-archive-test-"));
    try {
      const chatgptDir = NodePath.join(tmpDir, "chatgpt");
      const claudeDir = NodePath.join(tmpDir, "claude");
      await NodeFSP.mkdir(chatgptDir, { recursive: true });
      await NodeFSP.mkdir(claudeDir, { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(chatgptDir, "conversations.json"),
        JSON.stringify([
          {
            id: "g1",
            title: "ChatGPT note",
            create_time: 1735689600,
            current_node: "a",
            mapping: {
              a: {
                id: "a",
                parent: null,
                children: [],
                message: {
                  author: { role: "user" },
                  create_time: 1735689600,
                  content: { parts: ["Hello from ChatGPT"] },
                },
              },
            },
          },
        ]),
      );
      await NodeFSP.writeFile(
        NodePath.join(claudeDir, "conversations.json"),
        JSON.stringify([
          {
            uuid: "c1",
            name: "Claude note",
            created_at: "2026-01-02T00:00:00Z",
            chat_messages: [{ sender: "human", text: "Hello from Claude" }],
          },
        ]),
      );

      const bundle = await loadChatArchiveFromPath(tmpDir);
      assert.equal(bundle.detectedSource, "mixed");
      assert.equal(bundle.conversations.length, 2);
    } finally {
      await NodeFSP.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("emits schema-valid thread.created events (including ThreadGroup.id) when importing Gemini", async () => {
    const tmpDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "m3-archive-import-"));
    try {
      const jsonPath = NodePath.join(tmpDir, "MyActivity.json");
      await NodeFSP.writeFile(
        jsonPath,
        JSON.stringify([
          {
            header: "Gemini Apps",
            title: "Prompted can't they electronically file the returns?",
            time: "2026-03-10T15:00:00.000Z",
            safeHtmlItem: [{ html: "<p>Yes, e-filing is supported for most returns.</p>" }],
          },
        ]),
      );

      const writtenEvents: Array<{ readonly type: string; readonly payload: unknown }> = [];
      const fakeProject = {
        id: ProjectId.make("project:test-import"),
        title: "Imported Chats",
        workspaceRoot: tmpDir,
      };
      const importer = importChatArchiveWithServices({
        projects: {
          getById: () => Effect.succeed(Option.some(fakeProject)),
          getByWorkspaceRoot: () => Effect.succeed(Option.some(fakeProject)),
          bootstrap: () => Effect.succeed({ project: fakeProject }),
        } as never,
        orchestrator: {
          getThreadRecords: () => Effect.fail(new Error("not found")),
        } as never,
        eventSink: {
          write: ({ events }: { readonly events: ReadonlyArray<{ readonly type: string; readonly payload: unknown }> }) =>
            Effect.sync(() => {
              writtenEvents.push(...events);
            }),
        } as never,
        settingsService: {
          getSettings: Effect.succeed(DEFAULT_UNIFIED_SETTINGS),
        } as never,
      });

      const result = await Effect.runPromise(
        importer({ path: jsonPath, projectId: fakeProject.id }),
      );
      assert.equal(result.importedCount, 1);
      assert.equal(result.skippedCount, 0);

      const createdEvent = writtenEvents.find((event) => event.type === "thread.created");
      assert.isDefined(createdEvent);
      // Verify the payload strictly passes the real OrchestrationV2AppThread + ThreadGroup schemas
      // (catches invalid ThreadGroup.id characters like `archive:gemini`).
      const encoded = Schema.encodeSync(OrchestrationV2AppThread)(
        createdEvent!.payload as OrchestrationV2AppThread,
      );
      const decoded = Schema.decodeUnknownSync(OrchestrationV2AppThread)(encoded);
      assert.isDefined(decoded.group);
      Schema.decodeUnknownSync(ThreadGroup)(decoded.group);
      assert.equal(decoded.group!.id, "archive-gemini");
      assert.equal(decoded.group!.name, "Gemini");
    } finally {
      await NodeFSP.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("normalizes tilde and quoted archive paths", () => {
    const home = NodeOS.homedir();
    assert.equal(
      normalizeArchiveInputPath("  ~/Downloads/GiminiTakeout.zip  "),
      NodePath.join(home, "Downloads/GiminiTakeout.zip"),
    );
    assert.equal(
      normalizeArchiveInputPath('"/tmp/export.zip"'),
      "/tmp/export.zip",
    );
    assert.equal(
      normalizeArchiveInputPath("'~/Downloads/claude.zip'"),
      NodePath.join(home, "Downloads/claude.zip"),
    );
  });

  it("skips already-imported threads (including soft-deleted ones) without colliding on event IDs", async () => {
    const tmpDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "m3-archive-reimport-"));
    try {
      const jsonPath = NodePath.join(tmpDir, "MyActivity.json");
      await NodeFSP.writeFile(
        jsonPath,
        JSON.stringify([
          {
            header: "Gemini Apps",
            title: "Prompted Already imported chat",
            time: "2026-03-10T15:00:00.000Z",
            safeHtmlItem: [{ html: "<p>Reply</p>" }],
          },
        ]),
      );

      let writeCalls = 0;
      const fakeProject = {
        id: ProjectId.make("project:test-import"),
        title: "Imported Chats",
        workspaceRoot: tmpDir,
      };
      const importer = importChatArchiveWithServices({
        projects: {
          getById: () => Effect.succeed(Option.some(fakeProject)),
          getByWorkspaceRoot: () => Effect.succeed(Option.some(fakeProject)),
          bootstrap: () => Effect.succeed({ project: fakeProject }),
        } as never,
        orchestrator: {
          getThreadRecords: () => Effect.succeed({ thread: { deletedAt: "2026-03-11T00:00:00Z" } }),
        } as never,
        eventSink: {
          write: () =>
            Effect.sync(() => {
              writeCalls += 1;
            }),
        } as never,
        settingsService: {
          getSettings: Effect.succeed(DEFAULT_UNIFIED_SETTINGS),
        } as never,
      });

      const result = await Effect.runPromise(
        importer({ path: jsonPath, projectId: fakeProject.id }),
      );
      assert.equal(result.importedCount, 0);
      assert.equal(result.skippedCount, 1);
      assert.equal(writeCalls, 0);
    } finally {
      await NodeFSP.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
