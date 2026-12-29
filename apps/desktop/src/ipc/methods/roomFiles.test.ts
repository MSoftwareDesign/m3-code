// oxlint-disable effecttsgo/node-builtin-import -- Exercise real macOS file handles, symlinks and concurrent file creation.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import { it, expect } from "vite-plus/test";
import { RoomFiles, safeFolder, outputFolder, sharedOutputs } from "./roomFiles.ts";

it("syncs concurrent posts across clients, rejects replacements and ignores links", async () => {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "m3-room-"));
  try {
    const a = new RoomFiles(root),
      b = new RoomFiles(root);
    const room = NodeCrypto.randomUUID(),
      chat = NodeCrypto.randomUUID();
    const post = {
      id: NodeCrypto.randomUUID(),
      room,
      chat,
      at: 10,
      kind: "message" as const,
      author: "Dad",
      model: "",
      text: "hello",
    };
    const other = { ...post, id: NodeCrypto.randomUUID(), author: "Alex" };
    await Promise.all([a.write(post), b.write(other)]);
    await expect(a.write({ ...post, text: "changed" })).rejects.toThrow();
    await expect(a.write({ ...post, id: "../invalid" })).rejects.toThrow();
    const dir = NodePath.join(root, "M3 Conversations");
    const link = NodeCrypto.randomUUID();
    await NodeFSP.writeFile(NodePath.join(root, "outside"), JSON.stringify({ ...post, id: link }));
    await NodeFSP.symlink("../outside", NodePath.join(dir, link + ".json"));
    await NodeFSP.symlink(dir, NodePath.join(root, "M3 Files"));
    await expect(safeFolder(root, "M3 Files")).rejects.toThrow();
    for (const client of [a, b, new RoomFiles(root)]) {
      expect(await client.changes()).toHaveLength(2);
      expect(client.snapshot()).toEqual(expect.arrayContaining([post, other]));
      const cursor = client.cursor;
      expect(await client.changes()).toEqual([]);
      expect(client.cursor).toBe(cursor);
    }
    await NodeFSP.unlink(NodePath.join(dir, post.id + ".json"));
    await b.changes();
    expect(b.snapshot()).toEqual([other]);
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});

it("shares only regular deliverables isolated to one room and turn", async () => {
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "m3-out-"));
  try {
    const dir = await outputFolder(home, "room", "turn");
    const other = await outputFolder(home, "room", "other");
    const outside = NodePath.join(other, "other.csv");
    await NodeFSP.writeFile(outside, "private");
    await NodeFSP.symlink(outside, NodePath.join(dir, "linked.csv"));
    await NodeFSP.link(outside, NodePath.join(dir, "hard.csv"));
    for (const name of ["report.csv", ".env", "secret.txt", "identity.pem", "credentials.json"])
      await NodeFSP.writeFile(NodePath.join(dir, name), "data");
    const files = [];
    for await (const file of sharedOutputs(dir)) files.push([file.name, file.bytes.toString()]);
    expect(files).toEqual([["report.csv", "data"]]);
  } finally {
    await NodeFSP.rm(home, { recursive: true, force: true });
  }
});
