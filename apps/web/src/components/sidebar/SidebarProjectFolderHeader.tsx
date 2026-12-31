import { SharedBadge } from "../rooms/SharedRooms";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import type { ContextMenuSource } from "@t3tools/contracts";
import {
  CheckIcon,
  ChevronDownIcon,
  FolderClosedIcon,
  FolderOpenIcon,
  PencilIcon,
  PlusIcon,
} from "lucide-react";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  memo,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { contextMenuSourceOf } from "../../contextMenuSource";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const FOLDER_DOT_CLASS_NAME = {
  attention: "bg-warning",
  failed: "bg-error",
  unread: "bg-success",
  working: "bg-info",
} as const;

const FOLDER_DOT_LABEL = {
  attention: msg({ context: "project folder status, read after its name" })`, needs you`,
  failed: msg({ context: "project folder status, read after its name" })`, failed`,
  unread: msg({ context: "project folder status, read after its name" })`, done`,
  working: msg({ context: "project folder status, read after its name" })`, working`,
} as const;

/** The folder's sidebar tree row; its thread rows name it as their parent. */
export function sidebarFolderRowId(projectKey: string) {
  return `folder:${projectKey}`;
}

export function isLeftHalfClick(
  event: Pick<ReactMouseEvent<HTMLElement>, "detail" | "clientX" | "currentTarget">,
) {
  if (event.detail <= 0) return false;
  const rect = event.currentTarget.getBoundingClientRect();
  return rect.width > 0 && event.clientX >= rect.left && event.clientX < rect.left + rect.width / 2;
}

export function FolderRenameInput(props: {
  title: string;
  ariaLabel: string;
  onTitleChange: (title: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  // Enter and Escape blur the input as it unmounts; that blur must not commit again.
  const settledRef = useRef(false);
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      settledRef.current = true;
      props.onCommit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      settledRef.current = true;
      props.onCancel();
    }
  };
  return (
    <input
      autoFocus
      value={props.title}
      dir="auto"
      aria-label={props.ariaLabel}
      onChange={(event) => props.onTitleChange(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={handleKeyDown}
      onBlur={() => {
        if (!settledRef.current) props.onCommit();
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      className="min-w-0 flex-1 rounded-sm bg-card px-1 text-sm font-medium text-card-foreground outline-none ring-1 ring-inset ring-input focus:ring-foreground"
    />
  );
}

/**
 * A project folder in the boring sidebar. It reads like a shelf header: a trailing
 * count and chevron, with the count only while closed and a status dot whenever hidden
 * threads need you.
 */
export const SidebarProjectFolderHeader = memo(function SidebarProjectFolderHeader(props: {
  group: SidebarProjectSnapshot;
  label?: string | undefined;
  collapsed: boolean;
  hiddenThreads: readonly EnvironmentThreadShell[];
  isRenaming?: boolean | undefined;
  isDragging?: boolean | undefined;
  renamingTitle?: string | undefined;
  selected?: boolean;
  selectionMode?: boolean;
  onToggle: (
    group: SidebarProjectSnapshot,
    event?: Pick<ReactMouseEvent, "shiftKey" | "metaKey" | "ctrlKey">,
  ) => void;
  onNewThread: (group: SidebarProjectSnapshot) => void;
  onPointerDown?: (group: SidebarProjectSnapshot, event: ReactPointerEvent<HTMLElement>) => void;
  onContextMenu: (
    group: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  onStartRename?: ((group: SidebarProjectSnapshot) => void) | undefined;
  onRenameTitleChange?: ((title: string) => void) | undefined;
  onCommitRename?: ((group: SidebarProjectSnapshot) => void) | undefined;
  onCancelRename?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { group, collapsed, hiddenThreads } = props;
  const label = props.label ?? group.displayName;
  const rowId = sidebarFolderRowId(group.projectKey);
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const hasHiddenThreads = hiddenThreads.length > 0;
  const dot = hasHiddenThreads
    ? resolveSidebarFolderDot(
        hiddenThreads.map((thread) => ({
          ...thread,
          lastVisitedAt: resolveThreadLastVisitedAt(
            thread.lastVisitedAt,
            localLastVisitedAtById[
              scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))
            ],
          ),
        })),
      )
    : null;
  const hasCount = collapsed && hiddenThreads.length > 0;
  const headerClassName =
    "m3-folder-header-glass flex h-[34px] w-full cursor-pointer items-center gap-2 rounded-lg px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[folder-dragging=true]:opacity-50 data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70";
  return (
    <li
      data-testid="sidebar-project-folder"
      className={cn(
        "group/project-folder relative mt-2 list-none first:mt-0",
        hasCount && "m3-folder-header-stacked mb-1",
      )}
    >
      {props.isRenaming ? (
        <div
          data-sidebar-row={rowId}
          data-project-folder={group.projectKey}
          className={headerClassName}
        >
          <ProjectFavicon
            project={group}
            fallbackProjects={groupIconFallbacks(group.memberProjects, group)}
            className="size-4 shrink-0"
          />
          <FolderRenameInput
            title={props.renamingTitle ?? ""}
            ariaLabel={gt`Folder name`}
            onTitleChange={(title) => props.onRenameTitleChange?.(title)}
            onCommit={() => props.onCommitRename?.(group)}
            onCancel={() => props.onCancelRename?.()}
          />
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              collapsed && "-rotate-90",
            )}
          />
        </div>
      ) : (
        <div
          role="button"
          tabIndex={0}
          data-sidebar-row={rowId}
          data-project-folder={group.projectKey}
          data-project-scratch={group.isScratch ? "true" : undefined}
          data-folder-dragging={props.isDragging ? "true" : undefined}
          aria-expanded={!collapsed}
          onPointerDown={(event) => {
            if ((event.target as HTMLElement).closest('[data-folder-rename-icon="true"]')) return;
            props.onPointerDown?.(group, event);
          }}
          aria-pressed={props.selected || undefined}
          onClick={(event) => props.onToggle(group, event)}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              props.onToggle(group, event);
            }
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            props.onContextMenu(
              group,
              { x: event.clientX, y: event.clientY },
              contextMenuSourceOf(event),
            );
          }}
          className={cn(
            headerClassName,
            "relative overflow-hidden",
            !collapsed && "m3-folder-header-open",
            props.selected && "m3-active-chat-surface text-sidebar-foreground",
          )}
        >
          {props.selected ? (
            <span
              aria-hidden="true"
              className="m3-active-light-pipe pointer-events-none absolute start-1 top-1.5 bottom-1.5 w-[3px] rounded-full"
            />
          ) : null}
          {props.selectionMode && !group.isScratch ? (
            <span
              aria-hidden="true"
              data-testid="sidebar-folder-select-bubble"
              className={cn(
                "m3-select-bubble inline-flex size-4 shrink-0 items-center justify-center rounded-full",
                props.selected && "m3-select-bubble-checked",
              )}
            >
              {props.selected ? <CheckIcon className="size-2.5 stroke-[3]" /> : null}
            </span>
          ) : null}
          {props.onStartRename ? (
            <button
              type="button"
              data-folder-rename-icon="true"
              aria-label={gt`Rename ${{ name: label }}`}
              title={gt`Rename`}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                props.onStartRename?.(group);
              }}
              className="group/rename-ico relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground transition-colors hover:bg-primary/15 hover:text-primary"
            >
              <span className="inline-flex transition-all duration-150 group-hover/rename-ico:scale-75 group-hover/rename-ico:opacity-0">
                <ProjectFavicon
                  project={group}
                  fallbackProjects={groupIconFallbacks(group.memberProjects, group)}
                  className="size-4 shrink-0"
                />
              </span>
              <PencilIcon
                aria-hidden
                className="absolute size-3 scale-75 opacity-0 transition-all duration-150 group-hover/rename-ico:scale-100 group-hover/rename-ico:opacity-100"
              />
            </button>
          ) : (
            <ProjectFavicon
              project={group}
              fallbackProjects={groupIconFallbacks(group.memberProjects, group)}
              className="size-4 shrink-0"
            />
          )}
          <span
            className="min-w-0 flex-1 truncate text-sm font-medium text-sidebar-foreground/90"
            dir={textDirection(label)}
          >
            {label}
          </span>
          <SharedBadge project={group.id} />
          {dot ? (
            <span className={cn("size-1.5 shrink-0 rounded-full", FOLDER_DOT_CLASS_NAME[dot])}>
              <span className="sr-only">{m(FOLDER_DOT_LABEL[dot])}</span>
            </span>
          ) : null}
          {/* Widens to the new-thread button while it shows; empty, it also gives back its flex gap. */}
          <span
            className={cn(
              "flex min-w-0 shrink-0 justify-end group-hover/project-folder:min-w-4 group-has-[[data-sidebar-action-for]:focus]/project-folder:min-w-4 pointer-coarse:min-w-4",
              !hasCount &&
                "-ml-2.5 group-hover/project-folder:ml-0 group-has-[[data-sidebar-action-for]:focus]/project-folder:ml-0 pointer-coarse:ml-0",
            )}
          >
            {hasCount ? (
              <span className="text-xs tabular-nums text-sidebar-muted-foreground group-hover/project-folder:invisible group-has-[[data-sidebar-action-for]:focus]/project-folder:invisible pointer-coarse:invisible">
                {hiddenThreads.length}
              </span>
            ) : null}
          </span>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              collapsed && "-rotate-90",
            )}
          />
        </div>
      )}
      {/* Sits over the count, which hides on hover or focus, and left of the chevron. */}
      {!props.isRenaming ? (
        <span className="absolute inset-y-0 right-6 flex items-center opacity-0 focus-within:opacity-100 group-hover/project-folder:opacity-100 pointer-coarse:opacity-100">
          <SharedTooltipTrigger
            render={
              <Button
                data-sidebar-action-for={rowId}
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`New thread in ${{ project: label }}`}
                onClick={() => props.onNewThread(group)}
              />
            }
            label={
              <>
                <T>
                  New thread in <Var>{label}</Var>
                </T>
              </>
            }
          >
            <PlusIcon aria-hidden />
          </SharedTooltipTrigger>
        </span>
      ) : null}
    </li>
  );
});

export const SidebarArchiveFolderRow = memo(function SidebarArchiveFolderRow(props: {
  id: string;
  label: string;
  count: number;
  expanded: boolean;
  depth?: 1 | 2 | undefined;
  isRenaming?: boolean | undefined;
  renamingTitle?: string | undefined;
  onToggle: (id: string) => void;
  onStartRename: (id: string) => void;
  onRenameTitleChange: (title: string) => void;
  onCommitRename: (id: string) => void;
  onCancelRename: () => void;
}) {
  const gt = useGT();
  const FolderIcon = props.expanded ? FolderOpenIcon : FolderClosedIcon;
  const rowClassName =
    "flex h-7 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  return (
    <li
      data-archive-folder={props.id}
      className={cn("mt-0.5 list-none", props.depth === 2 ? "ps-5" : "ps-2.5")}
    >
      {props.isRenaming ? (
        <div className={rowClassName}>
          <FolderIcon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
          <FolderRenameInput
            title={props.renamingTitle ?? ""}
            ariaLabel={gt`Folder name`}
            onTitleChange={props.onRenameTitleChange}
            onCommit={() => props.onCommitRename(props.id)}
            onCancel={props.onCancelRename}
          />
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              !props.expanded && "-rotate-90",
            )}
          />
        </div>
      ) : (
        <div
          role="button"
          tabIndex={0}
          aria-expanded={props.expanded}
          className={rowClassName}
          onClick={() => props.onToggle(props.id)}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              props.onToggle(props.id);
            }
          }}
        >
          <button
            type="button"
            data-folder-rename-icon="true"
            aria-label={gt`Rename ${{ name: props.label }}`}
            title={gt`Rename`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              props.onStartRename(props.id);
            }}
            className="group/rename-ico relative -ml-1 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground transition-colors hover:bg-primary/15 hover:text-primary"
          >
            <FolderIcon
              aria-hidden
              className="size-3.5 transition-all duration-150 group-hover/rename-ico:scale-75 group-hover/rename-ico:opacity-0"
            />
            <PencilIcon
              aria-hidden
              className="absolute size-3 scale-75 opacity-0 transition-all duration-150 group-hover/rename-ico:scale-100 group-hover/rename-ico:opacity-100"
            />
          </button>
          <span
            className="min-w-0 flex-1 truncate text-sm font-medium text-sidebar-foreground/90"
            dir={textDirection(props.label)}
          >
            {props.label}
          </span>
          {!props.expanded && props.count > 0 ? (
            <span className="text-xs tabular-nums text-sidebar-muted-foreground">
              {props.count}
            </span>
          ) : null}
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              !props.expanded && "-rotate-90",
            )}
          />
        </div>
      )}
    </li>
  );
});
