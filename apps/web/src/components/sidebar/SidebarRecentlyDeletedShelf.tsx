import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { ChevronDownIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { useClientSettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { readLocalApi } from "../../localApi";
import { useSideChatAccent } from "../chat/sideChatAccent";
import {
  formatTrashRemaining,
  readExpiredTrashedThreads,
  removeThreadFromTrash,
  restoreThreadFromTrash,
  useAllTrashedThreads,
  type TrashedThreadEntry,
} from "../chat/sideChatTrashStore";
import { toastManager } from "../ui/toast";

export function SidebarRecentlyDeletedShelf() {
  const gt = useGT();
  const accent = useSideChatAccent();
  const trashed = useAllTrashedThreads();
  const confirmThreadDelete = useClientSettings((s) => s.confirmThreadDelete);
  const { deleteThread } = useThreadActions();
  const [expanded, setExpanded] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [emptying, setEmptying] = useState(false);

  const nowMs = Date.now();
  const activeEntries = trashed.filter((entry) => entry.expiresAtMs > nowMs);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-purges threads whose 30-day Recently deleted window has expired
  useEffect(() => {
    const expired = readExpiredTrashedThreads();
    for (const entry of expired) {
      const target = scopeThreadRef(entry.environmentId, entry.threadId);
      void deleteThread(target).then((result) => {
        if (result._tag === "Success") {
          removeThreadFromTrash(entry.environmentId, entry.threadId);
        }
      });
    }
  }, [deleteThread]);

  if (activeEntries.length === 0) return null;

  const permanentlyDelete = async (entry: TrashedThreadEntry) => {
    const key = scopedThreadKey({ environmentId: entry.environmentId, threadId: entry.threadId });
    if (busyKey !== null || emptying) return;
    const api = readLocalApi();
    if (confirmThreadDelete && api) {
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(
          [
            entry.parentThreadId !== null
              ? gt`Permanently delete side chat "${{ title: entry.title }}"?`
              : gt`Permanently delete thread "${{ title: entry.title }}"?`,
            gt`This cannot be undone.`,
          ].join("\n"),
          { variant: "destructive" },
        ),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) return;
    }
    setBusyKey(key);
    const result = await deleteThread(scopeThreadRef(entry.environmentId, entry.threadId));
    setBusyKey(null);
    if (result._tag === "Success") {
      removeThreadFromTrash(entry.environmentId, entry.threadId);
      toastManager.add({
        type: "success",
        title:
          entry.parentThreadId !== null
            ? gt`Side chat permanently deleted`
            : gt`Thread permanently deleted`,
      });
    } else {
      toastManager.add({
        type: "error",
        title: gt`Could not delete thread`,
      });
    }
  };

  const emptyAll = async () => {
    if (activeEntries.length === 0 || busyKey !== null || emptying) return;
    const api = readLocalApi();
    if (api) {
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(
          [
            activeEntries.length === 1
              ? gt`Permanently delete 1 recently deleted chat?`
              : gt`Permanently delete all ${{ count: activeEntries.length }} recently deleted chats?`,
            gt`This cannot be undone.`,
          ].join("\n"),
          { variant: "destructive" },
        ),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) return;
    }
    setEmptying(true);
    let failedCount = 0;
    for (const entry of activeEntries) {
      const result = await deleteThread(scopeThreadRef(entry.environmentId, entry.threadId));
      if (result._tag === "Success") {
        removeThreadFromTrash(entry.environmentId, entry.threadId);
      } else {
        failedCount += 1;
      }
    }
    setEmptying(false);
    if (failedCount > 0) {
      toastManager.add({
        type: "error",
        title: gt`Could not delete ${{ count: failedCount }} chat(s)`,
      });
    } else {
      toastManager.add({ type: "success", title: gt`Recently deleted emptied` });
    }
  };

  return (
    <div className="mt-1 border-t border-sidebar-border/60 px-2 pt-1 pb-1">
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-foreground"
        >
          <Trash2Icon aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{gt`Recently deleted`}</span>
          <span className="shrink-0 tabular-nums text-[10px]">({activeEntries.length})</span>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "ml-auto size-3.5 shrink-0 transition-transform",
              !expanded && "-rotate-90",
            )}
          />
        </button>
        {expanded ? (
          <button
            type="button"
            disabled={emptying || busyKey !== null}
            onClick={() => void emptyAll()}
            className="shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50"
          >
            {gt`Empty`}
          </button>
        ) : null}
      </div>
      {expanded ? (
        <ul className="mt-0.5 max-h-48 space-y-0.5 overflow-y-auto">
          {activeEntries.map((entry) => {
            const key = scopedThreadKey({
              environmentId: entry.environmentId,
              threadId: entry.threadId,
            });
            const isSideChat = entry.parentThreadId !== null;
            return (
              <li
                key={key}
                className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-sidebar-accent/50"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-sidebar-foreground/80">
                    {entry.title}
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] tabular-nums">
                    <span>{formatTrashRemaining(entry.expiresAtMs, nowMs)}</span>
                    {isSideChat ? (
                      <span className={cn("font-medium", accent.text)}>{gt`Side chat`}</span>
                    ) : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={emptying || busyKey === key}
                    onClick={() => restoreThreadFromTrash(entry.environmentId, entry.threadId)}
                    className="cursor-pointer rounded border border-border/70 px-1.5 py-0.5 text-[10px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
                  >
                    {gt`Restore`}
                  </button>
                  <button
                    type="button"
                    disabled={emptying || busyKey !== null}
                    aria-label={gt`Permanently delete ${{ title: entry.title }}`}
                    onClick={() => void permanentlyDelete(entry)}
                    className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-destructive/80 hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                  >
                    <Trash2Icon aria-hidden className="size-3" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
