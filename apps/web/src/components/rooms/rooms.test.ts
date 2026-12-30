import { ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  deriveSharedChatAutoTitle,
  findSharedRouteForThread,
  formatSharedModelLabel,
  sharedProjectRoom,
  materializeRooms,
  parseRoomHistory,
  snapshotOf,
  searchSharedChats,
  setSharedFilter,
  useRooms,
} from "./rooms";

describe("shared rooms filter and search", () => {
  it("switches between all, personal, and shared sidebar filters and keeps sharedOnly synced", () => {
    setSharedFilter("all");
    expect(useRooms.getState().sharedFilter).toBe("all");
    expect(useRooms.getState().sharedOnly).toBe(false);

    setSharedFilter("personal");
    expect(useRooms.getState().sharedFilter).toBe("personal");
    expect(useRooms.getState().sharedOnly).toBe(false);

    setSharedFilter("shared");
    expect(useRooms.getState().sharedFilter).toBe("shared");
    expect(useRooms.getState().sharedOnly).toBe(true);

    setSharedFilter("all");
    expect(useRooms.getState().sharedOnly).toBe(false);
  });

  it("searches shared chats by title, project name, message text, and side chats while skipping ignored rooms", () => {
    const state = {
      ignored: ["room-ignored"],
      memberships: {
        "room-1": { project: ProjectId.make("proj-1"), sources: {}, threads: {} },
        "room-ignored": { project: ProjectId.make("proj-2"), sources: {}, threads: {} },
      },
      entries: [
        {
          id: "room-1",
          room: "room-1",
          chat: "main",
          kind: "invite" as const,
          author: "Dad",
          model: "",
          at: 100,
          text: "Trading Desk",
          chats: [
            { id: "main", title: "Options Scanner", history: "" },
            { id: "chat-2", title: "Earnings Calendar", history: "" },
          ],
        },
        {
          id: "msg-1",
          room: "room-1",
          chat: "main",
          kind: "message" as const,
          author: "Meer",
          model: "",
          at: 120,
          text: "Let us check the NVDA iron condor spread",
        },
        {
          id: "side-1",
          room: "room-1",
          chat: "side-1",
          kind: "side" as const,
          author: "Dad",
          model: "",
          at: 130,
          text: "Risk limits side chat",
        },
        {
          id: "room-ignored",
          room: "room-ignored",
          chat: "main",
          kind: "invite" as const,
          author: "Other",
          model: "",
          at: 90,
          text: "Ignored Project",
          chats: [{ id: "main", title: "NVDA Secret", history: "" }],
        },
      ],
    };

    expect(searchSharedChats(state, "")).toEqual([]);
    expect(searchSharedChats(state, "options").map((h) => h.chat)).toEqual(["main"]);
    expect(searchSharedChats(state, "trading desk").map((h) => h.chat)).toEqual([
      "side-1",
      "main",
      "chat-2",
    ]);
    expect(searchSharedChats(state, "nvda").map((h) => [h.room, h.chat])).toEqual([
      ["room-1", "main"],
    ]);
    expect(searchSharedChats(state, "risk limits").map((h) => [h.chat, h.isSide])).toEqual([
      ["side-1", true],
    ]);
  });
});

it("round trips long, multiline histories and preserves message boundaries in copies", () => {
  const room = {
    id: "r",
    room: "r",
    chat: "a",
    kind: "invite" as const,
    author: "A",
    model: "",
    at: 123,
    text: "Test",
  };
  const rows = [
    {
      ...room,
      kind: "question" as const,
      text: "first" + "x".repeat(30000) + "\nassistant: quoted  ",
    },
    { ...room, kind: "reply" as const, text: "last", at: 456 },
  ];
  const history = JSON.stringify(snapshotOf("Copy", rows));
  expect(parseRoomHistory(history, room).map((e) => [e.kind, e.text, e.at])).toEqual([
    ["message", rows[0]!.text, 123],
    ["reply", "last", 456],
  ]);
  expect(parseRoomHistory("user: first\nassistant: last", room).map((e) => e.kind)).toEqual([
    "message",
    "reply",
  ]);
  const copy = {
    ...room,
    kind: "chat" as const,
    id: "b",
    chat: "b",
    chats: [{ id: "b", title: "Copy", history }],
  };
  const entries = [copy, { ...room, chats: [{ id: "a", title: "A", history: "" }] }, copy];
  expect(materializeRooms(entries)[0]?.chats?.map((c) => c.id)).toEqual(["a", "b"]);
  expect(
    materializeRooms([...entries, { ...room, kind: "delete" }])[0]?.chats?.map((c) => c.id),
  ).toEqual(["b"]);
});

it("stops redirecting deleted and revoked shares while keeping an empty shared project active", () => {
  const source = ThreadId.make("source");
  const project = ProjectId.make("project");
  const invite = {
    id: "r",
    room: "r",
    chat: "a",
    kind: "invite" as const,
    scope: "project" as const,
    text: "Test",
    author: "A",
    model: "",
    at: 1,
    chats: [{ id: "a", title: "A", history: "" }],
  };
  const state = {
    ...useRooms.getState(),
    entries: materializeRooms([invite]),
    memberships: { r: { project, projectScope: true, threads: {}, sources: { a: source } } },
  };
  expect(findSharedRouteForThread(source, state)).toEqual({ room: "r", chat: "a" });
  state.entries = materializeRooms([invite, { ...invite, kind: "delete", id: "d" }]);
  expect(findSharedRouteForThread(source, state)).toBeNull();
  expect(sharedProjectRoom(project, state)?.id).toBe("r");
  state.entries = [];
  expect(sharedProjectRoom(project, state)).toBeUndefined();
  expect(findSharedRouteForThread(source, state)).toBeNull();
});

describe("shared chat formatting, rename, edits, streaming, and concurrent sends", () => {
  it("formats local and cloud model slugs into clean display labels", () => {
    expect(formatSharedModelLabel("lmstudio/qwen4-35b-a3b-mlx")).toBe("Qwen4 35B A3B");
    expect(formatSharedModelLabel("lmstudio/google/gemma-4-12b-qat")).toBe("Gemma 4 12B");
    expect(formatSharedModelLabel("gpt-5.4")).toBe("GPT 5.4");
    expect(formatSharedModelLabel("")).toBe("");
  });

  it("auto-derives clean short titles from first user prompts", () => {
    expect(deriveSharedChatAutoTitle("Testing sharing.")).toBe("Testing sharing.");
    expect(
      deriveSharedChatAutoTitle(
        "Compare the options pricing spread across NVDA and AMD earnings next week",
      ),
    ).toBe("Compare the options pricing spread across NVDA…");
  });

  it("applies latest rename across collaborators, hides deleted messages, and orders concurrent sends deterministically", () => {
    const invite = {
      id: "r",
      room: "r",
      chat: "c1",
      kind: "invite" as const,
      author: "Meer",
      email: "meer@example.com",
      model: "",
      at: 10,
      text: "Test share",
      chats: [{ id: "c1", title: "New chat", history: "" }],
    };
    const msgA = {
      id: "m-b",
      room: "r",
      chat: "c1",
      kind: "question" as const,
      author: "Meer",
      email: "meer@example.com",
      model: "lmstudio/qwen4-35b-a3b-mlx",
      at: 100,
      text: "Simultaneous from Meer",
    };
    const msgB = {
      id: "m-a",
      room: "r",
      chat: "c1",
      kind: "question" as const,
      author: "Johnsonchewie",
      email: "second@example.com",
      model: "lmstudio/qwen4-35b-a3b-mlx",
      at: 100,
      text: "Simultaneous from Second Account",
    };
    const deletedMsg = {
      id: "m-del",
      room: "r",
      chat: "c1",
      kind: "question" as const,
      author: "Meer",
      model: "",
      at: 105,
      text: "Oops",
      deleted: true,
    };
    const rename1 = {
      id: "ren-1",
      room: "r",
      chat: "c1",
      kind: "rename" as const,
      author: "Meer",
      model: "",
      at: 110,
      text: "First Rename",
    };
    const rename2 = {
      id: "ren-2",
      room: "r",
      chat: "c1",
      kind: "rename" as const,
      author: "Johnsonchewie",
      model: "",
      at: 120,
      text: "Live Sync Test",
    };
    const liveReply = {
      id: "rep-1",
      room: "r",
      chat: "c1",
      kind: "reply" as const,
      author: "Johnsonchewie",
      email: "second@example.com",
      model: "lmstudio/qwen4-35b-a3b-mlx",
      at: 130,
      streaming: true,
      text: "Streaming half answer...",
    };

    const result = materializeRooms([invite, msgA, msgB, deletedMsg, rename1, rename2, liveReply]);
    const matInvite = result.find((e) => e.kind === "invite");
    expect(matInvite?.chats?.[0]?.title).toBe("Live Sync Test");
    const messages = result.filter((e) => e.kind === "question" || e.kind === "reply");
    // Deleted message filtered out; simultaneous messages ordered deterministically by id; rename omitted
    expect(messages.map((m) => m.id)).toEqual(["m-a", "m-b", "rep-1"]);
    expect(messages[2]?.streaming).toBe(true);
  });
});
