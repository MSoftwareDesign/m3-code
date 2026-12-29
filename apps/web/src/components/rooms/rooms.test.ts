import { ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  findSharedRouteForThread,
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
