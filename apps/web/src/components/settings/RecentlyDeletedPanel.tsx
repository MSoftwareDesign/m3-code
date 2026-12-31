import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { RotateCcwIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";

import { useThreadActions } from "../../hooks/useThreadActions";
import { readLocalApi } from "../../localApi";
import {
  formatTrashRemaining,
  readExpiredTrashedThreads,
  removeThreadFromTrash,
  restoreThreadFromTrash,
  useAllTrashedThreads,
  type TrashedThreadEntry,
} from "../chat/sideChatTrashStore";
import { PageEmptyState, PageEmptyTile, PageEmptyTiles } from "../PageEmptyState";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Headless helper mounted in the sidebar so expired 30-day trash auto-purges without visual clutter. */
export function RecentlyDeletedAutoPurge() {
  const { deleteThread } = useThreadActions();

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

  return null;
}

export function RecentlyDeletedPanel() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const trashedEntries = useAllTrashedThreads();
  const { deleteThread } = useThreadActions();
  const [query, setQuery] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);

  const nowMs = Date.now();
  const search = query.trim().toLocaleLowerCase();
  const activeEntries = trashedEntries.filter(
    (entry) =>
      entry.expiresAtMs > nowMs &&
      (search === "" || entry.title.toLocaleLowerCase().includes(search)),
  );
  const mainChats = activeEntries.filter((entry) => entry.parentThreadId === null);
  const sideChats = activeEntries.filter((entry) => entry.parentThreadId !== null);

  const permanentlyDeleteEntries = async (
    entries: readonly TrashedThreadEntry[],
    confirmMessage: string,
  ) => {
    if (entries.length === 0 || bulkBusy) return;
    const api = readLocalApi();
    if (api) {
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(confirmMessage, { variant: "destructive" }),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) return;
    }
    setBulkBusy(true);
    let failedCount = 0;
    try {
      for (const entry of entries) {
        const res = await deleteThread(scopeThreadRef(entry.environmentId, entry.threadId));
        if (res._tag === "Success") {
          removeThreadFromTrash(entry.environmentId, entry.threadId);
        } else {
          failedCount += 1;
        }
      }
      if (failedCount > 0) {
        toastManager.add({
          type: "error",
          title: gt`Could not permanently delete ${{ count: failedCount }} item(s)`,
        });
      } else {
        toastManager.add({
          type: "success",
          title:
            entries.length === 1
              ? gt`Permanently deleted chat`
              : gt`Permanently deleted ${{ count: entries.length }} chats`,
        });
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const renderEntryRow = (entry: TrashedThreadEntry) => (
    <SettingsRow
      key={`trash:${entry.environmentId}:${entry.threadId}`}
      title={entry.title}
      description={gt`${formatTrashRemaining(entry.expiresAtMs, nowMs)} left before permanent deletion`}
      control={
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={bulkBusy}
            onClick={() => {
              restoreThreadFromTrash(entry.environmentId, entry.threadId);
              toastManager.add({
                type: "success",
                title: gt`Restored "${{ title: entry.title }}"`,
              });
            }}
          >
            {gt`Restore`}
          </Button>
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                variant="destructive-outline"
                size="icon-sm"
                aria-label={gt`Permanently delete ${{ title: entry.title }}`}
                disabled={bulkBusy}
                onClick={() =>
                  void permanentlyDeleteEntries(
                    [entry],
                    gt`Permanently delete "${{ title: entry.title }}"? This cannot be undone.`,
                  )
                }
              />
            }
            label={gt`Delete permanently`}
          >
            <Trash2Icon className="size-3.5" />
          </SharedTooltipTrigger>
        </div>
      }
    />
  );

  const empty = activeEntries.length === 0;

  return (
    <SettingsPageContainer className={empty ? "min-h-full" : ""}>
      <div className="flex items-center gap-2">
        <Input
          type="search"
          aria-label={gt`Search recently deleted`}
          placeholder={gt`Search recently deleted chats`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="flex-1"
        />
        {activeEntries.length > 0 ? (
          <Button
            type="button"
            variant="destructive-outline"
            size="sm"
            disabled={bulkBusy}
            onClick={() =>
              void permanentlyDeleteEntries(
                activeEntries,
                gt`Permanently delete all ${{ count: activeEntries.length }} recently deleted chats? This cannot be undone.`,
              )
            }
          >
            <Trash2Icon className="size-3.5" aria-hidden />
            {gt`Empty trash (${{ count: activeEntries.length }})`}
          </Button>
        ) : null}
      </div>

      {empty && search ? (
        <p className="text-sm text-muted-foreground">{gt`No results`}</p>
      ) : empty ? (
        <SettingsSection
          id={searchableSetting("recently-deleted").id}
          title={searchableSetting("recently-deleted").title}
          hideTitle
          variant="plain"
          className="flex flex-1 flex-col justify-center pt-20"
        >
          <PageEmptyState
            icon={<Trash2Icon />}
            title={gt`Recently deleted is empty`}
            description={gt`Deleted chats and side chats stay here for 30 days so you can restore them anytime before permanent removal.`}
          >
            <PageEmptyTiles>
              <PageEmptyTile
                icon={<RotateCcwIcon />}
                title={gt`30-day recovery`}
                description={gt`Restore deleted chats back to your sidebar with one click.`}
              />
              <PageEmptyTile
                icon={<Trash2Icon />}
                title={gt`Automatic cleanup`}
                description={gt`Expired items clear out automatically after 30 days.`}
              />
            </PageEmptyTiles>
          </PageEmptyState>
        </SettingsSection>
      ) : (
        <>
          {mainChats.length > 0 ? (
            <SettingsSection
              id={searchableSetting("recently-deleted").id}
              title={gt`Chats (${{ count: mainChats.length }})`}
              description={gt`Deleted chats stay recoverable for 30 days before permanent removal.`}
              icon={<Trash2Icon aria-hidden className="size-4 text-destructive" />}
              headerAction={
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="xs"
                  disabled={bulkBusy}
                  onClick={() =>
                    void permanentlyDeleteEntries(
                      mainChats,
                      gt`Permanently delete all ${{ count: mainChats.length }} recently deleted chats? This cannot be undone.`,
                    )
                  }
                >
                  {gt`Delete all`}
                </Button>
              }
            >
              {mainChats.map(renderEntryRow)}
            </SettingsSection>
          ) : null}
          {sideChats.length > 0 ? (
            <SettingsSection
              id={mainChats.length === 0 ? searchableSetting("recently-deleted").id : undefined}
              title={gt`Side chats (${{ count: sideChats.length }})`}
              description={gt`Deleted side chats return to their parent conversation when restored.`}
              headerAction={
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="xs"
                  disabled={bulkBusy}
                  onClick={() =>
                    void permanentlyDeleteEntries(
                      sideChats,
                      gt`Permanently delete all ${{ count: sideChats.length }} recently deleted side chats? This cannot be undone.`,
                    )
                  }
                >
                  {gt`Delete all`}
                </Button>
              }
            >
              {sideChats.map(renderEntryRow)}
            </SettingsSection>
          ) : null}
        </>
      )}
    </SettingsPageContainer>
  );
}
