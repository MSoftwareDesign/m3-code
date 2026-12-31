import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { ContextMenuSource } from "@t3tools/contracts";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { m as resolveMessage } from "~/i18n/messages";
import { settingsScopeEnvironmentLabels } from "./settingsScopeAxis";
import { Spinner } from "~/components/ui/spinner";
import { ArchiveIcon, ArchiveX, CheckCheckIcon, Trash2Icon } from "lucide-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useSettingsScope } from "./SettingsScopeContext";
import { useThreadActions } from "../../hooks/useThreadActions";
import {
  formatTrashRemaining,
  removeThreadFromTrash,
  restoreThreadFromTrash,
  useAllTrashedThreads,
  type TrashedThreadEntry,
} from "../chat/sideChatTrashStore";
import { readLocalApi } from "../../localApi";
import { useArchivedThreadSnapshots } from "../../lib/archivedThreadsState";
import { useRooms, archiveShared, invites, roomSideChats } from "../rooms/rooms";
import { useProjectRemoval } from "./useProjectRemoval";
import { useProjectGroupUpdate } from "../../hooks/useProjectGroupUpdate";
import { Input } from "../ui/input";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { PageEmptyState, PageEmptyTile, PageEmptyTiles } from "../PageEmptyState";
import { ProjectFavicon } from "../ProjectFavicon";

import { msg, T, useGT, useMessages, Var } from "gt-react";
import { type ReactNode, useRef, useState } from "react";
import { observeIntersection } from "~/lib/observeIntersection";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const ARCHIVE_ACTIONS = [
  {
    action: "unarchive",
    label: msg("Unarchive"),
    threadLabel: ({ title }: { title: string }) => msg`Unarchive ${{ title }}`,
    failureTitle: msg("Failed to unarchive thread"),
    Icon: ArchiveX,
  },
  {
    action: "delete",
    label: msg({ context: "verb, deletes a thread" })`Delete`,
    threadLabel: ({ title }: { title: string }) => msg`Delete ${{ title }}`,
    failureTitle: msg("Failed to delete thread"),
    Icon: Trash2Icon,
  },
] as const;
type ArchiveAction = (typeof ARCHIVE_ACTIONS)[number]["action"];

const ARCHIVED_ROW_CHUNK_SIZE = 50;
const ESTIMATED_ARCHIVED_ROW_PX = 67;

// Thousands of archived threads would mount at once, so each chunk of rows mounts only near the
// visible part of the settings scroller and otherwise keeps its last measured height.
function ArchivedThreadChunk(props: {
  readonly rowCount: number;
  readonly initiallyMounted: boolean;
  readonly renderRows: () => ReactNode;
}) {
  const { rowCount } = props;
  const [view, setView] = useState({
    near: props.initiallyMounted,
    rowHeight: ESTIMATED_ARCHIVED_ROW_PX,
  });
  return (
    <div
      ref={(node) => {
        if (!node) return;
        return observeIntersection(
          node,
          (entry) =>
            setView({
              near: entry.isIntersecting,
              rowHeight: entry.boundingClientRect.height / rowCount,
            }),
          { root: node.closest("[data-settings-page-scroll]"), rootMargin: "1200px 0px" },
        );
      }}
      className="*:not-first:border-t *:not-first:border-border/50"
      style={view.near ? undefined : { height: view.rowHeight * rowCount }}
    >
      {view.near ? props.renderRows() : null}
    </div>
  );
}

export function ArchivedThreadsPanel() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const { scope, groups: projectGroups, environments } = useSettingsScope();
  const { unarchiveThread, confirmAndDeleteThread, deleteThread } = useThreadActions();
  const trashedEntries = useAllTrashedThreads();
  const [bulkBusy, setBulkBusy] = useState(false);
  const pendingActionsRef = useRef(new Set<string>());
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const {
    snapshots: archivedSnapshots,
    error: archiveError,
    isLoading: isLoadingArchive,
    refresh: refreshArchivedThreads,
  } = useArchivedThreadSnapshots(scope.environmentIds);

  const { groups: archivedGroups, hasMultipleEnvironments } = (() => {
    const selectedProjectKeys =
      scope.kind === "project" || scope.kind === "checkout"
        ? new Set(scope.members.map((member) => `${member.environmentId}:${member.id}`))
        : null;
    const projectsByEnvironmentAndId = new Map(
      archivedSnapshots.flatMap(({ environmentId, snapshot }) =>
        snapshot.projects
          .filter(
            (project) =>
              selectedProjectKeys === null ||
              selectedProjectKeys.has(`${environmentId}:${project.id}`),
          )
          .map(
            (project) => [`${environmentId}:${project.id}`, { ...project, environmentId }] as const,
          ),
      ),
    );
    const environmentLabels = new Map(
      environments.map((environment) => {
        const { primary, secondary } = settingsScopeEnvironmentLabels(environment, environments);
        return [environment.environmentId, secondary ? `${primary} (${secondary})` : primary];
      }),
    );
    const threads = archivedSnapshots.flatMap(({ environmentId, snapshot }) =>
      snapshot.threads.map((thread) => ({
        ...presentThreadShell(environmentId, thread),
        environmentLabel: environmentLabels.get(environmentId) ?? environmentId,
      })),
    );
    const hasMultipleEnvironments =
      new Set(
        threads
          .filter((thread) =>
            projectsByEnvironmentAndId.has(`${thread.environmentId}:${thread.projectId}`),
          )
          .map((thread) => thread.environmentId),
      ).size > 1;
    const logicalGroupsByProjectKey = new Map(
      projectGroups.flatMap((group) =>
        group.memberProjectRefs.map(
          (member) => [`${member.environmentId}:${member.projectId}`, group] as const,
        ),
      ),
    );

    const archivedProjects = Array.from(projectsByEnvironmentAndId.values());
    const groups = new Map<
      string,
      {
        readonly project: (typeof archivedProjects)[number];
        readonly title: string;
        readonly threads: Array<(typeof threads)[number]>;
      }
    >();
    for (const project of archivedProjects) {
      const projectThreads: Array<(typeof threads)[number]> = [];
      for (const thread of threads) {
        if (thread.projectId === project.id && thread.environmentId === project.environmentId) {
          projectThreads.push(thread);
        }
      }
      if (projectThreads.length > 0) {
        const physicalProjectKey = `${project.environmentId}:${project.id}` as const;
        const logicalGroup = hasMultipleEnvironments
          ? logicalGroupsByProjectKey.get(physicalProjectKey)
          : undefined;
        const groupKey = logicalGroup?.projectKey ?? physicalProjectKey;
        const group = groups.get(groupKey);
        if (group) {
          group.threads.push(...projectThreads);
        } else {
          groups.set(groupKey, {
            project,
            title: logicalGroup?.displayName ?? project.title,
            threads: projectThreads,
          });
        }
      }
    }
    const sortedGroups = [];
    let firstRow = 0;
    for (const [key, group] of groups) {
      sortedGroups.push({
        ...group,
        key,
        firstRow,
        threads: group.threads.toSorted((left, right) => {
          const leftKey = left.archivedAt ?? left.createdAt;
          const rightKey = right.archivedAt ?? right.createdAt;
          return rightKey.localeCompare(leftKey) || right.id.localeCompare(left.id);
        }),
      });
      firstRow += group.threads.length;
    }
    return { groups: sortedGroups, hasMultipleEnvironments };
  })();

  type ArchivedThread = (typeof archivedGroups)[number]["threads"][number];

  const reportFailure = (result: AtomCommandResult<unknown, unknown> | null, title: string) => {
    if (result?._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, resolveMessage) ?? error.message)
            : gt`An error occurred.`,
      }),
    );
  };

  const handleThreadAction = async (action: ArchiveAction, thread: ArchivedThread) => {
    const target = scopeThreadRef(thread.environmentId, thread.id);
    const key = scopedThreadKey(target);
    // Context menus can outlive their render, so checks and cleanup use the live set.
    const pending = pendingActionsRef.current;
    if (pending.has(key)) return;
    pending.add(key);
    setPendingKeys(new Set(pending));
    const result = await settlePromise(async () => {
      const result = await (action === "unarchive"
        ? unarchiveThread(target)
        : confirmAndDeleteThread(target, thread.title));
      if (result._tag === "Success") refreshArchivedThreads();
      return result;
    }).finally(() => {
      pending.delete(key);
      setPendingKeys(new Set(pending));
    });
    reportFailure(
      result._tag === "Failure" ? result : result.value,
      m(ARCHIVE_ACTIONS.find((entry) => entry.action === action)!.failureTitle),
    );
  };

  const handleContextMenu = async (
    thread: ArchivedThread,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => {
    const pending = pendingActionsRef.current;
    if (pending.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)))) return;
    const result = await settlePromise(async () => {
      const clicked = await readLocalApi()?.contextMenu.show(
        ARCHIVE_ACTIONS.map(({ action, label }) => ({
          id: action,
          label: m(label),
          destructive: action === "delete",
        })),
        position,
        source,
      );
      if (clicked === "unarchive" || clicked === "delete")
        await handleThreadAction(clicked, thread);
    });
    reportFailure(result, gt`Archived thread action failed`);
  };

  const renderRow = (thread: ArchivedThread) => {
    const threadKey = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    return (
      <SettingsRow
        key={`${thread.environmentId}:${thread.id}`}
        className="rounded-none"
        onContextMenu={(event) => {
          event.preventDefault();
          void handleContextMenu(
            thread,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
        title={thread.title}
        description={
          <span className={hasMultipleEnvironments ? "block truncate" : undefined}>
            {hasMultipleEnvironments ? `${thread.environmentLabel} · ` : null}
            <T>
              Archived{" "}
              <Var>
                <RelativeTime timestamp={thread.archivedAt ?? thread.createdAt} />
              </Var>
              {" \u00b7 Created "}
              <Var>
                <RelativeTime timestamp={thread.createdAt} />
              </Var>
            </T>
          </span>
        }
        control={
          <div className="flex shrink-0 items-center gap-2">
            {ARCHIVE_ACTIONS.map(({ action, label, threadLabel, Icon }) => (
              <SharedTooltipTrigger
                key={action}
                render={
                  <Button
                    type="button"
                    variant={action === "delete" ? "destructive-outline" : "outline"}
                    size="icon-sm"
                    aria-label={m(threadLabel({ title: thread.title }))}
                    disabled={pendingKeys.has(threadKey)}
                    onClick={() => void handleThreadAction(action, thread)}
                  />
                }
                label={m(label)}
              >
                <Icon className="size-3.5" />
              </SharedTooltipTrigger>
            ))}
          </div>
        }
      />
    );
  };

  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase();
  const matches = (title: string) => title.toLocaleLowerCase().includes(search);
  const { updateProjectGroup, canOrganizeProjectGroup } = useProjectGroupUpdate();
  const remove = useProjectRemoval();
  const projects = projectGroups.filter(
    (group) =>
      group.archived &&
      matches(group.displayName) &&
      group.memberProjects.some((member) => scope.environmentIds.includes(member.environmentId)) &&
      ((scope.kind !== "project" && scope.kind !== "checkout") ||
        scope.members.some((member) =>
          group.memberProjects.some(
            (p) => p.environmentId === member.environmentId && p.id === member.id,
          ),
        )),
  );
  const results = search
    ? archivedGroups
        .map((group) =>
          matches(group.title)
            ? group
            : { ...group, threads: group.threads.filter((thread) => matches(thread.title)) },
        )
        .filter((group) => group.threads.length)
    : archivedGroups;
  const rooms = useRooms();
  const archivedShares = invites(rooms).flatMap((room) => {
    const project = rooms.memberships[room.id]?.project;
    if (
      !project ||
      ((scope.kind === "project" || scope.kind === "checkout") &&
        !scope.members.some((m) => m.id === project))
    )
      return [];
    return [
      ...(room.chats ?? []),
      ...roomSideChats(rooms, room.id).map((e) => ({ id: e.id, title: e.text })),
    ].flatMap((chat) => {
      const key = room.id + ":" + chat.id;
      return rooms.archived.includes(key) && (matches(room.text) || matches(chat.title))
        ? [{ key, title: chat.title, project: room.text }]
        : [];
    });
  });
  const filteredTrash = trashedEntries.filter(
    (entry) =>
      scope.environmentIds.includes(entry.environmentId) && (search === "" || matches(entry.title)),
  );
  const totalArchivedThreads = results.reduce((sum, g) => sum + g.threads.length, 0);
  const totalDeletableCount = totalArchivedThreads + filteredTrash.length;

  const deleteThreadsConfirmed = async (
    targets: ReadonlyArray<{
      readonly environmentId: (typeof results)[number]["threads"][number]["environmentId"];
      readonly id: (typeof results)[number]["threads"][number]["id"];
    }>,
    message: string,
  ) => {
    const api = readLocalApi();
    if (!api || targets.length === 0 || bulkBusy) return;
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(message, { variant: "destructive" }),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    setBulkBusy(true);
    try {
      for (const target of targets) {
        await deleteThread(scopeThreadRef(target.environmentId, target.id));
      }
      refreshArchivedThreads();
      toastManager.add({
        type: "success",
        title: gt`Deleted ${{ count: targets.length }} chats`,
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const permanentlyDeleteTrashEntries = async (
    entries: readonly TrashedThreadEntry[],
    confirmMessage?: string,
  ) => {
    if (entries.length === 0 || bulkBusy) return;
    if (confirmMessage) {
      const api = readLocalApi();
      if (!api) return;
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(confirmMessage, { variant: "destructive" }),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) return;
    }
    setBulkBusy(true);
    try {
      for (const entry of entries) {
        const res = await deleteThread(scopeThreadRef(entry.environmentId, entry.threadId));
        if (res._tag === "Success") {
          removeThreadFromTrash(entry.environmentId, entry.threadId);
        }
      }
      toastManager.add({
        type: "success",
        title:
          entries.length === 1
            ? gt`Permanently deleted chat`
            : gt`Permanently deleted ${{ count: entries.length }} chats`,
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleGlobalDeleteAll = async () => {
    const api = readLocalApi();
    if (!api || totalDeletableCount === 0 || bulkBusy) return;
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(
        gt`Permanently delete all ${{ count: totalDeletableCount }} archived and recently deleted chats? This cannot be undone.`,
        { variant: "destructive" },
      ),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    setBulkBusy(true);
    try {
      for (const group of results) {
        for (const thread of group.threads) {
          await deleteThread(scopeThreadRef(thread.environmentId, thread.id));
        }
      }
      for (const entry of filteredTrash) {
        const res = await deleteThread(scopeThreadRef(entry.environmentId, entry.threadId));
        if (res._tag === "Success") {
          removeThreadFromTrash(entry.environmentId, entry.threadId);
        }
      }
      refreshArchivedThreads();
      toastManager.add({
        type: "success",
        title: gt`Deleted all archived and recently deleted chats`,
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const empty =
    !archivedShares.length &&
    !results.length &&
    !projects.length &&
    !filteredTrash.length &&
    !isLoadingArchive &&
    !archiveError;
  return (
    <SettingsPageContainer className={empty ? "min-h-full" : ""}>
      <div className="flex items-center gap-2">
        <Input
          type="search"
          aria-label={gt`Search archive`}
          placeholder={gt`Search archive & recently deleted`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="flex-1"
        />
        {totalDeletableCount > 0 ? (
          <Button
            type="button"
            variant="destructive-outline"
            size="sm"
            disabled={bulkBusy}
            onClick={() => void handleGlobalDeleteAll()}
          >
            <Trash2Icon className="size-3.5" aria-hidden />
            {gt`Delete all (${{ count: totalDeletableCount }})`}
          </Button>
        ) : null}
      </div>
      {filteredTrash.length > 0 ? (
        <SettingsSection
          title={gt`Recently deleted (${{ count: filteredTrash.length }})`}
          description={gt`Deleted chats stay recoverable for 30 days before permanent removal.`}
          icon={<Trash2Icon aria-hidden className="size-4 text-destructive" />}
          headerAction={
            <Button
              type="button"
              variant="destructive-outline"
              size="xs"
              disabled={bulkBusy}
              onClick={() =>
                void permanentlyDeleteTrashEntries(
                  filteredTrash,
                  gt`Permanently delete all ${{ count: filteredTrash.length }} recently deleted chats? This cannot be undone.`,
                )
              }
            >
              {gt`Empty trash`}
            </Button>
          }
        >
          {filteredTrash.map((entry) => (
            <SettingsRow
              key={`trash:${entry.environmentId}:${entry.threadId}`}
              title={entry.title}
              description={gt`${formatTrashRemaining(entry.expiresAtMs)} left before permanent deletion`}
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
                          void permanentlyDeleteTrashEntries(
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
          ))}
        </SettingsSection>
      ) : null}
      {archivedShares.length ? (
        <SettingsSection title={gt`Shared`}>
          {archivedShares.map((item) => (
            <SettingsRow
              key={item.key}
              title={item.title}
              description={item.project}
              control={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => archiveShared([item.key], false)}
                >{gt`Unarchive`}</Button>
              }
            />
          ))}
        </SettingsSection>
      ) : null}
      {projects.length ? (
        <SettingsSection title={gt`Projects`}>
          {projects.map((group) => (
            <SettingsRow
              key={group.projectKey}
              title={group.displayName}
              control={
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!canOrganizeProjectGroup(group.memberProjects)}
                    onClick={() =>
                      void updateProjectGroup(
                        group.memberProjects,
                        { archived: false },
                        gt`Failed to unarchive project`,
                      )
                    }
                  >{gt`Unarchive`}</Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={gt`Delete ${{ title: group.displayName }}`}
                    disabled={!canOrganizeProjectGroup(group.memberProjects)}
                    onClick={() => void remove(group)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              }
            />
          ))}
        </SettingsSection>
      ) : null}
      {empty && search ? (
        <p className="text-sm text-muted-foreground">{gt`No results`}</p>
      ) : empty ? (
        <SettingsSection
          id={searchableSetting("archive").id}
          title={searchableSetting("archive").title}
          hideTitle
          variant="plain"
          className="flex flex-1 flex-col justify-center pt-20"
        >
          <PageEmptyState
            icon={<ArchiveIcon />}
            title={gt`No archived threads`}
            description={gt`Threads you archive stay here and can be restored at any time.`}
          >
            <PageEmptyTiles>
              <PageEmptyTile
                icon={<ArchiveIcon />}
                title={gt`Archive a thread`}
                description={gt`From its menu in the sidebar.`}
              />
              <PageEmptyTile
                icon={<CheckCheckIcon />}
                title={gt`Settled threads`}
                description={gt`Cleared from Settled.`}
              />
            </PageEmptyTiles>
          </PageEmptyState>
        </SettingsSection>
      ) : !results.length && !isLoadingArchive && !archiveError ? null : results.length === 0 ? (
        <SettingsSection
          id={isLoadingArchive ? undefined : searchableSetting("archive").id}
          title={searchableSetting("archive").title}
        >
          <SettingsRow
            title={
              <span className="inline-flex items-center gap-2">
                {isLoadingArchive ? (
                  <Spinner size="sm" tone="muted" />
                ) : (
                  <ArchiveIcon className="size-3.5 text-muted-foreground" />
                )}
                {isLoadingArchive
                  ? gt`Loading archived threads`
                  : gt`Could not load archived threads`}
              </span>
            }
            description={isLoadingArchive ? gt`Checking connected environments.` : archiveError}
          />
        </SettingsSection>
      ) : (
        results.map(({ key, project, title, firstRow, threads: projectThreads }, index) => (
          <SettingsSection
            key={key}
            id={index === 0 ? searchableSetting("archive").id : undefined}
            title={title}
            icon={<ProjectFavicon project={project} />}
            headerAction={
              projectThreads.length > 0 ? (
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="xs"
                  disabled={bulkBusy}
                  onClick={() =>
                    void deleteThreadsConfirmed(
                      projectThreads,
                      gt`Permanently delete all ${{ count: projectThreads.length }} archived chats in "${{ title }}"? This cannot be undone.`,
                    )
                  }
                >
                  {gt`Delete all`}
                </Button>
              ) : null
            }
          >
            {Array.from(
              { length: Math.ceil(projectThreads.length / ARCHIVED_ROW_CHUNK_SIZE) },
              (_, chunkIndex) => {
                const start = chunkIndex * ARCHIVED_ROW_CHUNK_SIZE;
                const rows = projectThreads.slice(start, start + ARCHIVED_ROW_CHUNK_SIZE);
                return (
                  <ArchivedThreadChunk
                    key={chunkIndex}
                    rowCount={rows.length}
                    initiallyMounted={firstRow + start < ARCHIVED_ROW_CHUNK_SIZE}
                    renderRows={() => rows.map(renderRow)}
                  />
                );
              },
            )}
          </SettingsSection>
        ))
      )}
    </SettingsPageContainer>
  );
}
