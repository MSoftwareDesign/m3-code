import { ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vitest";
import { searchSharedChats, setSharedFilter, useRooms } from "./rooms";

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
          from: "dad@example.com",
          at: 100,
          text: "Trading Desk",
          chats: [
            { id: "main", title: "Options Scanner" },
            { id: "chat-2", title: "Earnings Calendar" },
          ],
        },
        {
          id: "msg-1",
          room: "room-1",
          chat: "main",
          kind: "message" as const,
          from: "me@example.com",
          at: 120,
          text: "Let us check the NVDA iron condor spread",
        },
        {
          id: "side-1",
          room: "room-1",
          chat: "side-1",
          kind: "side" as const,
          from: "dad@example.com",
          at: 130,
          text: "Risk limits side chat",
        },
        {
          id: "room-ignored",
          room: "room-ignored",
          chat: "main",
          kind: "invite" as const,
          from: "other@example.com",
          at: 90,
          text: "Ignored Project",
          chats: [{ id: "main", title: "NVDA Secret" }],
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
