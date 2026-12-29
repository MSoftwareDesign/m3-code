// oxlint-disable effecttsgo/node-builtin-import -- Desktop file selection and bounded binary transfers.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Electron from "electron";
import * as Schema from "effect/Schema";
import { RoomEntry, type RoomRequest, type RoomResponse } from "@t3tools/contracts";
import { safeFolder } from "./roomFiles.ts";
import { DriveError, driveFetch } from "./driveAuth.ts";

const decode = Schema.decodeUnknownSync(RoomEntry);
const root = "/drive/v3/files";
const folderType = "application/vnd.google-apps.folder";
const maxFile = 25 * 1024 * 1024;
type Item = {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  version: string;
  explicitlyTrashed?: boolean;
  trashedTime?: string;
  ownedByMe?: boolean;
  size?: string;
  appProperties?: { m3Room?: string; m3Kind?: string; m3Side?: string };
};
const valid = (id: string) => /^[-_a-zA-Z0-9]+$/.test(id);
async function list(trash = false) {
  const result: Item[] = [];
  const q = new URLSearchParams({
    q: "trashed = " + String(trash) + " and appProperties has { key='m3App' and value='rooms1' }",
    fields:
      "nextPageToken,files(id,name,mimeType,parents,version,size,appProperties,ownedByMe,explicitlyTrashed,trashedTime)",
    pageSize: "1000",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
  });
  for (;;) {
    const data = (await (await driveFetch(root + "?" + q)).json()) as {
      files: Item[];
      nextPageToken?: string;
    };
    result.push(...data.files.filter((f) => valid(f.id)));
    if (!data.nextPageToken) return result;
    q.set("pageToken", data.nextPageToken);
  }
}
async function read(file: Item, limit: number) {
  if (!(Number(file.size) <= limit))
    throw DriveError.fromMessage("This file exceeds the transfer limit.");
  const res = await driveFetch(root + "/" + file.id + "?alt=media");
  const reader = res.body?.getReader();
  if (!reader) throw new Error();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return Buffer.concat(chunks);
    size += chunk.value.length;
    if (size > limit) {
      await reader.cancel();
      throw DriveError.fromMessage("File too large.");
    }
    chunks.push(chunk.value);
  }
}
function metadata(room: string, kind: string) {
  return { m3App: "rooms1", m3Room: room, m3Kind: kind };
}
async function upload(
  parent: string,
  room: string,
  name: string,
  kind: string,
  bytes: Buffer,
  contentType?: string,
) {
  const boundary = NodeCrypto.randomUUID();
  const info = { name, parents: [parent], appProperties: metadata(room, kind) };
  const safeType =
    contentType && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(contentType)
      ? contentType
      : kind === "entry"
        ? "application/json"
        : "application/octet-stream";
  const body = new Blob([
    "--" +
      boundary +
      "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
      JSON.stringify(info) +
      "\r\n--" +
      boundary +
      "\r\nContent-Type: " +
      safeType +
      "\r\n\r\n",
    new Uint8Array(bytes),
    "\r\n--" + boundary + "--\r\n",
  ]);
  const result = await driveFetch("/upload" + root + "?uploadType=multipart&fields=id,version", {
    method: "POST",
    headers: { "Content-Type": "multipart/related; boundary=" + boundary },
    body,
  });
  return (await result.json()) as { id: string; version: string };
}
export class DriveRooms {
  private cache = new Map<string, RoomEntry>();
  private fingerprint = "";
  private cursor: string = NodeCrypto.randomUUID();
  private items: Item[] = [];
  private next = 0;
  private roots = new Map<string, string>();
  private index(items: Item[]) {
    this.items = items;
    this.roots.clear();
    for (const item of items) {
      const room = item.appProperties?.m3Room;
      if (room && item.mimeType === folderType && item.appProperties?.m3Kind === "room")
        this.roots.set(room, this.roots.has(room) ? "" : item.id);
    }
  }
  private folder(room: string) {
    return this.roots.get(room);
  }
  private async history(parent: string, room: string) {
    const existing = this.items.find(
      (f) =>
        f.parents?.[0] === parent &&
        f.mimeType === folderType &&
        f.appProperties?.m3Kind === "history" &&
        f.appProperties.m3Room === room,
    );
    if (existing) return existing.id;
    const response = await driveFetch(root + "?fields=id", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "M3 Chat History",
        mimeType: folderType,
        parents: [parent],
        appProperties: metadata(room, "history"),
      }),
    });
    const { id } = (await response.json()) as { id: string };
    if (!valid(id)) throw new Error();
    return id;
  }
  private async destination(parent: string, entry: RoomEntry) {
    const history = await this.history(parent, entry.room);
    const side = this.items.find(
      (f) =>
        f.parents?.[0] === history &&
        f.mimeType === folderType &&
        f.appProperties?.m3Kind === "side" &&
        f.appProperties.m3Room === entry.room &&
        f.appProperties.m3Side === entry.chat,
    );
    if (side) return side.id;
    if (entry.kind !== "side" || entry.chat !== entry.id) return history;
    const result = await driveFetch(root + "?fields=id", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name:
          entry.text
            .replace(/[\\/:*?"<>|\x00-\x1f]/g, " ")
            .trim()
            .slice(0, 200) || "Shared side chat",
        parents: [history],
        mimeType: folderType,
        appProperties: { ...metadata(entry.room, "side"), m3Side: entry.chat },
      }),
    });
    return ((await result.json()) as { id: string }).id;
  }
  private historyFolders = new Map<string, string>();
  private updateHistory() {
    this.historyFolders.clear();
    for (const f of this.items) {
      const room = f.appProperties?.m3Room;
      if (
        room &&
        f.mimeType === folderType &&
        f.appProperties?.m3Kind === "history" &&
        f.parents?.[0] &&
        f.parents[0] === this.folder(room)
      )
        this.historyFolders.set(f.id, room);
    }
    const roots = new Map(this.historyFolders);
    for (const f of this.items) {
      const room = f.appProperties?.m3Room;
      if (
        room &&
        f.mimeType === folderType &&
        f.appProperties?.m3Kind === "side" &&
        f.parents?.[0] &&
        roots.get(f.parents[0]) === room
      )
        this.historyFolders.set(f.id, room);
    }
  }
  private belongs(file: Item) {
    const room = file.appProperties?.m3Room;
    return (
      !!room &&
      !!file.parents?.[0] &&
      (file.parents[0] === this.folder(room) ||
        (file.appProperties?.m3Kind === "entry" &&
          this.historyFolders.get(file.parents[0]) === room))
    );
  }
  async request(input: RoomRequest, account: string, email: string): Promise<RoomResponse> {
    const folder = "drive:" + account;
    if ("folder" in input && input.folder !== folder)
      throw DriveError.fromMessage("Drive account changed. Reopen sharing.");
    if (input.action !== "sync" || performance.now() >= this.next) {
      this.index(await list());
      this.updateHistory();
      this.next = performance.now() + 15000;
    }
    const base = { folder, driveEmail: email };
    const readPermissions = async (parent: string) => {
      const permissions: {
        id?: string;
        label: string;
        email?: string;
        role: string;
        type?: string;
      }[] = [];
      let anyoneWithLink = false;
      const q = new URLSearchParams({
        fields: "nextPageToken,permissions(id,type,displayName,emailAddress,domain,role,deleted)",
        pageSize: "100",
        supportsAllDrives: "true",
      });
      for (;;) {
        const result = (await (
          await driveFetch(root + "/" + parent + "/permissions?" + q)
        ).json()) as {
          nextPageToken?: string;
          permissions: {
            id?: string;
            type: string;
            displayName?: string;
            emailAddress?: string;
            domain?: string;
            role: string;
            deleted?: boolean;
          }[];
        };
        for (const person of result.permissions) {
          if (person.deleted) continue;
          if (person.type === "anyone") {
            anyoneWithLink = true;
            continue;
          }
          permissions.push({
            ...(person.id ? { id: person.id } : {}),
            label: person.displayName || person.emailAddress || person.domain || person.type,
            ...(person.emailAddress ? { email: person.emailAddress } : {}),
            role: person.role,
            type: person.type,
          });
        }
        if (!result.nextPageToken) break;
        q.set("pageToken", result.nextPageToken);
      }
      return { permissions, anyoneWithLink };
    };
    if (input.action === "access") {
      const parent = this.folder(input.room);
      if (!parent) throw DriveError.fromMessage("Project unavailable.");
      const { permissions, anyoneWithLink } = await readPermissions(parent);
      return {
        ...base,
        unchanged: true,
        entries: [],
        permissions,
        anyoneWithLink,
        driveFolderId: parent,
      };
    }
    if (input.action === "shareEmail") {
      const parent = this.folder(input.room);
      if (!parent) throw DriveError.fromMessage("Shared chat unavailable.");
      const cleanEmail = input.email.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw DriveError.fromMessage("Enter a valid email address.");
      }
      const q = new URLSearchParams({
        supportsAllDrives: "true",
        sendNotificationEmail: "true",
      });
      await driveFetch(root + "/" + parent + "/permissions?" + q, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "user",
          role: input.role ?? "writer",
          emailAddress: cleanEmail,
        }),
      });
      const { permissions, anyoneWithLink } = await readPermissions(parent);
      return {
        ...base,
        unchanged: true,
        entries: [],
        permissions,
        anyoneWithLink,
        driveFolderId: parent,
      };
    }
    if (input.action === "removeAccess") {
      const parent = this.folder(input.room);
      if (!parent) throw DriveError.fromMessage("Shared chat unavailable.");
      if (!valid(input.permissionId)) throw DriveError.fromMessage("Invalid permission.");
      await driveFetch(
        root + "/" + parent + "/permissions/" + input.permissionId + "?supportsAllDrives=true",
        { method: "DELETE" },
      );
      const { permissions, anyoneWithLink } = await readPermissions(parent);
      return {
        ...base,
        unchanged: true,
        entries: [],
        permissions,
        anyoneWithLink,
        driveFolderId: parent,
      };
    }
    if (input.action === "setLinkAccess") {
      const parent = this.folder(input.room);
      if (!parent) throw DriveError.fromMessage("Shared chat unavailable.");
      const q = new URLSearchParams({
        fields: "permissions(id,type,deleted)",
        pageSize: "100",
        supportsAllDrives: "true",
      });
      const existing = (await (
        await driveFetch(root + "/" + parent + "/permissions?" + q)
      ).json()) as { permissions: { id?: string; type: string; deleted?: boolean }[] };
      const anyonePerms = existing.permissions.filter((p) => !p.deleted && p.type === "anyone");
      if (input.anyone && anyonePerms.length === 0) {
        await driveFetch(root + "/" + parent + "/permissions?supportsAllDrives=true", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "anyone", role: "writer" }),
        });
      } else if (!input.anyone) {
        for (const perm of anyonePerms) {
          if (!perm.id || !valid(perm.id)) continue;
          await driveFetch(
            root + "/" + parent + "/permissions/" + perm.id + "?supportsAllDrives=true",
            { method: "DELETE" },
          );
        }
      }
      const { permissions, anyoneWithLink } = await readPermissions(parent);
      return {
        ...base,
        unchanged: true,
        entries: [],
        permissions,
        anyoneWithLink,
        driveFolderId: parent,
      };
    }
    if (input.action === "openLink") {
      const raw = input.link.trim();
      const uuidMatch = raw.match(
        /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}))?/i,
      );
      const driveFolderMatch = raw.match(/\/folders\/([-_a-zA-Z0-9]+)/);
      this.fingerprint = "";
      this.index(await list());
      this.updateHistory();
      let resolvedRoom = uuidMatch?.[1]?.toLowerCase();
      const resolvedChat = uuidMatch?.[2]?.toLowerCase();
      if (!resolvedRoom && driveFolderMatch?.[1]) {
        const matchedFolder = this.items.find(
          (f) => f.id === driveFolderMatch[1] && f.appProperties?.m3Room,
        );
        resolvedRoom = matchedFolder?.appProperties?.m3Room;
        if (!resolvedRoom && valid(driveFolderMatch[1])) {
          const metaRes = await driveFetch(
            root +
              "/" +
              driveFolderMatch[1] +
              "?fields=id,name,mimeType,appProperties&supportsAllDrives=true",
          );
          const meta = (await metaRes.json()) as Item;
          if (meta.appProperties?.m3Room) {
            resolvedRoom = meta.appProperties.m3Room;
            this.index(await list());
            this.updateHistory();
          }
        }
      }
      if (!resolvedRoom) {
        throw DriveError.fromMessage(
          "Could not find that shared chat in Google Drive. Ask the owner to share it with your email or turn on 'Anyone with the link'.",
        );
      }
      // Fall through to full sync response with openedRoom attached.
      (input as { _openedRoom?: { room: string; chat?: string } })._openedRoom = {
        room: resolvedRoom,
        ...(resolvedChat ? { chat: resolvedChat } : {}),
      };
    }
    if (input.action === "trash" || input.action === "restore") {
      const deleted = (await list(true)).flatMap((f) => {
        const room = f.appProperties?.m3Room,
          kind = f.appProperties?.m3Kind;
        if (
          !room ||
          !f.explicitlyTrashed ||
          !f.ownedByMe ||
          !kind ||
          !["room", "history", "side", "entry"].includes(kind) ||
          !/^([a-f0-9]{8}-)([a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(room)
        )
          return [];
        if (kind !== "room" && !this.belongs(f)) return [];
        const title = this.items.find((x) => x.id === this.folder(room))?.name ?? f.name;
        return [
          {
            room,
            file: f.id,
            label:
              title +
              " · " +
              (kind === "entry"
                ? f.name === room + ".json"
                  ? "Project index"
                  : "Message"
                : f.name) +
              " · " +
              (f.trashedTime ?? ""),
          },
        ];
      });
      if (input.action === "trash") return { ...base, entries: [], unchanged: true, deleted };
      if (!("file" in input)) throw DriveError.fromMessage("Missing file to restore.");
      if (!deleted.some((f) => f.file === input.file && f.room === input.room))
        throw DriveError.fromMessage("This record cannot be restored here. Check Drive Trash.");
      await driveFetch(root + "/" + input.file, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trashed: false }),
      });
      this.fingerprint = "";
      this.index(await list());
      this.updateHistory();
    }
    if (input.action === "organize") {
      const parent = this.folder(input.room);
      if (!parent || !this.items.find((f) => f.id === parent)?.ownedByMe)
        throw DriveError.fromMessage("Only the Drive folder owner can organize history.");
      const target = await this.history(parent, input.room);
      for (const f of this.items) {
        if (
          f.parents?.[0] !== parent ||
          f.appProperties?.m3Kind !== "entry" ||
          f.appProperties.m3Room !== input.room ||
          !f.ownedByMe
        )
          continue;
        await driveFetch(root + "/" + f.id + "?addParents=" + target + "&removeParents=" + parent, {
          method: "PATCH",
        });
      }
      this.fingerprint = "";
      this.index(await list());
      this.updateHistory();
    }
    if (input.action === "write") {
      const entry = input.entry;
      let parent = this.folder(entry.room);
      if (entry.kind === "invite" && entry.room === entry.id && !parent) {
        const created = await driveFetch(root + "?fields=id", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "M3 · " + entry.text.slice(0, 150),
            mimeType: folderType,
            appProperties: metadata(entry.room, "room"),
          }),
        });
        parent = ((await created.json()) as { id: string }).id;
      }
      if (!parent || !valid(parent)) throw DriveError.fromMessage("Shared project unavailable.");
      const name = entry.id + ".json";
      if (
        !this.items.some(
          (f) => this.belongs(f) && f.appProperties?.m3Room === entry.room && f.name === name,
        )
      ) {
        await upload(
          await this.destination(parent, entry),
          entry.room,
          name,
          "entry",
          Buffer.from(JSON.stringify(entry)),
        );
      }
      this.next = 0;
      this.index(await list());
      this.updateHistory();
    }
    let uploaded: { room: string; id: string; name: string } | undefined;
    if ("room" in input && input.action !== "restore") {
      const parent = this.folder(input.room);
      if (!parent) throw DriveError.fromMessage("This shared project is no longer available.");
      if (input.action === "files")
        await Electron.shell.openExternal(
          "https://drive.google.com/drive/folders/" +
            parent +
            "?authuser=" +
            encodeURIComponent(email),
        );
      if (input.action === "upload") {
        const pick = await Electron.dialog.showOpenDialog({
          title:
            "Share a copy with everyone in " +
            (this.items.find((f) => f.id === parent)?.name ?? "this project"),
          properties: ["openFile"],
          buttonLabel: "Upload shared copy",
        });
        const path = pick.filePaths[0];
        if (path) {
          const stat = await NodeFSP.lstat(path);
          if (!stat.isFile() || stat.size > maxFile)
            throw DriveError.fromMessage("Choose a regular file up to 25 MB.");
          const bytes = await NodeFSP.readFile(path);
          if (bytes.length > maxFile) throw DriveError.fromMessage("File too large.");
          await upload(parent, input.room, NodePath.basename(path), "attachment", bytes);
          this.index(await list());
          this.updateHistory();
        }
      }
      if (input.action === "uploadBytes") {
        if (input.bytes.byteLength > maxFile)
          throw DriveError.fromMessage("Choose a file up to 25 MB.");
        const safeName =
          NodePath.basename(input.name)
            .replace(/^[.]+|[\x00-\x1f:/\\]/g, "_")
            .slice(0, 180) || "file";
        const created = await upload(
          parent,
          input.room,
          safeName,
          "attachment",
          Buffer.from(input.bytes),
          input.mimeType,
        );
        if (!valid(created.id)) throw new Error();
        uploaded = { room: input.room, id: created.id, name: safeName };
        this.fingerprint = "";
        this.index(await list());
        this.updateHistory();
      }
      if (input.action === "download" || input.action === "stage") {
        const file = this.items.find(
          (f) =>
            f.id === input.file &&
            f.appProperties?.m3Room === input.room &&
            f.parents?.[0] === parent &&
            f.appProperties?.m3Kind === "attachment",
        );
        if (!file) throw DriveError.fromMessage("File unavailable.");
        if (input.action === "stage") {
          const dir = await safeFolder(
            await safeFolder(
              await safeFolder(Electron.app.getPath("home"), "M3 Shared Workspaces"),
              input.room,
            ),
            "Shared files",
          );
          const safeName = NodePath.basename(file.name).replace(/^[.]+|[\x00-\x1f:/\\]/g, "_");
          const path = NodePath.join(dir, file.id + "-" + safeName);
          const exists = await NodeFSP.lstat(path).then(
            (s) => s.isFile(),
            () => false,
          );
          if (!exists) {
            await NodeFSP.writeFile(path, await read(file, maxFile), { flag: "wx", mode: 0o600 });
          }
          return { ...base, entries: [], unchanged: true, path };
        }
        const choice = await Electron.dialog.showSaveDialog({
          title: "Save a copy from Drive",
          defaultPath: NodePath.basename(file.name).replace(/^[.]+|[\x00-\x1f:/\\]/g, "_"),
        });
        if (choice.filePath)
          await NodeFSP.writeFile(choice.filePath, await read(file, maxFile), {
            flag: "wx",
            mode: 0o600,
          });
      }
    }
    const fingerprint = this.items
      .map((f) => f.id + ":" + f.version)
      .sort()
      .join(",");
    if (this.fingerprint === fingerprint && input.action === "sync" && input.cursor === this.cursor)
      return { ...base, entries: [], unchanged: true, cursor: this.cursor };
    const cache = new Map<string, RoomEntry>();
    const attachments = [];
    for (const file of this.items) {
      if (!this.belongs(file)) continue;
      const room = file.appProperties!.m3Room!;
      if (file.appProperties?.m3Kind === "attachment") {
        attachments.push({ room, id: file.id, name: file.name });
        continue;
      }
      if (
        file.appProperties?.m3Kind !== "entry" ||
        !file.name.endsWith(".json") ||
        !(Number(file.size) <= 3500000)
      )
        continue;
      const key = file.id + ":" + file.version;
      let entry = this.cache.get(key);
      if (!entry) {
        const bytes = await read(file, 3500000);
        try {
          entry = decode(JSON.parse(bytes.toString()));
        } catch {
          continue;
        }
      }
      if (
        entry.room === room &&
        entry.id + ".json" === file.name &&
        (entry.kind === "invite" ? entry.id === room : entry.id !== room)
      )
        cache.set(key, entry);
    }
    this.cache = cache;
    this.fingerprint = fingerprint;
    this.cursor = NodeCrypto.randomUUID();
    const openedRoom = (input as { _openedRoom?: { room: string; chat?: string } })._openedRoom;
    return {
      ...base,
      entries: Array.from(cache.values()),
      attachments,
      cursor: this.cursor,
      ...(uploaded ? { uploaded } : {}),
      ...(openedRoom ? { openedRoom } : {}),
    };
  }
}
