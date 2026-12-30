import { it, expect, vi } from "vite-plus/test";
import { DriveRooms } from "./driveRooms.ts";

const request = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
const room = "11111111-1111-4111-8111-111111111111";
const chat = "22222222-2222-4222-8222-222222222222";
const folder = "drive:member";
const root = "/drive/v3/files";
const link = room + "/folders/project";
const item = (id: string, m3Kind: string, parents: string[] = []) => ({
  name: id,
  id,
  version: "1",
  mimeType: "application/vnd.google-apps.folder",
  parents,
  appProperties: { m3Kind, m3Room: room },
});
const access = { action: "openLink", folder, link } as const;
it("opens a link-only folder by ID and reads its history without granting new permissions", async () => {
  const drive = new DriveRooms(request);
  const entry = {
    id: room,
    chat,
    room,
    author: "User",
    kind: "invite",
    at: 1,
    model: "",
    text: "Project",
    chats: [{ id: chat, title: "Test", history: "First" }],
  };
  let rootVisible = false;
  const bytes = JSON.stringify(entry);
  request.mockImplementation(async (path, init) => {
    expect(init?.method ?? "GET").toBe("GET");
    const url = new URL(path, "https://example.invalid");
    if (url.pathname === root + "/project") return Response.json(item("project", "room"));
    if (url.pathname === root + "/post") return new Response(bytes);
    const q = url.searchParams.get("q") ?? "";
    if (q.includes("'project' in parents"))
      return Response.json({ files: [item("history", "history", ["project"])] });
    if (q.includes("'history' in parents"))
      return Response.json({
        files: [
          {
            ...item("post", "entry", ["history"]),
            mimeType: "application/json",
            name: room + ".json",
            size: String(bytes.length),
          },
        ],
      });
    return Response.json({ files: rootVisible ? [item("project", "room")] : [] });
  });
  const result = await drive.request(access, "member", "member@example.com");
  expect(result.entries).toEqual([entry]);
  rootVisible = true;
  const restored = new DriveRooms(request);
  const sync = {
    action: "sync" as const,
    restoreLinks: { accountFolder: folder, folders: [{ room, folderId: "project" }] },
  };
  expect((await restored.request(sync, "member", "member@example.com")).entries).toEqual([entry]);
  rootVisible = false;
  const other = new DriveRooms(request);
  expect((await other.request(sync, "other", "other@example.com")).entries).toEqual([]);
  await expect(
    drive.request({ action: "deleteRoom", room, folder }, "member", "member@example.com"),
  ).rejects.toThrow("owner");
});

it("rejects a restricted link and a folder with a different M3 room", async () => {
  for (const denied of [true, false]) {
    const drive = new DriveRooms(request);
    request.mockImplementation(async (path) => {
      if (path.startsWith(root + "/project")) {
        if (denied) throw new Error("403");
        return Response.json({
          ...item("project", "room"),
          appProperties: { m3Kind: "room", m3Room: chat },
        });
      }
      return Response.json({ files: [] });
    });
    await expect(drive.request(access, "member", "member@example.com")).rejects.toThrow(
      "Could not find",
    );
  }
});
