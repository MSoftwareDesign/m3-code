// oxlint-disable effecttsgo/node-builtin-import -- Desktop file selection and bounded binary transfers.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Electron from "electron";
import * as Schema from "effect/Schema";
import { RoomEntry, type RoomRequest, type RoomResponse } from "@t3tools/contracts";
import { safeFolder, outputFolder, sharedOutputs } from "./roomFiles.ts";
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
  appProperties?: { m3Room?: string; m3Kind?: string; m3Side?: string; m3Output?: string };
};
const valid = (id: string) => /^[-_a-zA-Z0-9]+$/.test(id);
function attachmentCategoryFolder(name: string, mimeType?: string): string {
  const mime = (mimeType ?? "").toLowerCase();
  const ext = NodePath.extname(name).toLowerCase();
  if (
    mime.startsWith("image/") ||
    [".png", ".jpg", ".jpeg", ".webp", ".gif", ".heic", ".heif", ".svg", ".bmp", ".avif"].includes(
      ext,
    )
  ) {
    return "Images";
  }
  if (
    mime.startsWith("video/") ||
    [".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v"].includes(ext)
  ) {
    return "Videos";
  }
  if (
    mime.startsWith("audio/") ||
    [".mp3", ".wav", ".m4a", ".ogg", ".flac", ".aac", ".opus"].includes(ext)
  ) {
    return "Audio";
  }
  if (
    mime.startsWith("model/") ||
    [
      ".stl",
      ".obj",
      ".fbx",
      ".glb",
      ".gltf",
      ".blend",
      ".3mf",
      ".step",
      ".stp",
      ".iges",
      ".igs",
      ".usdz",
      ".usda",
      ".usdc",
      ".dae",
      ".ply",
      ".scad",
      ".f3d",
      ".dwg",
      ".dxf",
    ].includes(ext)
  ) {
    return "3D Models";
  }
  if (
    mime === "text/html" ||
    mime === "text/css" ||
    mime === "application/javascript" ||
    mime === "text/javascript" ||
    mime === "application/json" ||
    [
      ".html",
      ".htm",
      ".css",
      ".scss",
      ".js",
      ".mjs",
      ".cjs",
      ".ts",
      ".tsx",
      ".jsx",
      ".json",
      ".vue",
      ".svelte",
      ".astro",
    ].includes(ext)
  ) {
    return "Web & Code";
  }
  if (
    mime === "application/pdf" ||
    mime.startsWith("text/") ||
    [
      ".pdf",
      ".doc",
      ".docx",
      ".xls",
      ".xlsx",
      ".ppt",
      ".pptx",
      ".csv",
      ".md",
      ".txt",
      ".rtf",
    ].includes(ext)
  ) {
    return "Documents";
  }
  return "Files";
}
async function list(fetchDrive: typeof driveFetch, trash = false, parent?: string) {
  const result: Item[] = [];
  const q = new URLSearchParams({
    q:
      "trashed = " +
      String(trash) +
      " and appProperties has { key='m3App' and value='rooms1' }" +
      (parent ? " and '" + parent + "' in parents" : ""),
    fields:
      "nextPageToken,files(id,name,mimeType,parents,version,size,appProperties,ownedByMe,explicitlyTrashed,trashedTime)",
    pageSize: "1000",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
  });
  for (;;) {
    const data = (await (await fetchDrive(root + "?" + q)).json()) as {
      files: Item[];
      nextPageToken?: string;
    };
    result.push(...data.files.filter((f) => valid(f.id)));
    if (!data.nextPageToken) return result;
    q.set("pageToken", data.nextPageToken);
  }
}
async function read(fetchDrive: typeof driveFetch, file: Item, limit: number) {
  if (!(Number(file.size) <= limit))
    throw DriveError.fromMessage("This file exceeds the transfer limit.");
  const res = await fetchDrive(root + "/" + file.id + "?alt=media");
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
  fetchDrive: typeof driveFetch,
  parent: string,
  room: string,
  name: string,
  kind: string,
  bytes: Buffer,
  contentType?: string,
  output?: string,
) {
  const boundary = NodeCrypto.randomUUID();
  const info = {
    name,
    parents: [parent],
    appProperties: { ...metadata(room, kind), ...(output ? { m3Output: output } : {}) },
  };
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
  const result = await fetchDrive("/upload" + root + "?uploadType=multipart&fields=id,version", {
    method: "POST",
    headers: { "Content-Type": "multipart/related; boundary=" + boundary },
    body,
  });
  return (await result.json()) as { id: string; version: string };
}
export class DriveRooms {
  private readonly fetchDrive: typeof driveFetch;
  constructor(fetchDrive: typeof driveFetch = driveFetch) {
    this.fetchDrive = fetchDrive;
  }
  private cache = new Map<string, RoomEntry>();
  private fingerprint = "";
  private cursor: string = NodeCrypto.randomUUID();
  private items: Item[] = [];
  private next = 0;
  private roots = new Map<string, string>();
  private readonly linked = new Map<string, string>();
  private async refresh() {
    const items = await list(this.fetchDrive);
    const visible = new Map(items.map((f) => [f.id, f]));
    for (const [room, id] of this.linked) {
      // Drive can list a linked folder globally while omitting its collaborators’ files.
      try {
        const folder =
          visible.get(id) ??
          ((await (
            await this.fetchDrive(
              root +
                "/" +
                id +
                "?fields=id,name,mimeType,appProperties,version,trashed,ownedByMe&supportsAllDrives=true",
            )
          ).json()) as Item & { trashed?: boolean });
        if (
          ("trashed" in folder && folder.trashed) ||
          folder.id !== id ||
          folder.mimeType !== folderType ||
          folder.appProperties?.m3Kind !== "room" ||
          folder.appProperties.m3Room !== room
        )
          continue;
        visible.set(folder.id, folder);
        let parents = [folder.id];
        for (let depth = 0; depth < 3 && parents.length; depth++) {
          const next: string[] = [];
          for (const parent of parents) {
            for (const file of await list(this.fetchDrive, false, parent)) {
              if (file.appProperties?.m3Room !== room || file.parents?.[0] !== parent) continue;
              visible.set(file.id, file);
              if (
                file.mimeType === folderType &&
                (depth === 0
                  ? file.appProperties.m3Kind === "history" || file.appProperties.m3Kind === "media"
                  : file.appProperties.m3Kind === "side" ||
                    file.appProperties.m3Kind === "messages")
              )
                next.push(file.id);
            }
          }
          parents = next;
        }
      } catch {
        for (const item of visible.values())
          if (item.appProperties?.m3Room === room) visible.delete(item.id);
      }
    }
    this.index([...visible.values()]);
    this.updateHistory();
  }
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
    const response = await this.fetchDrive(root + "?fields=id", {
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
  private async messagesFolder(historyId: string, room: string): Promise<string> {
    const existing = this.items.find(
      (f) =>
        f.parents?.[0] === historyId &&
        f.mimeType === folderType &&
        f.appProperties?.m3Kind === "messages" &&
        f.appProperties.m3Room === room,
    );
    if (existing) return existing.id;
    const response = await this.fetchDrive(root + "?fields=id", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Messages",
        mimeType: folderType,
        parents: [historyId],
        appProperties: metadata(room, "messages"),
      }),
    });
    const { id } = (await response.json()) as { id: string };
    if (!valid(id)) throw new Error();
    this.historyFolders.set(id, room);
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
    if (entry.kind !== "side" || entry.chat !== entry.id) {
      return await this.messagesFolder(history, entry.room);
    }
    const result = await this.fetchDrive(root + "?fields=id", {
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
  private mediaFolders = new Map<string, string>();
  private updateHistory() {
    this.historyFolders.clear();
    this.mediaFolders.clear();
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
      if (
        room &&
        f.mimeType === folderType &&
        f.appProperties?.m3Kind === "media" &&
        f.parents?.[0] &&
        f.parents[0] === this.folder(room)
      )
        this.mediaFolders.set(f.id, room);
    }
    const roots = new Map(this.historyFolders);
    for (const f of this.items) {
      const room = f.appProperties?.m3Room;
      if (
        room &&
        f.mimeType === folderType &&
        (f.appProperties?.m3Kind === "side" || f.appProperties?.m3Kind === "messages") &&
        f.parents?.[0] &&
        roots.get(f.parents[0]) === room
      )
        this.historyFolders.set(f.id, room);
    }
  }
  private async attachmentFolder(
    parent: string,
    room: string,
    name: string,
    mimeType?: string,
  ): Promise<string> {
    const category = attachmentCategoryFolder(name, mimeType);
    const existing = this.items.find(
      (f) =>
        f.parents?.[0] === parent &&
        f.mimeType === folderType &&
        f.appProperties?.m3Kind === "media" &&
        f.appProperties.m3Room === room &&
        f.name === category,
    );
    if (existing) return existing.id;
    const response = await this.fetchDrive(root + "?fields=id", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: category,
        mimeType: folderType,
        parents: [parent],
        appProperties: metadata(room, "media"),
      }),
    });
    const { id } = (await response.json()) as { id: string };
    if (!valid(id)) throw new Error();
    this.mediaFolders.set(id, room);
    return id;
  }
  private belongs(file: Item) {
    const room = file.appProperties?.m3Room;
    return (
      !!room &&
      !!file.parents?.[0] &&
      (file.parents[0] === this.folder(room) ||
        (file.appProperties?.m3Kind === "attachment" &&
          this.mediaFolders.get(file.parents[0]) === room) ||
        (file.appProperties?.m3Kind === "entry" &&
          this.historyFolders.get(file.parents[0]) === room))
    );
  }
  private async resolveDefaultParentFolder(spec?: string): Promise<string | undefined> {
    const trimmed = spec?.trim();
    if (!trimmed) return undefined;
    const urlId = trimmed.match(/\/folders\/([-_a-zA-Z0-9]{1,200})/)?.[1];
    if (urlId && valid(urlId)) return urlId;
    const segments = trimmed
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);
    if (segments.length === 0) return undefined;
    let parentId = "root";
    for (const seg of segments) {
      const escaped = seg.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
      const q = new URLSearchParams({
        q: `trashed = false and mimeType = '${folderType}' and '${parentId}' in parents and name = '${escaped}'`,
        fields: "files(id)",
        pageSize: "1",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      const found = (await (await this.fetchDrive(root + "?" + q)).json()) as {
        files: { id: string }[];
      };
      if (found.files[0]?.id && valid(found.files[0].id)) {
        parentId = found.files[0].id;
        continue;
      }
      const created = await this.fetchDrive(root + "?fields=id&supportsAllDrives=true", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: seg.slice(0, 180),
          mimeType: folderType,
          parents: [parentId],
        }),
      });
      const { id } = (await created.json()) as { id: string };
      if (!valid(id)) return undefined;
      parentId = id;
    }
    return parentId === "root" ? undefined : parentId;
  }
  async request(
    input: RoomRequest,
    account: string,
    email: string,
    defaultParentFolder?: string,
  ): Promise<RoomResponse> {
    const folder = "drive:" + account;
    if ("folder" in input && input.folder !== folder)
      throw DriveError.fromMessage("Drive account changed. Reopen sharing.");
    if (input.action === "sync" && input.restoreLinks?.accountFolder === folder) {
      for (const { room, folderId } of input.restoreLinks.folders) this.linked.set(room, folderId);
      this.next = 0;
    }
    if (input.action === "prepareOutputs") {
      if (!this.folder(input.room)) throw DriveError.fromMessage("Shared project unavailable.");
      const path = await outputFolder(Electron.app.getPath("home"), input.room, input.turn);
      return { folder, driveEmail: email, path, unchanged: true, entries: [] };
    }
    if ((input.action !== "sync" && input.action !== "stage") || performance.now() >= this.next) {
      await this.refresh();
      this.next = performance.now() + 600;
    }
    const base = { folder, driveEmail: email };
    const readPermissions = async (parent: string) => {
      const permissions: {
        id?: string;
        label: string;
        email?: string;
        role: string;
        type?: string;
        pendingOwner?: boolean;
        photoLink?: string;
      }[] = [];
      let anyoneWithLink = false;
      let linkRole: "writer" | "reader" | undefined;
      const q = new URLSearchParams({
        fields:
          "nextPageToken,permissions(id,type,displayName,emailAddress,domain,role,deleted,pendingOwner,photoLink)",
        pageSize: "100",
        supportsAllDrives: "true",
      });
      for (;;) {
        const result = (await (
          await this.fetchDrive(root + "/" + parent + "/permissions?" + q)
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
            pendingOwner?: boolean;
            photoLink?: string;
          }[];
        };
        for (const person of result.permissions) {
          if (person.deleted) continue;
          if (person.type === "anyone") {
            anyoneWithLink = true;
            linkRole = person.role === "reader" ? "reader" : "writer";
            continue;
          }
          permissions.push({
            ...(person.id ? { id: person.id } : {}),
            label: person.displayName || person.emailAddress || person.domain || person.type,
            ...(person.emailAddress ? { email: person.emailAddress } : {}),
            role: person.role,
            type: person.type,
            ...(person.pendingOwner ? { pendingOwner: true } : {}),
            ...(person.photoLink ? { photoLink: person.photoLink } : {}),
          });
        }
        if (!result.nextPageToken) break;
        q.set("pageToken", result.nextPageToken);
      }
      return { permissions, anyoneWithLink, ...(linkRole ? { linkRole } : {}) };
    };
    if (input.action === "access") {
      const parent = this.folder(input.room);
      if (!parent) throw DriveError.fromMessage("Project unavailable.");
      const { permissions, anyoneWithLink, linkRole } = await readPermissions(parent);
      return {
        ...base,
        unchanged: true,
        entries: [],
        permissions,
        anyoneWithLink,
        ...(linkRole ? { linkRole } : {}),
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
      await this.fetchDrive(root + "/" + parent + "/permissions?" + q, {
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
      const leaving = (await readPermissions(parent)).permissions.some(
        (p) => p.id === input.permissionId && p.email?.toLowerCase() === email.toLowerCase(),
      );
      await this.fetchDrive(
        root + "/" + parent + "/permissions/" + input.permissionId + "?supportsAllDrives=true",
        { method: "DELETE" },
      );
      if (leaving) {
        this.linked.delete(input.room);
        this.next = 0;
        return { ...base, unchanged: true, entries: [] };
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
    if (input.action === "transferOwnership") {
      const parent = this.folder(input.room);
      if (!parent) throw DriveError.fromMessage("Shared chat unavailable.");
      if (!valid(input.permissionId)) throw DriveError.fromMessage("Invalid permission.");
      await this.fetchDrive(
        root + "/" + parent + "/permissions/" + input.permissionId + "?supportsAllDrives=true",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: "writer", pendingOwner: true }),
        },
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
    if (input.action === "acceptOwnership") {
      const parent = this.folder(input.room);
      if (!parent) throw DriveError.fromMessage("Shared chat unavailable.");
      if (!valid(input.permissionId)) throw DriveError.fromMessage("Invalid permission.");
      await this.fetchDrive(
        root +
          "/" +
          parent +
          "/permissions/" +
          input.permissionId +
          "?transferOwnership=true&supportsAllDrives=true",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: "owner" }),
        },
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
    if (input.action === "cancelOwnershipTransfer") {
      const parent = this.folder(input.room);
      if (!parent) throw DriveError.fromMessage("Shared chat unavailable.");
      if (!valid(input.permissionId)) throw DriveError.fromMessage("Invalid permission.");
      await this.fetchDrive(
        root + "/" + parent + "/permissions/" + input.permissionId + "?supportsAllDrives=true",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: "writer", pendingOwner: false }),
        },
      );
      const { permissions, anyoneWithLink, linkRole } = await readPermissions(parent);
      return {
        ...base,
        unchanged: true,
        entries: [],
        permissions,
        anyoneWithLink,
        ...(linkRole ? { linkRole } : {}),
        driveFolderId: parent,
      };
    }
    if (input.action === "updateRole") {
      const parent = this.folder(input.room);
      if (!parent) throw DriveError.fromMessage("Shared chat unavailable.");
      if (!valid(input.permissionId)) throw DriveError.fromMessage("Invalid permission.");
      await this.fetchDrive(
        root + "/" + parent + "/permissions/" + input.permissionId + "?supportsAllDrives=true",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: input.role }),
        },
      );
      const { permissions, anyoneWithLink, linkRole } = await readPermissions(parent);
      return {
        ...base,
        unchanged: true,
        entries: [],
        permissions,
        anyoneWithLink,
        ...(linkRole ? { linkRole } : {}),
        driveFolderId: parent,
      };
    }
    if (input.action === "setLinkAccess") {
      const parent = this.folder(input.room);
      if (!parent) throw DriveError.fromMessage("Shared chat unavailable.");
      const q = new URLSearchParams({
        fields: "permissions(id,type,role,deleted)",
        pageSize: "100",
        supportsAllDrives: "true",
      });
      const existing = (await (
        await this.fetchDrive(root + "/" + parent + "/permissions?" + q)
      ).json()) as {
        permissions: { id?: string; type: string; role?: string; deleted?: boolean }[];
      };
      const anyonePerms = existing.permissions.filter((p) => !p.deleted && p.type === "anyone");
      const targetRole = input.role ?? "writer";
      if (input.anyone && anyonePerms.length === 0) {
        await this.fetchDrive(root + "/" + parent + "/permissions?supportsAllDrives=true", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "anyone", role: targetRole }),
        });
      } else if (input.anyone && anyonePerms.length > 0) {
        for (const perm of anyonePerms) {
          if (!perm.id || !valid(perm.id) || perm.role === targetRole) continue;
          await this.fetchDrive(
            root + "/" + parent + "/permissions/" + perm.id + "?supportsAllDrives=true",
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ role: targetRole }),
            },
          );
        }
      } else if (!input.anyone) {
        for (const perm of anyonePerms) {
          if (!perm.id || !valid(perm.id)) continue;
          await this.fetchDrive(
            root + "/" + parent + "/permissions/" + perm.id + "?supportsAllDrives=true",
            { method: "DELETE" },
          );
        }
      }
      const { permissions, anyoneWithLink, linkRole } = await readPermissions(parent);
      return {
        ...base,
        unchanged: true,
        entries: [],
        permissions,
        anyoneWithLink,
        ...(linkRole ? { linkRole } : {}),
        driveFolderId: parent,
      };
    }
    if (input.action === "openLink") {
      const raw = input.link.trim();
      const uuidMatch = raw.match(
        /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}))?/i,
      );
      const folderId = raw.match(/\/folders\/([-_a-zA-Z0-9]{1,200})$/)?.[1];
      const resolvedRoom = uuidMatch?.[1]?.toLowerCase();
      const resolvedChat = uuidMatch?.[2]?.toLowerCase();
      if (
        resolvedRoom &&
        folderId &&
        (!this.folder(resolvedRoom) || this.folder(resolvedRoom) === folderId)
      ) {
        this.linked.set(resolvedRoom, folderId);
        await this.refresh();
      }
      this.fingerprint = "";
      if (!resolvedRoom || !this.folder(resolvedRoom)) {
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
      const deleted = (await list(this.fetchDrive, true)).flatMap((f) => {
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
      await this.fetchDrive(root + "/" + input.file, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trashed: false }),
      });
      this.fingerprint = "";
      await this.refresh();
    }
    if (input.action === "organize") {
      const parent = this.folder(input.room);
      if (!parent || !this.items.find((f) => f.id === parent)?.ownedByMe)
        throw DriveError.fromMessage("Only the Drive folder owner can organize history.");
      const historyId = await this.history(parent, input.room);
      const target = await this.messagesFolder(historyId, input.room);
      for (const f of this.items) {
        const currentParent = f.parents?.[0];
        if (
          (currentParent !== parent && currentParent !== historyId) ||
          f.appProperties?.m3Kind !== "entry" ||
          f.appProperties.m3Room !== input.room ||
          !f.ownedByMe
        )
          continue;
        await this.fetchDrive(
          root + "/" + f.id + "?addParents=" + target + "&removeParents=" + currentParent,
          {
            method: "PATCH",
          },
        );
      }
      this.fingerprint = "";
      await this.refresh();
    }
    if (input.action === "write") {
      const entry = input.entry;
      const encoded = Buffer.from(JSON.stringify(entry));
      if (encoded.byteLength > maxFile)
        throw DriveError.fromMessage("This history exceeds 25 MB. Share a smaller conversation.");
      let parent = this.folder(entry.room);
      if (entry.kind === "invite" && entry.room === entry.id && !parent) {
        const targetParentId = await this.resolveDefaultParentFolder(defaultParentFolder).catch(
          () => undefined,
        );
        const created = await this.fetchDrive(root + "?fields=id&supportsAllDrives=true", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "M3 · " + entry.text.slice(0, 150),
            mimeType: folderType,
            ...(targetParentId ? { parents: [targetParentId] } : {}),
            appProperties: metadata(entry.room, "room"),
          }),
        });
        parent = ((await created.json()) as { id: string }).id;
      }
      if (!parent || !valid(parent)) throw DriveError.fromMessage("Shared project unavailable.");
      const name = entry.id + ".json";
      const existingFile = this.items.find(
        (f) => this.belongs(f) && f.appProperties?.m3Room === entry.room && f.name === name,
      );
      if (existingFile) {
        // Update existing entry in-place (live streaming drafts, message edits/deletes, renames).
        await this.fetchDrive(
          "/upload" + root + "/" + existingFile.id + "?uploadType=media&supportsAllDrives=true",
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: new Blob([new Uint8Array(encoded)]),
          },
        );
      } else {
        await upload(
          this.fetchDrive,
          await this.destination(parent, entry),
          entry.room,
          name,
          "entry",
          encoded,
        );
      }
      if (entry.kind === "rename" && entry.chat === entry.room && entry.text.trim()) {
        const cleanFolderName =
          "M3 · " +
          entry.text
            .replace(/[\\/:*?"<>|\x00-\x1f]/g, " ")
            .trim()
            .slice(0, 180);
        await this.fetchDrive(root + "/" + parent + "?supportsAllDrives=true", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: cleanFolderName }),
        }).catch(() => undefined);
      }
      this.next = 0;
      await this.refresh();
    }
    let uploaded: { room: string; id: string; name: string } | undefined;
    if ("room" in input && input.action !== "restore") {
      const parent = this.folder(input.room);
      if (!parent) throw DriveError.fromMessage("This shared project is no longer available.");
      if (input.action === "deleteRoom") {
        if (!this.items.some((f) => f.id === parent && f.ownedByMe))
          throw DriveError.fromMessage("Only the owner can delete this shared folder.");
        await this.fetchDrive(root + "/" + parent + "?supportsAllDrives=true", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ trashed: true }),
        });
        this.next = 0;
        this.linked.delete(input.room);
        this.index(this.items.filter((f) => f.appProperties?.m3Room !== input.room));
        this.updateHistory();
      }
      if (input.action === "publishOutputs") {
        const dir = await outputFolder(Electron.app.getPath("home"), input.room, input.turn);
        const attachments = [];
        for await (const { name, bytes } of sharedOutputs(dir)) {
          const tag =
            input.turn +
            "-" +
            NodeCrypto.createHash("sha256").update(name).update(bytes).digest("hex").slice(0, 32);
          const prior = this.items.find(
            (f) =>
              f.parents?.[0] === parent &&
              f.appProperties?.m3Kind === "attachment" &&
              f.appProperties.m3Output === tag,
          );
          const created =
            prior ??
            (await upload(
              this.fetchDrive,
              await this.attachmentFolder(parent, input.room, name),
              input.room,
              name,
              "attachment",
              bytes,
              undefined,
              tag,
            ));
          attachments.push({ id: created.id, name, room: input.room });
        }
        if (attachments.length) this.next = 0;
        return { ...base, entries: [], unchanged: true, attachments };
      }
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
          const baseName = NodePath.basename(path);
          await upload(
            this.fetchDrive,
            await this.attachmentFolder(parent, input.room, baseName),
            input.room,
            baseName,
            "attachment",
            bytes,
          );
          await this.refresh();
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
          this.fetchDrive,
          await this.attachmentFolder(parent, input.room, safeName, input.mimeType),
          input.room,
          safeName,
          "attachment",
          Buffer.from(input.bytes),
          input.mimeType,
        );
        if (!valid(created.id)) throw new Error();
        uploaded = { room: input.room, id: created.id, name: safeName };
        this.fingerprint = "";
        await this.refresh();
      }
      if (input.action === "download" || input.action === "stage") {
        const file = this.items.find(
          (f) =>
            f.id === input.file &&
            f.appProperties?.m3Room === input.room &&
            (f.parents?.[0] === parent ||
              (f.parents?.[0] ? this.mediaFolders.get(f.parents[0]) === input.room : false)) &&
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
            await NodeFSP.writeFile(path, await read(this.fetchDrive, file, maxFile), {
              flag: "wx",
              mode: 0o600,
            });
          }
          return { ...base, entries: [], unchanged: true, path };
        }
        const choice = await Electron.dialog.showSaveDialog({
          title: "Save a copy from Drive",
          defaultPath: NodePath.basename(file.name).replace(/^[.]+|[\x00-\x1f:/\\]/g, "_"),
        });
        if (choice.filePath)
          await NodeFSP.writeFile(choice.filePath, await read(this.fetchDrive, file, maxFile), {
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
        !(Number(file.size) <= maxFile)
      )
        continue;
      const key = file.id + ":" + file.version;
      let entry = this.cache.get(key);
      if (!entry) {
        const bytes = await read(this.fetchDrive, file, maxFile);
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
      ) {
        if (entry.kind === "invite") {
          const folderItem = this.items.find((f) => f.id === this.folder(room));
          const driveTitle = folderItem?.name.replace(/^M3\s*·\s*/i, "").trim();
          if (driveTitle && driveTitle.toLowerCase() !== entry.text.trim().toLowerCase()) {
            entry = { ...entry, text: driveTitle.slice(0, 200) };
          }
        }
        cache.set(key, entry);
      }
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
