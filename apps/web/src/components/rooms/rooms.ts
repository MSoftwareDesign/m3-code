import * as Schema from "effect/Schema";
import { ChatArchiveSnapshot } from "@t3tools/contracts";
import { msg } from "gt-react";
import { randomUUID } from "~/lib/utils";
import { useChatTabsStore } from "~/chatTabsStore";
import { create } from "zustand";
import type { RoomEntry, RoomRequest, ProjectId, ThreadId } from "@t3tools/contracts";

export const GROUP_COLORS = [
  { id: 0, label: msg("Slate"), hex: "#64748b" },
  { id: 1, label: msg("Red"), hex: "#ef4444" },
  { id: 2, label: msg("Orange"), hex: "#f97316" },
  { id: 3, label: msg("Amber"), hex: "#eab308" },
  { id: 4, label: msg("Lime"), hex: "#84cc16" },
  { id: 5, label: msg("Emerald"), hex: "#10b981" },
  { id: 6, label: msg("Teal"), hex: "#14b8a6" },
  { id: 7, label: msg("Sky"), hex: "#0ea5e9" },
  { id: 8, label: msg("Blue"), hex: "#3b82f6" },
  { id: 9, label: msg("Indigo"), hex: "#6366f1" },
  { id: 10, label: msg("Violet"), hex: "#a855f7" },
  { id: 11, label: msg("Pink"), hex: "#ec4899" },
] as const;

type Membership = {
  projectScope?: boolean;
  linkFolder?: string;
  privateSides?: Record<string, { parent: string; title: string; thread: ThreadId }>;
  groupThreads?: Record<string, ThreadId>;
  pending?: Record<string, import("./groupChat").Transfer[]>;
  own?: Record<string, string[]>;
  project: ProjectId;
  threads: Record<string, ThreadId>;
  sources: Record<string, ThreadId>;
};
type View = { page: "share"; project: ProjectId; room?: string; chat?: string };
export type SharedSidebarFilter = "all" | "personal" | "shared";
export type DriveAccountSummary = {
  readonly account: string;
  readonly email: string;
  readonly active: boolean;
  readonly defaultFolder?: string | undefined;
};
interface Rooms {
  folder: string | null;
  entries: readonly RoomEntry[];
  memberships: Record<string, Membership>;
  ignored: string[];
  archived: string[];
  name: string;
  colors: Record<string, Record<string, number>>;
  participantId: string;
  view: View | null;
  copyRequest?: string | undefined;
  sharedOnly: boolean;
  sharedFilter: SharedSidebarFilter;
  issue: boolean;
  detail: string;
  driveEmail: string;
  driveAccounts: readonly DriveAccountSummary[];
  defaultDriveFolder: string;
  attachments: readonly { room: string; id: string; name: string }[];
  cursor?: string | undefined;
}
const key = "m3.collaboration.v1";
const participantKeyStorage = "m3.collaboration.participantId.v1";
const defaultNameStorage = "m3.collaboration.displayName.v1";

function loadParticipantId(): string {
  try {
    const existing = localStorage.getItem(participantKeyStorage);
    if (existing && /^[a-f0-9-]{36}$/.test(existing)) return existing;
    const created = randomUUID();
    localStorage.setItem(participantKeyStorage, created);
    return created;
  } catch {
    return randomUUID();
  }
}

function loadDefaultName(): string {
  try {
    return localStorage.getItem(defaultNameStorage)?.trim() ?? "";
  } catch {
    return "";
  }
}

function localState(folder: string | null) {
  try {
    const stored = JSON.parse(
      localStorage.getItem(key + ":" + folder) ?? localStorage.getItem(key) ?? "null",
    );
    if (folder && stored?.folder === folder)
      return {
        memberships: stored.memberships ?? {},
        ignored: stored.leftRooms ?? [],
        archived: stored.archived ?? [],
        name: stored.name || loadDefaultName(),
        colors: stored.colors ?? {},
      };
  } catch {}
  return { memberships: {}, ignored: [], archived: [], name: loadDefaultName(), colors: {} };
}

function formatEmailDisplayName(email: string): string {
  const local = email.split("@")[0]?.trim() ?? "";
  if (!local) return "";
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
    .slice(0, 40);
}

export function resolveDisplayName(name: string, driveEmail = ""): string {
  return name.trim() || formatEmailDisplayName(driveEmail);
}

export function participantKey(input: {
  readonly participant?: string | undefined;
  readonly author: string;
}): string {
  return input.participant || input.author.trim().toLowerCase() || "unknown";
}

function hashColorIndex(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % GROUP_COLORS.length;
}

export function resolveParticipantColorIndex(
  colors: Record<string, Record<string, number>>,
  roomId: string,
  keyValue: string,
  preferred?: number | undefined,
): number {
  const override = colors[roomId]?.[keyValue];
  if (typeof override === "number" && override >= 0 && override < GROUP_COLORS.length) {
    return override;
  }
  if (typeof preferred === "number" && preferred >= 0 && preferred < GROUP_COLORS.length) {
    return preferred;
  }
  return hashColorIndex(keyValue);
}

export function resolveParticipantHex(
  colors: Record<string, Record<string, number>>,
  roomId: string,
  keyValue: string,
  preferred?: number | undefined,
): string {
  const idx = resolveParticipantColorIndex(colors, roomId, keyValue, preferred);
  return GROUP_COLORS[idx]?.hex ?? GROUP_COLORS[0].hex;
}

export function setParticipantColor(
  roomId: string,
  keyValue: string,
  colorIndex: number | null,
): void {
  const prev = useRooms.getState().colors;
  const roomColors = { ...(prev[roomId] ?? {}) };
  if (colorIndex === null) {
    delete roomColors[keyValue];
  } else {
    roomColors[keyValue] = colorIndex;
  }
  saveRooms({ colors: { ...prev, [roomId]: roomColors } });
}

const decodeSnapshot = Schema.decodeUnknownSync(ChatArchiveSnapshot);

export function parseRoomHistory(history: string, base: RoomEntry): RoomEntry[] {
  const trimmed = history.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("{")) {
    try {
      const snapshot = decodeSnapshot(JSON.parse(trimmed));
      return snapshot.messages.map((m, index) => ({
        ...base,
        id: base.id + "-h" + index,
        kind: m.role === "assistant" ? ("reply" as const) : ("message" as const),
        at: Date.parse(m.createdAt) || base.at,
        text: m.text,
        model: "",
      }));
    } catch {
      /* Older histories were plain text. */
    }
  }
  const parsed: Array<{ role: "user" | "assistant"; text: string }> = [];
  const linePattern = /^(user|assistant)(?: · |: )(.*)$/;
  for (const line of trimmed.split("\n")) {
    const match = linePattern.exec(line);
    if (match) {
      parsed.push({
        role: match[1] as "user" | "assistant",
        text: match[2] ?? "",
      });
    } else if (parsed.length > 0) {
      parsed[parsed.length - 1]!.text += "\n" + line;
    } else {
      parsed.push({ role: "user", text: line });
    }
  }
  const baseTime = Math.min(base.at, Date.now()) - parsed.length * 1000;
  return parsed
    .filter((item) => item.text.trim().length > 0)
    .map((item, index) => ({
      ...base,
      id: `${base.id}-h${index}`,
      kind: item.role === "assistant" ? ("reply" as const) : ("message" as const),
      text: item.text.trimEnd(),
      model: "",
      at: baseTime + index * 1000,
    }));
}

export const useRooms = create<Rooms>(() => ({
  folder: null,
  entries: [],
  view: null,
  sharedOnly: false,
  sharedFilter: "all",
  detail: "",
  driveEmail: "",
  driveAccounts: [],
  defaultDriveFolder: "",
  attachments: [],
  issue: false,
  participantId: loadParticipantId(),
  ...localState(null),
}));

export function openRooms(view: View | null) {
  useRooms.setState({ view });
}

export function setSharedFilter(sharedFilter: SharedSidebarFilter) {
  useRooms.setState({ sharedFilter, sharedOnly: sharedFilter === "shared" });
}

export interface SharedChatSearchHit {
  readonly room: string;
  readonly chat: string;
  readonly title: string;
  readonly roomTitle: string;
  readonly isSide: boolean;
  readonly at: number;
}

/**
 * Searches active (non-ignored) shared chats and side chats by chat title, shared project name,
 * or message content so sidebar Search finds shared chats alongside local threads.
 */
export function searchSharedChats(
  state: Pick<Rooms, "entries" | "memberships" | "ignored"> & Partial<Pick<Rooms, "archived">>,
  rawQuery: string,
): SharedChatSearchHit[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];
  const terms = query.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];

  const latestAtByKey = new Map<string, number>();
  const textByKey = new Map<string, string[]>();
  for (const entry of state.entries) {
    const key = `${entry.room}:${entry.chat}`;
    const prev = latestAtByKey.get(key) ?? 0;
    if (entry.at > prev) latestAtByKey.set(key, entry.at);
    if (
      entry.kind === "message" ||
      entry.kind === "question" ||
      entry.kind === "reply" ||
      entry.kind === "side"
    ) {
      const list = textByKey.get(key);
      if (list) list.push(entry.text);
      else textByKey.set(key, [entry.text]);
    }
  }

  const hits: SharedChatSearchHit[] = [];
  for (const invite of state.entries) {
    if (invite.kind !== "invite") continue;
    if (state.ignored.includes(invite.id)) continue;

    const roomTitle = invite.text || "Shared project";

    for (const chat of invite.chats ?? []) {
      const key = `${invite.id}:${chat.id}`;
      if (state.archived?.includes(key)) continue;
      const haystack = [chat.title, roomTitle, chat.history, ...(textByKey.get(key) ?? [])]
        .join(" ")
        .toLowerCase();
      if (terms.every((term) => haystack.includes(term))) {
        hits.push({
          room: invite.id,
          chat: chat.id,
          title: chat.title,
          roomTitle,
          isSide: false,
          at: latestAtByKey.get(key) ?? invite.at,
        });
      }
    }

    for (const entry of state.entries) {
      if (entry.room !== invite.id || entry.kind !== "side" || entry.chat !== entry.id) continue;
      const key = `${invite.id}:${entry.id}`;
      if (state.archived?.includes(key)) continue;
      const haystack = [entry.text, roomTitle, ...(textByKey.get(key) ?? [])]
        .join(" ")
        .toLowerCase();
      if (terms.every((term) => haystack.includes(term))) {
        hits.push({
          room: invite.id,
          chat: entry.id,
          title: entry.text,
          roomTitle,
          isSide: true,
          at: latestAtByKey.get(key) ?? entry.at,
        });
      }
    }
  }

  hits.sort((a, b) => b.at - a.at || a.title.localeCompare(b.title));
  return hits;
}

export function saveRooms(
  delta: Partial<Pick<Rooms, "memberships" | "ignored" | "archived" | "name" | "colors">>,
) {
  if (delta.name !== undefined) {
    try {
      localStorage.setItem(defaultNameStorage, delta.name.trim());
    } catch {}
  }
  const { folder, memberships, ignored, archived, name, colors } = {
    ...useRooms.getState(),
    ...delta,
  };
  try {
    localStorage.setItem(
      key + ":" + folder,
      JSON.stringify({ folder, memberships, leftRooms: ignored, archived, name, colors }),
    );
  } catch {}
  useRooms.setState(delta);
}

export function bindRoom(room: string, member: Membership) {
  saveRooms({ memberships: { ...useRooms.getState().memberships, [room]: member } });
}

export function archiveShared(keys: readonly string[], archived: boolean) {
  const state = useRooms.getState();
  const next = new Set(state.archived);
  for (const key of keys)
    if (archived) next.add(key);
    else next.delete(key);
  saveRooms({ archived: [...next] });
  if (archived) {
    const deadThreadIds = new Set<string>();
    for (const key of keys) {
      const [roomId, chatId] = key.split(":");
      const localThreadId =
        roomId && chatId ? state.memberships[roomId]?.groupThreads?.[chatId] : undefined;
      if (localThreadId) deadThreadIds.add(localThreadId);
    }
    if (deadThreadIds.size > 0) {
      const tabStore = useChatTabsStore.getState();
      for (const tab of tabStore.tabs) {
        if (deadThreadIds.has(tab.threadId)) {
          tabStore.closeTab(tab.key, null);
        }
      }
    }
  }
}

export function leaveRoom(room: string) {
  const { ignored, memberships } = useRooms.getState();
  const next = { ...memberships };
  delete next[room];
  saveRooms({ memberships: next, ignored: [...ignored, room] });
  openRooms(null);
}

export function invites(state: Pick<Rooms, "entries" | "ignored">) {
  return state.entries.filter(
    (e) =>
      e.kind === "invite" &&
      e.room === e.id &&
      (e.scope === "project" || e.chats?.length || roomSideChats(state, e.id).length) &&
      !state.ignored.includes(e.room),
  );
}

export function roomSideChats(state: Pick<Rooms, "entries">, roomId: string): RoomEntry[] {
  return state.entries.filter((e) => e.room === roomId && e.kind === "side" && e.chat === e.id);
}

export function formatSharedModelLabel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  // Strip provider/vendor prefixes like "lmstudio/", "google/", "anthropic/", "openai/"
  const leaf = trimmed.split("/").pop() ?? trimmed;
  // Strip common local quantization/runtime suffixes (-mlx, -qat, -gguf, -4bit, -8bit)
  const cleaned = leaf
    .replace(/-(mlx|qat|gguf|fp16|bf16|int4|int8|q\d[_a-z0-9]*)$/i, "")
    .replace(/-(mlx|qat|gguf)$/i, "");
  return cleaned
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => {
      if (/^gpt$/i.test(part)) return "GPT";
      if (/^\d+(\.\d+)?[bm]$/i.test(part)) return part.toUpperCase();
      if (/^a\d+[bm]$/i.test(part)) return part.toUpperCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(" ");
}

export function deriveSharedChatAutoTitle(prompt: string): string {
  const firstLine = prompt
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'`#>*\-\s]+/, "");
  if (!firstLine) return "";
  if (firstLine.length <= 48) return firstLine;
  const clipped = firstLine
    .slice(0, 48)
    .replace(/\s+\S*$/, "")
    .trim();
  return (clipped || firstLine.slice(0, 48)).trim() + "…";
}

export async function renameSharedChat(roomId: string, chatId: string, rawTitle: string) {
  const title = rawTitle.trim().slice(0, 200);
  if (!title) return;
  const entry = createEntry(roomId, chatId, "rename", title, "");
  await roomRequest({ action: "write", entry });
}

export function materializeRooms(entries: readonly RoomEntry[]) {
  const ordered = [...entries].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const deleted = new Set(
    ordered.filter((e) => e.kind === "delete").map((e) => e.room + ":" + e.chat),
  );
  const renames = new Map<string, string>();
  for (const entry of ordered) {
    if (entry.kind === "rename" && entry.text.trim()) {
      renames.set(entry.room + ":" + entry.chat, entry.text.trim());
    }
  }
  const rooms = new Map<string, Map<string, NonNullable<RoomEntry["chats"]>[number]>>();
  for (const entry of ordered) {
    if (entry.kind !== "invite" || entry.id !== entry.room) continue;
    rooms.set(entry.id, new Map(entry.chats?.map((c) => [c.id, c])));
  }
  for (const entry of ordered) {
    if ((entry.kind !== "chat" && entry.kind !== "question") || entry.id !== entry.chat) continue;
    const chat = entry.chats?.find((c) => c.id === entry.chat);
    if (chat) rooms.get(entry.room)?.set(chat.id, chat);
  }
  return ordered
    .filter(
      (e) =>
        e.kind !== "delete" &&
        e.kind !== "chat" &&
        e.kind !== "rename" &&
        !e.deleted &&
        (e.kind === "invite" || !deleted.has(e.room + ":" + e.chat)),
    )
    .map((e) => {
      if (e.kind === "side") {
        const renamed = renames.get(e.room + ":" + e.id);
        return renamed ? { ...e, text: renamed } : e;
      }
      if (e.kind !== "invite") return e;
      const chats = [...(rooms.get(e.id)?.values() ?? [])]
        .filter((c) => !deleted.has(e.id + ":" + c.id))
        .map((c) => {
          const renamed = renames.get(e.id + ":" + c.id);
          return renamed ? { ...c, title: renamed } : c;
        });
      return { ...e, chats, chat: chats[0]?.id ?? e.chat };
    });
}

export function snapshotOf(title: string, rows: readonly RoomEntry[]): ChatArchiveSnapshot {
  return {
    title,
    messages: rows.map((row) => ({
      role: row.kind === "reply" ? "assistant" : "user",
      text: row.text,
      createdAt: new Date(Math.abs(row.at) <= 8640000000000000 ? row.at : 0).toISOString(),
    })),
  };
}

let queue = Promise.resolve();
type LocalRequest<T> = T extends { folder: string } ? Omit<T, "folder"> : T;
export async function roomRequest(input: LocalRequest<RoomRequest>) {
  const expected = useRooms.getState().folder;
  const request: RoomRequest =
    "entry" in input || "room" in input || "link" in input
      ? { ...input, folder: expected ?? "" }
      : input;
  const task = queue.then(async () => {
    const current = useRooms.getState();
    const restoreLinks =
      input.action === "sync" && current.folder && !current.cursor
        ? {
            accountFolder: current.folder,
            folders: Object.entries(current.memberships).flatMap(([room, m]) =>
              m.linkFolder && !current.ignored.includes(room)
                ? [{ room, folderId: m.linkFolder }]
                : [],
            ),
          }
        : undefined;
    const res = await window.desktopBridge?.sharedRooms?.(
      input.action === "sync" ? { ...input, cursor: current.cursor, restoreLinks } : request,
    );
    if (res?.error && res.driveEmail && res.folder && !useRooms.getState().driveEmail)
      useRooms.setState({
        folder: res.folder,
        driveEmail: res.driveEmail,
        entries: [],
        attachments: [],
        cursor: undefined,
        ...localState(res.folder),
      });
    if (!res || res.error) throw new Error(res?.error ?? "Sharing unavailable");
    const { folder } = useRooms.getState();
    if (folder !== res.folder) {
      const nextLocal = localState(res.folder);
      useRooms.setState({
        folder: res.folder,
        ...nextLocal,
        name: nextLocal.name || formatEmailDisplayName(res.driveEmail ?? ""),
        entries: [],
        issue: false,
      });
    } else if (!useRooms.getState().name && res.driveEmail) {
      useRooms.setState({ name: formatEmailDisplayName(res.driveEmail) });
    }
    if (res.driveAccounts !== undefined || res.defaultDriveFolder !== undefined) {
      useRooms.setState({
        ...(res.driveAccounts !== undefined ? { driveAccounts: res.driveAccounts } : {}),
        ...(res.defaultDriveFolder !== undefined
          ? { defaultDriveFolder: res.defaultDriveFolder }
          : res.driveAccounts !== undefined
            ? {
                defaultDriveFolder: res.driveAccounts.find((a) => a.active)?.defaultFolder ?? "",
              }
            : {}),
      });
    }
    if (!res.unchanged) {
      useRooms.setState({
        cursor: res.cursor,
        driveEmail: res.driveEmail ?? "",
        attachments: res.attachments ?? [],
        detail: "",
        entries: materializeRooms(res.entries),
        ...(folder !== res.folder &&
        Object.values(useRooms.getState().memberships).some((m) => m.linkFolder)
          ? { cursor: undefined }
          : {}),
        issue: false,
      });
    } else if (useRooms.getState().issue) useRooms.setState({ issue: false });
    return res;
  });
  queue = task.then(
    () => {},
    (error: Error) => {
      useRooms.setState({ issue: true, detail: error.message });
    },
  );
  return task;
}

export function sharedContext(history: string, entries: readonly RoomEntry[]) {
  const data = JSON.stringify({
    history,
    conversation: entries.map(({ author, model, text, kind }) => ({ author, model, kind, text })),
  });
  return data.length <= 24000
    ? data
    : JSON.stringify({ truncated: true, recent: data.slice(-23000) });
}

export function createEntry(
  room: string,
  chat: string,
  kind: RoomEntry["kind"],
  text: string,
  model = "",
  parentChat?: string,
): RoomEntry {
  const state = useRooms.getState();
  const author = resolveDisplayName(state.name, state.driveEmail) || "Member";
  const color = resolveParticipantColorIndex(state.colors, room, state.participantId);
  return {
    id: randomUUID(),
    room,
    chat,
    kind,
    text,
    author,
    ...(state.driveEmail ? { email: state.driveEmail } : {}),
    participant: state.participantId,
    color,
    ...(parentChat ? { parentChat } : {}),
    model,
    at: Date.now(),
  };
}

export function useGroupThreadIds() {
  const members = useRooms((s) => s.memberships);
  return new Set(Object.values(members).flatMap((m) => Object.values(m.groupThreads ?? {})));
}

export function useSharedSourceThreadIds() {
  const members = useRooms((s) => s.memberships);
  const ignored = useRooms((s) => s.ignored);
  const entries = useRooms((s) => s.entries);
  const ids = new Set<ThreadId>();
  for (const room of invites({ entries, ignored })) {
    const member = members[room.id];
    for (const chat of room.chats ?? []) {
      const source = member?.sources[chat.id];
      if (source) ids.add(source);
    }
  }
  return ids;
}

export function sharedProjectRoom(project: ProjectId, state = useRooms.getState()) {
  return invites(state).find(
    (e) =>
      e.scope === "project" &&
      state.memberships[e.id]?.projectScope &&
      state.memberships[e.id]?.project === project,
  );
}

export function useSharedProjectIds() {
  const members = useRooms((s) => s.memberships);
  const ignored = useRooms((s) => s.ignored);
  const entries = useRooms((s) => s.entries);
  return new Set(
    invites({ entries, ignored }).flatMap((room) => {
      const member = members[room.id];
      return member ? [member.project] : [];
    }),
  );
}

export function findSharedRouteForThread(
  threadId: ThreadId,
  state = useRooms.getState(),
): { room: string; chat: string } | null {
  for (const room of invites(state)) {
    const member = state.memberships[room.id];
    if (!member) continue;
    for (const { id } of [...(room.chats ?? []), ...roomSideChats(state, room.id)]) {
      if (member.groupThreads?.[id] === threadId || member.sources[id] === threadId)
        return { room: room.id, chat: id };
    }
  }
  return null;
}
export function sharedTitleForThread(
  threadId: ThreadId,
  state = useRooms.getState(),
): string | null {
  for (const room of invites(state)) {
    const member = state.memberships[room.id];
    if (!member) continue;
    for (const chat of room.chats ?? []) {
      if (member.groupThreads?.[chat.id] === threadId || member.sources[chat.id] === threadId) {
        return chat.title || null;
      }
    }
    for (const side of roomSideChats(state, room.id)) {
      if (member.groupThreads?.[side.id] === threadId || member.sources[side.id] === threadId) {
        return side.text || null;
      }
    }
  }
  return null;
}
