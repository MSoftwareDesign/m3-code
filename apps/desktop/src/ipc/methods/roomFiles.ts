// oxlint-disable effecttsgo/node-builtin-import -- Native exclusive copy and no-follow file handles protect the shared sync directory.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as NodeFS from "node:fs";
import { RoomEntry } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const decode = Schema.decodeUnknownSync(RoomEntry);
export async function safeFolder(parent: string, name: string) {
  const dir = NodePath.join(parent, name);
  await NodeFSP.mkdir(dir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  if (!(await NodeFSP.lstat(dir)).isDirectory()) throw new Error("Expected a directory");
  return dir;
}
export class RoomFiles {
  cursor: string = NodeCrypto.randomUUID();
  private seen = new Map<string, RoomEntry>();
  readonly directory: string;
  constructor(directory: string) {
    this.directory = directory;
  }
  async write(input: RoomEntry) {
    const entry = decode(input);
    const dir = await safeFolder(this.directory, "M3 Conversations");
    const temporary = NodePath.join(dir, "." + NodeCrypto.randomUUID() + ".tmp");
    const target = NodePath.join(dir, entry.id + ".json");
    await NodeFSP.writeFile(temporary, JSON.stringify(entry), { flag: "wx", mode: 0o600 });
    try {
      await NodeFSP.copyFile(temporary, target, NodeFS.constants.COPYFILE_EXCL);
    } finally {
      await NodeFSP.unlink(temporary);
    }
  }
  async changes() {
    const dir = await safeFolder(this.directory, "M3 Conversations");
    const result: RoomEntry[] = [];
    const names = new Set(await NodeFSP.readdir(dir));
    for (const name of this.seen.keys())
      if (!names.has(name)) {
        this.seen.delete(name);
        this.cursor = NodeCrypto.randomUUID();
      }
    for (const name of names) {
      if (this.seen.has(name) || !/^([a-f0-9-]{36})\.json$/.test(name)) continue;
      try {
        const file = await NodeFSP.open(
          NodePath.join(dir, name),
          NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
        );
        try {
          const stat = await file.stat();
          if (!stat.isFile() || stat.size > 3000000) continue;
          const parsed = decode(JSON.parse(await file.readFile("utf8")));
          if (parsed.id + ".json" !== name) continue;
          if (
            parsed.kind === "invite" &&
            (!parsed.chats?.length ||
              parsed.text.length > 200 ||
              !parsed.text.trim() ||
              !parsed.chats.some((c) => c.id === parsed.chat) ||
              new Set(parsed.chats.map((c) => c.id)).size !== parsed.chats.length)
          )
            continue;
          this.seen.set(name, parsed);
          this.cursor = NodeCrypto.randomUUID();
          result.push(parsed);
        } finally {
          await file.close();
        }
      } catch {
        continue;
      }
    }
    return result;
  }
  snapshot() {
    return [...this.seen.values()];
  }
}
