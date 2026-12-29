import { createContext, useContext, useEffect, useState } from "react";
import { MessageId, type EnvironmentId, type ThreadId, type RoomEntry } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import { useEnvironmentThread } from "~/state/threads";
import type { TimelineEntry } from "~/session-logic";
import { randomUUID } from "~/lib/utils";
import { Button } from "../ui/button";
import {
  participantKey,
  resolveDisplayName,
  resolveParticipantColorIndex,
  resolveParticipantHex,
  roomRequest,
  saveRooms,
  useRooms,
} from "./rooms";

export type Transfer = {
  question: string;
  prompt: string;
  reply: string;
  author: string;
  model: string;
  at: number;
  posted?: boolean;
};
export type GroupMessageMeta = {
  readonly author: string;
  readonly model: string;
  readonly colorHex: string;
  readonly isSelf: boolean;
  readonly isAssistant: boolean;
};
type Group = {
  room: string;
  title: string;
  thread: ThreadId;
  env: EnvironmentId;
  rows: readonly RoomEntry[];
  context: string;
  sent: (id: string, text: string, model: string) => void;
};
export const GroupContext = createContext<Group | null>(null);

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
        author: entry.author,
        model: entry.model || fallbackModel,
        colorHex: resolveParticipantHex(colors, group.room, pKey, entry.color),
        isSelf,
        isAssistant: entry.kind === "reply" || role === "assistant",
      };
    }
  }
  const selfName = resolveDisplayName(name, driveEmail) || "You";
  return {
    author: selfName,
    model: fallbackModel,
    colorHex: resolveParticipantHex(colors, group.room, selfId),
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
  const initial = (meta.author.trim().charAt(0) || "?").toUpperCase();
  const label = meta.isAssistant
    ? meta.model
      ? `${meta.author}'s agent · ${meta.model}`
      : `${meta.author}'s agent`
    : meta.author;
  return (
    <div
      className={`inline-flex max-w-[min(100%,20rem)] items-center gap-1.5 text-2xs leading-none ${className}`}
      data-group-message-attribution={meta.isAssistant ? "agent" : "user"}
    >
      <span
        aria-hidden="true"
        className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs font-semibold text-white"
        style={{ backgroundColor: meta.colorHex }}
      >
        {initial}
      </span>
      <span className="min-w-0 truncate font-medium" style={{ color: meta.colorHex }}>
        {label}
      </span>
    </div>
  );
}

export function useGroupTimeline(local: readonly TimelineEntry[]) {
  const group = useContext(GroupContext);
  if (!group) return local;
  const extra: TimelineEntry[] = group.rows.map((row) => {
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
        streaming: false,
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
    if (text.length > 80000) return;
    sending.add(turn.question);
    const rs = useRooms.getState();
    const color = resolveParticipantColorIndex(rs.colors, room, rs.participantId);
    const entry: RoomEntry = {
      room,
      chat,
      id: turn.posted ? turn.reply : turn.question,
      kind: turn.posted ? "reply" : "question",
      author: turn.author,
      participant: rs.participantId,
      color,
      at: turn.posted ? Date.now() : turn.at,
      model: turn.posted ? (run?.modelSelection.model ?? turn.model) : turn.model,
      text,
    };
    void roomRequest({ action: "write", entry }).then(
      () => {
        sending.delete(turn.question);
        update(room, chat, turn.question, turn.posted ? null : { posted: true, prompt: "" });
      },
      () => {
        sending.delete(turn.question);
        setFailed(true);
      },
    );
  }, [turn, text, room, chat, failed, done, state.status, run, final]);
  return failed || (text && text.length > 80000) ? (
    <div role="alert" className="p-2 text-xs">
      {text && text.length > 80000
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
) {
  const { memberships, name, driveEmail, ignored } = useRooms.getState();
  const m = memberships[room];
  if (!m || m.groupThreads?.[chat] !== thread || ignored.includes(room)) return;
  const reply = randomUUID();
  const turn = {
    question,
    reply,
    author: resolveDisplayName(name, driveEmail) || "Member",
    model,
    prompt,
    at: Date.now(),
  };
  saveRooms({
    memberships: {
      ...memberships,
      [room]: {
        ...m,
        own: { ...m.own, [chat]: [...(m.own?.[chat] ?? []), question, reply] },
        pending: { ...m.pending, [chat]: [...(m.pending?.[chat] ?? []), turn] },
      },
    },
  });
}
