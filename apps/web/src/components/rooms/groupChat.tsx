import { createContext, useContext, useEffect, useRef, useState } from "react";
import { MessageId, type EnvironmentId, type ThreadId, type RoomEntry } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  PencilIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import { useEnvironmentThread } from "~/state/threads";
import type { TimelineEntry } from "~/session-logic";
import { randomUUID } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import {
  deriveSharedChatAutoTitle,
  formatSharedModelLabel,
  participantKey,
  renameSharedChat,
  resolveDisplayName,
  resolveParticipantColorIndex,
  resolveParticipantHex,
  roomRequest,
  saveRooms,
  useRooms,
} from "./rooms";

export type SharedAttachmentRef = {
  readonly id: string;
  readonly name: string;
};
export type Transfer = {
  question: string;
  prompt: string;
  reply: string;
  author: string;
  model: string;
  at: number;
  newChatTitle?: string;
  posted?: boolean;
  attachments?: readonly SharedAttachmentRef[];
};
export type GroupMessageMeta = {
  readonly room: string;
  readonly author: string;
  readonly model: string;
  readonly colorHex: string;
  readonly colorIndex: number;
  readonly isSelf: boolean;
  readonly isAssistant: boolean;
  readonly at?: number | undefined;
  readonly text?: string | undefined;
  readonly entry?: RoomEntry | undefined;
  readonly streaming?: boolean | undefined;
  readonly editedAt?: number | undefined;
  readonly attachments?: readonly SharedAttachmentRef[] | undefined;
};
type Group = {
  room: string;
  title: string;
  thread: ThreadId;
  env: EnvironmentId;
  rows: readonly RoomEntry[];
  context: string;
  sent: (id: string, text: string, model: string, files?: readonly File[]) => void;
  postNote?: (text: string, quote?: string) => Promise<void>;
  humanOnlyMode?: boolean;
  setHumanOnlyMode?: (next: boolean) => void;
  postingNote?: boolean;
};
export const GroupContext = createContext<Group | null>(null);

const pendingFiles = new Map<string, readonly File[]>();
const completedUploads = new Map<string, readonly SharedAttachmentRef[]>();

async function uploadTurnFiles(
  room: string,
  files: readonly File[],
): Promise<SharedAttachmentRef[]> {
  const uploaded: SharedAttachmentRef[] = [];
  for (const file of files) {
    if (file.size > 25 * 1024 * 1024) throw new Error("File exceeds 25 MB");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const res = await roomRequest({
      action: "uploadBytes",
      room,
      name: file.name || "file",
      ...(file.type ? { mimeType: file.type.slice(0, 150) } : {}),
      bytes,
    });
    if (!res.uploaded) throw new Error("File upload failed");
    uploaded.push({ id: res.uploaded.id, name: res.uploaded.name });
  }
  return uploaded;
}

export function parseQuotedComment(text: string): { quote: string; body: string } | null {
  const match = /^>\s+([^\n]+)\n\n([\s\S]+)$/.exec(text.trim());
  if (!match) return null;
  const quote = match[1]?.trim() ?? "";
  const body = match[2]?.trim() ?? "";
  if (!quote || !body) return null;
  return { quote, body };
}

function findQuoteRangesInTimeline(
  quote: string,
  excludeEntryId?: string,
): { ranges: Range[]; element: HTMLElement | null } {
  const normalizedTarget = quote.replace(/\s+/g, " ").trim().toLowerCase();
  if (normalizedTarget.length < 2) return { ranges: [], element: null };
  const sources = Array.from(
    document.querySelectorAll<HTMLElement>("[data-assistant-citation-source], [data-message-id]"),
  );
  const seen = new Set<HTMLElement>();
  const ranges: Range[] = [];
  let firstElement: HTMLElement | null = null;

  for (const el of sources) {
    if (seen.has(el)) continue;
    seen.add(el);
    const msgId = el.dataset.assistantCitationSource ?? el.dataset.messageId ?? "";
    if (excludeEntryId && msgId === `shared-${excludeEntryId}`) continue;
    // Skip comment quote blocks themselves so we highlight the original passage, not the comment.
    const rawText = el.textContent ?? "";
    const normalizedText = rawText.replace(/\s+/g, " ").trim().toLowerCase();
    if (!normalizedText.includes(normalizedTarget)) continue;

    // Walk text nodes to build exact Range(s) across inline formatting.
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes: { node: Text; text: string; start: number }[] = [];
    let flat = "";
    let current = walker.nextNode();
    while (current) {
      const textNode = current as Text;
      const parentEl = textNode.parentElement;
      if (parentEl && !parentEl.closest("blockquote") && textNode.data.length > 0) {
        nodes.push({ node: textNode, text: textNode.data, start: flat.length });
        flat += textNode.data;
      }
      current = walker.nextNode();
    }
    const flatLower = flat.toLowerCase();
    const matchIdx = flatLower.indexOf(quote.toLowerCase());
    if (matchIdx >= 0) {
      const matchEnd = matchIdx + quote.length;
      const startEntry = nodes.find(
        (n) => matchIdx >= n.start && matchIdx < n.start + n.text.length,
      );
      const endEntry = nodes.find((n) => matchEnd > n.start && matchEnd <= n.start + n.text.length);
      if (startEntry && endEntry) {
        const range = document.createRange();
        range.setStart(startEntry.node, matchIdx - startEntry.start);
        range.setEnd(endEntry.node, matchEnd - endEntry.start);
        ranges.push(range);
        if (!firstElement) firstElement = el;
        continue;
      }
    }
    // Fallback: whitespace-collapsed match against first matching text node or element.
    if (!firstElement) firstElement = el;
  }
  return { ranges, element: firstElement };
}

const COMMENT_HIGHLIGHT_BUCKETS = [
  "primary",
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "11",
] as const;

function resolveCommentBucket(
  entry: RoomEntry,
  roomId: string,
  colors: Record<string, Record<string, number>>,
  selfId: string,
  name: string,
  driveEmail: string,
): (typeof COMMENT_HIGHLIGHT_BUCKETS)[number] {
  const pKey = participantKey(entry);
  const isSelf = entry.participant
    ? entry.participant === selfId
    : entry.author.trim().toLowerCase() ===
      resolveDisplayName(name, driveEmail).trim().toLowerCase();
  if (isSelf && colors[roomId]?.[pKey] === undefined) return "primary";
  const idx = resolveParticipantColorIndex(colors, roomId, pKey, entry.color);
  return String(idx) as (typeof COMMENT_HIGHLIGHT_BUCKETS)[number];
}

export function jumpToCommentQuote(
  quote: string,
  excludeEntryId?: string,
  bucket: string = "primary",
  colorHex: string = "var(--primary)",
): boolean {
  const { ranges, element } = findQuoteRangesInTimeline(quote, excludeEntryId);
  const firstRange = ranges[0];
  if (firstRange) {
    const anchorEl =
      firstRange.startContainer.nodeType === Node.ELEMENT_NODE
        ? (firstRange.startContainer as HTMLElement)
        : firstRange.startContainer.parentElement;
    anchorEl?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined") {
      try {
        const focusName = `m3-comment-focus-${bucket}`;
        const focus = new Highlight(firstRange);
        CSS.highlights.set(focusName, focus);
        window.setTimeout(() => {
          if (CSS.highlights.get(focusName) === focus) {
            CSS.highlights.delete(focusName);
          }
        }, 1600);
      } catch {
        // Ignore unsupported Highlight API edge cases.
      }
    }
  } else if (element) {
    element.scrollIntoView({ behavior: "smooth", block: "center" });
  } else {
    return false;
  }
  if (element) {
    element.style.setProperty("--m3-jump-color", colorHex);
    element.classList.remove("m3-comment-jump-flash");
    void element.offsetWidth;
    element.classList.add("m3-comment-jump-flash");
    window.setTimeout(() => element.classList.remove("m3-comment-jump-flash"), 1600);
  }
  return true;
}

export function SharedCommentHighlighter({
  roomId,
  rows,
}: {
  readonly roomId: string;
  readonly rows: readonly RoomEntry[];
}) {
  const colors = useRooms((s) => s.colors);
  const selfId = useRooms((s) => s.participantId);
  const name = useRooms((s) => s.name);
  const driveEmail = useRooms((s) => s.driveEmail);

  useEffect(() => {
    if (typeof CSS === "undefined" || !("highlights" in CSS) || typeof Highlight === "undefined") {
      return;
    }
    const quotedComments = rows
      .filter((r) => r.kind === "message" && r.text)
      .map((r) => ({
        entry: r,
        parsed: parseQuotedComment(r.text),
      }))
      .filter((item): item is { entry: RoomEntry; parsed: { quote: string; body: string } } =>
        Boolean(item.parsed),
      );

    const clearAll = () => {
      for (const bucket of COMMENT_HIGHLIGHT_BUCKETS) {
        CSS.highlights.delete(`m3-comment-${bucket}`);
      }
    };

    const applyHighlights = () => {
      if (quotedComments.length === 0) {
        clearAll();
        return;
      }
      const byBucket = new Map<string, Range[]>();
      for (const item of quotedComments) {
        const bucket = resolveCommentBucket(item.entry, roomId, colors, selfId, name, driveEmail);
        const { ranges } = findQuoteRangesInTimeline(item.parsed.quote, item.entry.id);
        if (ranges.length > 0) {
          const list = byBucket.get(bucket) ?? [];
          list.push(...ranges);
          byBucket.set(bucket, list);
        }
      }
      for (const bucket of COMMENT_HIGHLIGHT_BUCKETS) {
        const ranges = byBucket.get(bucket);
        if (ranges && ranges.length > 0) {
          CSS.highlights.set(`m3-comment-${bucket}`, new Highlight(...ranges));
        } else {
          CSS.highlights.delete(`m3-comment-${bucket}`);
        }
      }
    };

    applyHighlights();
    const timer = window.setTimeout(applyHighlights, 300);
    const observer = new MutationObserver(() => applyHighlights());
    const main = document.querySelector("[data-chat-column]") ?? document.body;
    observer.observe(main, { childList: true, subtree: true });
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      clearAll();
    };
  }, [colors, driveEmail, name, roomId, rows, selfId]);

  return null;
}

export function useGroupMessageMeta(
  messageId: string,
  role: "user" | "assistant",
  fallbackModel = "",
): GroupMessageMeta | null {
  const group = useContext(GroupContext);
  const colors = useRooms((s) => s.colors);
  const name = useRooms((s) => s.name);
  const driveEmail = useRooms((s) => s.driveEmail);
  const selfId = useRooms((s) => s.participantId);
  if (!group) return null;
  if (messageId.startsWith("shared-")) {
    const rawId = messageId.slice("shared-".length);
    const entry = group.rows.find((row) => row.id === rawId);
    if (entry) {
      const pKey = participantKey(entry);
      const isSelf = entry.participant
        ? entry.participant === selfId
        : entry.author.trim().toLowerCase() ===
          resolveDisplayName(name, driveEmail).trim().toLowerCase();
      return {
        room: group.room,
        author: entry.author,
        model: entry.model || fallbackModel,
        colorHex:
          isSelf && colors[group.room]?.[pKey] === undefined
            ? "var(--primary)"
            : resolveParticipantHex(colors, group.room, pKey, entry.color),
        colorIndex: resolveParticipantColorIndex(colors, group.room, pKey, entry.color),
        isSelf,
        isAssistant: entry.kind === "reply" || role === "assistant",
        at: entry.at,
        text: entry.text,
        entry,
        ...(entry.streaming ? { streaming: true } : {}),
        ...(entry.editedAt ? { editedAt: entry.editedAt } : {}),
        ...(entry.attachments?.length ? { attachments: entry.attachments } : {}),
      };
    }
  }
  const selfName = resolveDisplayName(name, driveEmail) || "You";
  return {
    room: group.room,
    author: selfName,
    model: fallbackModel,
    colorHex:
      colors[group.room]?.[selfId] === undefined
        ? "var(--primary)"
        : resolveParticipantHex(colors, group.room, selfId),
    colorIndex: resolveParticipantColorIndex(colors, group.room, selfId),
    isSelf: true,
    isAssistant: role === "assistant",
  };
}

export function GroupMessageAttribution({
  meta,
  className = "",
}: {
  readonly meta: GroupMessageMeta;
  readonly className?: string;
}) {
  const gt = useGT();
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [saving, setSaving] = useState(false);
  const initial = (meta.author.trim().charAt(0) || "?").toUpperCase();
  const cleanModel = formatSharedModelLabel(meta.model);
  const label = meta.isAssistant
    ? cleanModel
      ? `${meta.author}'s agent · ${cleanModel}`
      : `${meta.author}'s agent`
    : meta.author;
  const formattedTime =
    meta.at && Number.isFinite(meta.at)
      ? new Date(meta.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
      : null;
  const canEditOrDelete = Boolean(meta.entry && meta.isSelf && !meta.isAssistant);

  const handleCopy = () => {
    if (!meta.text) return;
    void navigator.clipboard?.writeText(meta.text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  const handleSaveEdit = async () => {
    if (!meta.entry || saving) return;
    const trimmed = draftText.trim();
    if (!trimmed || trimmed === meta.entry.text) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      await roomRequest({
        action: "write",
        entry: { ...meta.entry, text: trimmed, editedAt: Date.now() },
      });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!meta.entry || saving) return;
    const api = readLocalApi();
    const confirmed = api
      ? await api.dialogs.confirm(gt`Delete this message for everyone?`, {
          variant: "destructive",
        })
      : window.confirm(gt`Delete this message for everyone?`);
    if (!confirmed) return;
    setSaving(true);
    try {
      await roomRequest({
        action: "write",
        entry: { ...meta.entry, deleted: true, editedAt: Date.now() },
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={`flex max-w-full flex-col gap-1 ${meta.isSelf && !meta.isAssistant ? "items-end" : "items-start"} ${className}`}
      data-group-message-attribution={meta.isAssistant ? "agent" : "user"}
    >
      {meta.attachments?.length ? (
        <div className="flex max-w-full flex-wrap gap-1">
          {meta.attachments.map((file) => (
            <button
              key={file.id}
              type="button"
              onClick={() =>
                void roomRequest({
                  action: "download",
                  room: meta.room,
                  file: file.id,
                }).catch(() => undefined)
              }
              aria-label={gt`Download ${{ name: file.name }}`}
              className="inline-flex max-w-56 items-center gap-1 rounded-full border border-border/70 bg-muted/40 px-2 py-0.5 text-2xs text-foreground hover:bg-accent"
            >
              <DownloadIcon className="size-3 shrink-0 text-muted-foreground" />
              <span className="truncate">{file.name}</span>
            </button>
          ))}
        </div>
      ) : null}
      {editing ? (
        <div className="flex w-full max-w-md items-center gap-1.5">
          <Input
            value={draftText}
            disabled={saving}
            onChange={(e) => setDraftText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleSaveEdit();
              } else if (e.key === "Escape") {
                setEditing(false);
              }
            }}
            className="h-7 text-xs"
          />
          <Button
            size="xs"
            disabled={saving || !draftText.trim()}
            onClick={() => void handleSaveEdit()}
          >
            {saving ? gt`Saving…` : gt`Save`}
          </Button>
          <Button size="xs" variant="ghost" disabled={saving} onClick={() => setEditing(false)}>
            {gt`Cancel`}
          </Button>
        </div>
      ) : null}
      <div className="inline-flex max-w-full flex-wrap items-center gap-1.5 text-2xs leading-none">
        {meta.isAssistant ? (
          <span
            aria-hidden="true"
            className="relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-[5px] border"
            style={{
              borderColor: `color-mix(in srgb, ${meta.colorHex} 50%, var(--border))`,
              backgroundColor: `color-mix(in srgb, ${meta.colorHex} 16%, transparent)`,
              color: `color-mix(in srgb, ${meta.colorHex} 75%, var(--foreground))`,
            }}
          >
            <SparklesIcon className="size-2.5" />
            <span
              className="absolute -right-1 -bottom-1 inline-flex size-2.5 items-center justify-center rounded-full text-[7px] font-bold text-white ring-1 ring-background"
              style={{ backgroundColor: `color-mix(in srgb, ${meta.colorHex} 82%, black)` }}
            >
              {initial}
            </span>
          </span>
        ) : (
          <span
            aria-hidden="true"
            className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs font-semibold text-white"
            style={{ backgroundColor: `color-mix(in srgb, ${meta.colorHex} 78%, black)` }}
          >
            {initial}
          </span>
        )}
        <span
          className="min-w-0 max-w-52 truncate font-medium"
          style={{ color: `color-mix(in srgb, ${meta.colorHex} 45%, var(--foreground))` }}
          title={meta.model || undefined}
        >
          {meta.isAssistant ? `${meta.author}'s AI` : label}
        </span>
        {meta.isAssistant && cleanModel ? (
          <span
            className="max-w-36 truncate rounded-md border px-1.5 py-0.5 font-mono text-3xs leading-none text-muted-foreground"
            style={{
              borderColor: `color-mix(in srgb, ${meta.colorHex} 32%, var(--border))`,
              backgroundColor: `color-mix(in srgb, ${meta.colorHex} 8%, transparent)`,
            }}
            title={meta.model}
          >
            {cleanModel}
          </span>
        ) : null}
        {!meta.isAssistant && meta.entry?.kind === "message"
          ? (() => {
              const quoted = parseQuotedComment(meta.text ?? "");
              if (!quoted) {
                return (
                  <span className="rounded-md border border-border/70 bg-muted/40 px-1.5 py-0.5 text-3xs leading-none text-muted-foreground">
                    {gt`Note`}
                  </span>
                );
              }
              const snippet =
                quoted.quote.length > 42 ? `${quoted.quote.slice(0, 41)}…` : quoted.quote;
              const bucket =
                meta.colorHex === "var(--primary)" ? "primary" : String(meta.colorIndex);
              return (
                <button
                  type="button"
                  data-testid="shared-comment-jump-button"
                  onClick={() =>
                    void jumpToCommentQuote(quoted.quote, meta.entry?.id, bucket, meta.colorHex)
                  }
                  style={{
                    borderColor: `color-mix(in srgb, ${meta.colorHex} 42%, transparent)`,
                    backgroundColor: `color-mix(in srgb, ${meta.colorHex} 14%, transparent)`,
                    color: `color-mix(in srgb, ${meta.colorHex} 72%, var(--foreground))`,
                  }}
                  className="inline-flex max-w-52 cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-3xs leading-none font-medium transition-opacity hover:opacity-85"
                  title={gt`Jump to highlighted passage`}
                >
                  <span className="truncate">“{snippet}”</span>
                  <ArrowUpRightIcon aria-hidden className="size-2.5 shrink-0" />
                </button>
              );
            })()
          : null}
        {meta.streaming ? (
          <span className="text-3xs font-medium text-primary">{gt`Streaming…`}</span>
        ) : null}
        {meta.editedAt ? (
          <span className="text-3xs text-muted-foreground/80">{gt`(edited)`}</span>
        ) : null}
        {formattedTime ? (
          <span className="text-3xs text-muted-foreground/75">{formattedTime}</span>
        ) : null}
        {meta.entry && meta.text ? (
          <button
            type="button"
            aria-label={gt`Copy message`}
            title={gt`Copy message`}
            onClick={handleCopy}
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
          >
            {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
          </button>
        ) : null}
        {canEditOrDelete ? (
          <>
            <button
              type="button"
              aria-label={gt`Edit message`}
              title={gt`Edit message`}
              onClick={() => {
                setDraftText(meta.entry?.text ?? "");
                setEditing(true);
              }}
              className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
            >
              <PencilIcon className="size-3" />
            </button>
            <button
              type="button"
              aria-label={gt`Delete message`}
              title={gt`Delete message`}
              disabled={saving}
              onClick={() => void handleDelete()}
              className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-accent hover:text-destructive disabled:opacity-50"
            >
              {saving ? <Spinner size="xs" /> : <Trash2Icon className="size-3" />}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

export function useGroupTimeline(local: readonly TimelineEntry[]) {
  const group = useContext(GroupContext);
  if (!group) return local;
  const extra: TimelineEntry[] = group.rows
    .filter((row) => !row.deleted)
    .map((row) => {
      const createdAt = new Date(Math.abs(row.at) <= 8640000000000000 ? row.at : 0).toISOString();
      const id = MessageId.make("shared-" + row.id);
      return {
        kind: "message",
        id,
        createdAt,
        message: {
          id,
          createdAt,
          updatedAt: createdAt,
          streaming: Boolean(row.streaming),
          runId: null,
          role: row.kind === "reply" ? "assistant" : "user",
          text: row.text,
        },
      };
    });
  if (!extra.length) return local;
  const merged: TimelineEntry[] = [];
  let i = 0;
  for (const entry of local) {
    while (i < extra.length && extra[i]!.createdAt <= entry.createdAt) merged.push(extra[i++]!);
    merged.push(entry);
  }
  return merged.concat(extra.slice(i));
}

function update(room: string, chat: string, id: string, change: Partial<Transfer> | null) {
  const { memberships } = useRooms.getState();
  const member = memberships[room];
  if (!member) return;
  const pending = member.pending?.[chat] ?? [];
  const next = pending.flatMap((t) =>
    t.question !== id ? [t] : change ? [{ ...t, ...change }] : [],
  );
  saveRooms({
    memberships: {
      ...memberships,
      [room]: { ...member, pending: { ...member.pending, [chat]: next } },
    },
  });
}

const sending = new Set<string>();
export function GroupTransfers({ env }: { env: EnvironmentId }) {
  const s = useRooms();
  return (
    <>
      {Object.entries(s.memberships).flatMap(([room, m]) =>
        s.ignored.includes(room) || !s.entries.some((e) => e.id === room && e.kind === "invite")
          ? []
          : Object.entries(m.pending ?? {}).flatMap(([chat, items]) => {
              const thread = m.groupThreads?.[chat];
              return thread
                ? items.map((turn) => (
                    <Publish
                      key={turn.question}
                      env={env}
                      thread={thread}
                      room={room}
                      chat={chat}
                      turn={turn}
                    />
                  ))
                : [];
            }),
      )}
    </>
  );
}

function Publish({
  env,
  thread,
  room,
  chat,
  turn,
}: {
  env: EnvironmentId;
  thread: ThreadId;
  room: string;
  chat: string;
  turn: Transfer;
}) {
  const gt = useGT();
  const [failed, setFailed] = useState(false);
  const state = useEnvironmentThread(env, thread);
  const projection = Option.getOrNull(state.data);
  const run = projection?.runs.find((r) => r.userMessageId === turn.question);
  const final =
    run?.status === "completed"
      ? projection?.visibleTurnItems.findLast((row) => {
          const item = row.item;
          return (
            item?.type === "assistant_message" &&
            item.runId === run.id &&
            !item.streaming &&
            !item.delivery &&
            (!item.phase || item.phase === "final_answer")
          );
        })?.item
      : null;
  const answer =
    final?.type === "assistant_message"
      ? projection?.messages.find((m) => m.id === final.messageId && !m.streaming)?.text
      : undefined;
  const streamingItem =
    turn.posted && run?.status === "running"
      ? projection?.visibleTurnItems.findLast((row) => {
          const item = row.item;
          return (
            item?.type === "assistant_message" &&
            item.runId === run.id &&
            item.streaming &&
            !item.delivery &&
            (!item.phase || item.phase === "final_answer")
          );
        })?.item
      : null;
  const liveStreamingText =
    streamingItem?.type === "assistant_message"
      ? projection?.messages.find((m) => m.id === streamingItem.messageId)?.text
      : undefined;
  const lastStreamAtRef = useRef(0);
  const lastStreamTextRef = useRef("");
  const streamInFlightRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stream throttled live agent reply drafts to Drive so collaborators watch responses in near real-time
  useEffect(() => {
    if (
      failed ||
      !turn.posted ||
      answer ||
      !liveStreamingText ||
      liveStreamingText.length > 200000 ||
      liveStreamingText === lastStreamTextRef.current ||
      streamInFlightRef.current ||
      sending.has(turn.question)
    ) {
      return;
    }
    const elapsed = Date.now() - lastStreamAtRef.current;
    const wait = Math.max(0, 1200 - elapsed);
    const timer = window.setTimeout(() => {
      if (streamInFlightRef.current || sending.has(turn.question)) return;
      streamInFlightRef.current = true;
      lastStreamAtRef.current = Date.now();
      lastStreamTextRef.current = liveStreamingText;
      const rs = useRooms.getState();
      const color = resolveParticipantColorIndex(rs.colors, room, rs.participantId);
      const draftEntry: RoomEntry = {
        room,
        chat,
        id: turn.reply,
        kind: "reply",
        streaming: true,
        author: turn.author,
        ...(rs.driveEmail ? { email: rs.driveEmail } : {}),
        participant: rs.participantId,
        color,
        at: Date.now(),
        model: run?.modelSelection.model ?? turn.model,
        text: liveStreamingText,
      };
      void roomRequest({ action: "write", entry: draftEntry })
        .catch(() => undefined)
        .finally(() => {
          streamInFlightRef.current = false;
        });
    }, wait);
    return () => window.clearTimeout(timer);
  }, [failed, turn, answer, liveStreamingText, room, chat, run]);

  const text = turn.posted ? answer : turn.prompt;
  const done = run && ["failed", "cancelled", "interrupted", "rolled_back"].includes(run.status);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- flush only turns explicitly submitted through the shared composer to the desktop transport
  useEffect(() => {
    if (failed || sending.has(turn.question) || state.status !== "live") return;
    if (turn.posted && (done || (run?.status === "completed" && !final))) {
      update(room, chat, turn.question, null);
      return;
    }
    if (!text) return;
    if (text.length > 200000) return;
    sending.add(turn.question);
    const sendTurn = async () => {
      let attachments = turn.posted
        ? undefined
        : (turn.attachments ?? completedUploads.get(turn.question));
      if (turn.posted && useRooms.getState().driveEmail) {
        const results = await roomRequest({ action: "publishOutputs", room, turn: turn.question });
        attachments = results.attachments;
      }
      if (!turn.posted && !attachments) {
        const queuedFiles = pendingFiles.get(turn.question);
        if (queuedFiles?.length) {
          attachments = await uploadTurnFiles(room, queuedFiles);
          completedUploads.set(turn.question, attachments);
          pendingFiles.delete(turn.question);
        }
      }
      const rs = useRooms.getState();
      const color = resolveParticipantColorIndex(rs.colors, room, rs.participantId);
      const entry: RoomEntry = {
        room,
        chat,
        id: turn.posted ? turn.reply : turn.question,
        kind: turn.posted ? "reply" : "question",
        ...(turn.posted ? { streaming: false } : {}),
        ...(!turn.posted && turn.newChatTitle
          ? { chats: [{ id: chat, title: turn.newChatTitle, history: "" }] }
          : {}),
        author: turn.author,
        ...(rs.driveEmail ? { email: rs.driveEmail } : {}),
        participant: rs.participantId,
        color,
        at: turn.posted ? Date.now() : turn.at,
        model: turn.posted ? (run?.modelSelection.model ?? turn.model) : turn.model,
        text,
        ...(attachments?.length ? { attachments: attachments.slice(0, 20) } : {}),
      };
      await roomRequest({ action: "write", entry });
      // Auto-title generic "New chat" / "General" shared chats from the first user prompt.
      if (!turn.posted && !turn.newChatTitle) {
        const invite = useRooms
          .getState()
          .entries.find((e) => e.kind === "invite" && e.id === room);
        const currentTitle = invite?.chats?.find((c) => c.id === chat)?.title ?? "";
        if (/^(new chat|general)$/i.test(currentTitle.trim())) {
          const autoTitle = deriveSharedChatAutoTitle(text);
          if (autoTitle) void renameSharedChat(room, chat, autoTitle).catch(() => undefined);
        }
      }
      if (turn.posted) completedUploads.delete(turn.question);
      // A fast local reply may already be complete when publishing the prompt wakes React.
      sending.delete(turn.question);
      update(
        room,
        chat,
        turn.question,
        turn.posted
          ? null
          : {
              posted: true,
              prompt: "",
              ...(attachments?.length ? { attachments: attachments.slice(0, 20) } : {}),
            },
      );
    };
    void sendTurn().catch(() => {
      sending.delete(turn.question);
      setFailed(true);
    });
  }, [turn, text, room, chat, failed, done, state.status, run, final]);
  return failed || (text && text.length > 200000) ? (
    <div role="alert" className="p-2 text-xs">
      {text && text.length > 200000
        ? gt`Too long to share automatically.`
        : gt`Shared chat sync failed.`}
      <Button size="xs" variant="ghost" onClick={() => setFailed(false)}>{gt`Retry sync`}</Button>
      <Button
        size="xs"
        variant="ghost"
        onClick={() => update(room, chat, turn.question, null)}
      >{gt`Keep local`}</Button>
    </div>
  ) : null;
}

export function queueGroupTurn(
  room: string,
  chat: string,
  thread: ThreadId,
  question: string,
  prompt: string,
  model: string,
  files: readonly File[] = [],
  newChatTitle?: string,
) {
  const { memberships, name, driveEmail, ignored } = useRooms.getState();
  const m = memberships[room];
  if (!m || (!newChatTitle && m.groupThreads?.[chat] !== thread) || ignored.includes(room)) return;
  if (files.length > 0) {
    pendingFiles.set(question, files);
  }
  const reply = randomUUID();
  const turn: Transfer = {
    question,
    reply,
    author: resolveDisplayName(name, driveEmail) || "Member",
    model,
    prompt,
    ...(newChatTitle ? { newChatTitle } : {}),
    at: Date.now(),
  };
  saveRooms({
    memberships: {
      ...memberships,
      [room]: {
        ...m,
        ...(newChatTitle ? { groupThreads: { ...m.groupThreads, [chat]: thread } } : {}),
        own: { ...m.own, [chat]: [...(m.own?.[chat] ?? []), question, reply] },
        pending: { ...m.pending, [chat]: [...(m.pending?.[chat] ?? []), turn] },
      },
    },
  });
}
