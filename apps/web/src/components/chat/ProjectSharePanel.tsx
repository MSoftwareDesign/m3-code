import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef, ProjectId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useState } from "react";
import { usePrivateThreadsStore, useSyncPrivateThreads } from "~/privateThreadsStore";
import { useThreadShellsForProjectRefs } from "~/state/entities";
import { maxProjectChats, projectInvite } from "../guest/projectInvite";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

export function ProjectSharePanel({
  threadRef,
  projectId,
  busy,
  setBusy,
  create,
  stop,
  copy,
  copied,
}: {
  threadRef: ScopedThreadRef;
  projectId: ProjectId;
  busy: boolean;
  setBusy: (value: boolean) => void;
  create: (id: ThreadId) => Promise<string | null>;
  stop: (id: ThreadId) => Promise<boolean>;
  copy: (url: string) => void;
  copied: boolean;
}) {
  const gt = useGT();
  useSyncPrivateThreads();
  const privacy = usePrivateThreadsStore();
  const chats = useThreadShellsForProjectRefs([
    scopeProjectRef(threadRef.environmentId, projectId),
  ]).filter(
    (chat) =>
      chat.projectId === projectId &&
      chat.environmentId === threadRef.environmentId &&
      !chat.archivedAt &&
      !chat.deletedAt &&
      chat.lineage.relationshipToParent !== "subagent" &&
      !privacy.privateThreadIds.has(chat.id),
  );
  const [selected, setSelected] = useState<ThreadId[]>([]);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const now = Date.parse(useNowMinute() + "Z");
  const available = chats.filter(
    (chat) =>
      chat.guestAccess !== undefined &&
      (!chat.guestAccess || Date.parse(chat.guestAccess.expiresAt) <= now),
  );
  const ids = available.filter((chat) => selected.includes(chat.id)).map((chat) => chat.id);
  const generate = async () => {
    if (busy || !ids.length) return;
    setBusy(true);
    setError("");
    setUrl(null);
    const links: string[] = [];
    try {
      for (const id of ids) {
        const current = usePrivateThreadsStore.getState();
        if (!current.synced || current.privateThreadIds.has(id) || current.pendingThreadIds.has(id))
          continue;
        const link = await create(id);
        if (link) links.push(link);
      }
    } catch {
      setError(gt`Sharing was interrupted. Review the selected chats.`);
    }
    const result = projectInvite(links);
    setUrl(result);
    if (!result || links.length !== ids.length)
      setError(
        result
          ? gt`Only ${{ included: links.length }} of ${{ selectedCount: ids.length }} chats were included. Check the sharing status below.`
          : gt`Could not build the link. Check Guest links and Connect, then stop any partial shares before retrying.`,
      );
    setSelected([]);
    setBusy(false);
  };
  return (
    <div className="space-y-3 rounded-lg border bg-muted/20 p-3 text-xs">
      <p className="leading-relaxed">{gt`One guest, one browser, 24 hours. They can read the full history and new replies in selected chats. You approve their messages and use your provider allowance.`}</p>
      <p className="text-muted-foreground">{gt`Private and future chats stay out. Moving a chat out ends its project access. Individual links stay separate.`}</p>
      {url ? (
        <div className="flex min-w-0 gap-2">
          <Input
            aria-label={gt`Project link`}
            className="min-w-0 flex-1"
            readOnly
            value={url}
            onFocus={(e) => e.currentTarget.select()}
          />
          <Button size="sm" onClick={() => copy(url)}>
            {copied ? gt`Copied` : gt`Copy link`}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <div className="max-h-52 divide-y overflow-auto rounded-lg border bg-background/50">
        {chats.map((chat) => {
          const access = chat.guestAccess;
          const active = access && Date.parse(access.expiresAt) > now;
          return (
            <div key={chat.id} className="flex items-center gap-2 px-3 py-2">
              <label className="flex min-w-0 flex-1 items-center gap-2">
                <input
                  type="checkbox"
                  disabled={
                    busy ||
                    !!active ||
                    access === undefined ||
                    !privacy.synced ||
                    (!ids.includes(chat.id) && ids.length >= maxProjectChats)
                  }
                  checked={ids.includes(chat.id)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? [...ids, chat.id] : ids.filter((id) => id !== chat.id),
                    )
                  }
                />
                <span className="truncate">{chat.title}</span>
              </label>
              {active && access.scope === "project" ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      if (!(await stop(chat.id))) setError(gt`Could not stop sharing. Try again.`);
                      else setUrl(null);
                    } catch {
                      setError(gt`Could not stop sharing. Try again.`);
                    }
                    setBusy(false);
                  }}
                >{gt`Stop sharing`}</Button>
              ) : active ? (
                gt`Individual link`
              ) : access === undefined ? (
                gt`Update host`
              ) : null}
            </div>
          );
        })}
        {!chats.length ? <p className="p-3">{gt`No eligible chats in this project.`}</p> : null}
      </div>
      {!privacy.synced ? (
        <p role="status">{gt`Waiting for private chat settings before sharing.`}</p>
      ) : null}
      <Button size="sm" disabled={!ids.length || busy || !privacy.synced} onClick={generate}>
        {busy
          ? gt`Updating…`
          : gt`Create project link · ${{ selectedCount: ids.length }} of ${{ maxProjectChats }}`}
      </Button>
    </div>
  );
}
