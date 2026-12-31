import { SharedRooms, SharedRows, SharedSearchResults } from "./rooms/SharedRooms";
import {
  openRooms,
  archiveShared,
  createEntry,
  roomRequest,
  searchSharedChats,
  useRooms,
  useGroupThreadIds,
  useSharedProjectIds,
  useSharedSourceThreadIds,
} from "./rooms/rooms";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { msg, T, useGT, useMessages, plural, part } from "gt-react";
import { m } from "../i18n/messages";
import { useSearchQueryHistoryStore } from "../searchQueryHistoryStore";
import { attachSidebarTree } from "../lib/sidebarTree";
import {
  EnvironmentId,
  ProjectIconOverride,
  type ProjectId,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import {
  dropThreadContext,
  endThreadContextDrag,
  moveThreadContextDrag as moveThreadContextDragGhost,
} from "./chat/threadContextDrag";
import { discardComposerDraft } from "../lib/discardComposerDraft";
import { requestCustomSnooze } from "./customSnoozeDialogStore";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import {
  DndContext,
  useSensor,
  useSensors,
  type AutoScrollOptions,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Modifier,
} from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  canSnooze,
  effectiveSnoozed,
  threadWokeAt,
} from "@t3tools/client-runtime/state/thread-settled";
import {
  asLaunchingThread,
  createInboxReturnTracker,
  inboxActiveOrder,
  isThreadWorking,
} from "@t3tools/client-runtime/state/thread-inbox";
import {
  deriveThreadListShelves,
  partitionThreadList,
  PROJECT_FOLDER_PREVIEW_COUNT,
  resolveOlderSettledScopes,
  searchThreadList,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import { activeSortKeys, sortSettledThreads } from "@t3tools/client-runtime/state/thread-sort";
import { threadGroups } from "@t3tools/client-runtime/state/thread-groups";
import {
  filterSearchableThreads,
  groupProjectIdsByEnvironment,
  nextShownOrder,
  threadSearchMatchKey,
  threadSearchSubject,
  type ShownOrder,
} from "@t3tools/client-runtime/state/thread-search";
import { foldSearchQuery, rankMessageMatches } from "@t3tools/shared/paletteSearch";
import { findForMessageMatch, openThreadFindOnQuery } from "./chat/threadFindStore";
import {
  threadRuntimeCanArchive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  parseScopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  type ContextMenuSource,
  type ScopedThreadRef,
  type ThreadGroup,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveListedAncestorThreadRef } from "@t3tools/client-runtime/state/threads";

import {
  ArchiveIcon,
  ListChecksIcon,
  ArrowUpDownIcon,
  CheckIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  FolderClosedIcon,
  FolderOpenIcon,
  PencilIcon,
  PlusIcon,
} from "lucide-react";
import { Gemini, OpenAI } from "./Icons";
import { openPersonalChat } from "./chat/personalChat";
import {
  moveThreadToTrash,
  restoreThreadFromTrash,
  useAllTrashedThreadKeys,
} from "./chat/sideChatTrashStore";
import { SidebarRecentlyDeletedShelf } from "./sidebar/SidebarRecentlyDeletedShelf";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { type AnyRouter, type HistoryState, useMatches, useRouter } from "@tanstack/react-router";

import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { isElectron } from "../env";
import {
  resolveShortcutCommand,
  shortcutLabelForCommand,
  threadJumpCommandForIndex,
  threadJumpIndexFromCommand,
  threadTraversalDirectionFromCommand,
} from "../keybindings";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { isMacPlatform } from "~/lib/utils";
import { readLocalApi } from "../localApi";
import { configuredHostedAppUrl } from "../hostedPairing";
import { useSidebarPendingFileDropStore } from "../sidebarPendingFileDropStore";
import { SidebarFolderDrop } from "./sidebar/SidebarFolderDrop";
import {
  buildProjectGroups,
  memberIconFallbacks,
  pickableProjectGroups,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  buildSidebarProjectPickerEntries,
  projectGroupsSpanEnvironments,
  resolveSidebarProjectScope,
  getSidebarProjectSettingsKey,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";
import { resolveProjectExpanded, useUiStateStore } from "../uiStateStore";
import {
  getThreadKeysToDeselectAfterDelete,
  useThreadSelectionStore,
} from "../threadSelectionStore";
import {
  canTurnThreadIntoProject,
  useAcknowledgeThreadWoke,
  useThreadActions,
} from "../hooks/useThreadActions";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useProjectGroupUpdate, useProjectPin } from "../hooks/useProjectGroupUpdate";
import { preservedProjectIconForRename } from "../projectIdentity";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import { registerAdvanceToNextThread } from "../advanceToNextThread";
import { registerSettleAndAdvance, registerSnoozeAndAdvance } from "../settleAndAdvance";
import { resolveThreadActionProjectRef, startNewThreadFromContext } from "../lib/chatThreadActions";
import { useClientSettings } from "../hooks/useSettings";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useNowMinute } from "../hooks/useNowMinute";
import {
  useEnvironmentIdentities,
  useConnectedEnvironmentIds,
  useEnvironmentMachines,
  usePrimaryEnvironmentId,
} from "../state/environments";
import {
  readThreadShell,
  useAllEnvironmentProjectSnapshotsReady,
  useDelegatedUnderParent,
  useProjects,
  useServerConfigs,
  useQuietThreadShells,
  readEnvironmentThreadGroupsEnabled,
} from "../state/entities";
import { environmentPresentations } from "../state/presentation";
import { primaryServerKeybindingsAtom } from "../state/server";
import { environmentProjects } from "../state/projects";
import { useProjectRemoval } from "./settings/useProjectRemoval";
import { projectEnvironment } from "../state/projects";
import { useAtomCommand } from "../state/use-atom-command";
import { Button } from "./ui/button";
import { threadEnvironment } from "../state/threads";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { useThreadSearch } from "../state/queries";
import { threadTriagePermitted, useOrchestrationCommand } from "../state/use-orchestration-command";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentsWithScope,
} from "../state/session";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { canShareWithGuestAtom } from "./chat/guestShareAvailability";
import { openGuestShareDialog } from "./chat/guestShareDialogState";
import { threadCanStartHandoff } from "@t3tools/client-runtime/state/peerLinks";
import { canMoveThreadWorkspace, openThreadWorkspaceDialog } from "../state/threadWorkspace";
import { openThreadHandoffDialog, readCanMoveThreads } from "../state/threadHandoff";
import {
  buildThreadRouteParams,
  resolveActiveThreadRouteRef,
  resolveThreadRouteTarget,
} from "../threadRoutes";
import type { SidebarThreadSummary } from "../types";
import { resolveSidebarRowLayout } from "./sidebar/sidebarRowLayout";
import { cn } from "~/lib/utils";
import {
  buildDraftActionMenuItems,
  buildGroupMenuItems,
  buildSidebarThreadMenuItems,
  canMarkLatestRunUnread,
  joinMenuGroups,
  isThreadTriageAction,
  threadActionRequiresOperate,
  type ThreadActionMenuId,
} from "./threadActionMenu.logic";
import { useChatTabsStore } from "../chatTabsStore";
import { closeThreadPopout, isThreadPoppedOut, threadPopoutsSupported } from "../threadPopoutStore";
import { popOutThread } from "../threadPopoutActions";
import {
  applySidebarThreadDrop,
  groupSidebarThreadsByProject,
  sidebarFolderExpansionKeys,
  buildBulkTitleRegenerationContextMenuItem,
  buildBulkUnpinContextMenuItem,
  deleteSelectedThreadEntries,
  isSidebarNestedLinkClick,
  isTrailingDoubleClick,
  orderItemsByPreferredIds,
  planSidebarGroupMove,
  threadGroupDestinations,
  planSidebarThreadDrop,
  resolveAdjacentThreadId,
  resolveSidebarSweepKeys,
  resolveSidebarDropTarget,
  resolveSidebarDropVerb,
  resolveSidebarReorderableThreadKeys,
  shouldCreateNewThreadInCurrentProject,
  resolveScopedNewThreadProjectRef,
  shouldNavigateAfterThreadPark,
  sidebarListItemId,
  sidebarThreadKeyAtY,
  useSnoozeWakeClock,
  threadShortcutContext,
  useThreadJumpHintsVisible,
  type SidebarListItem,
  type SidebarSection,
} from "./Sidebar.logic";
import {
  createSidebarCollisionDetection,
  createSidebarSortingStrategy,
  restrictBelowSidebarLabel,
  restrictCarriedRowsToScrollContent,
} from "./Sidebar.drag";
import { SidebarPointerSensor } from "./Sidebar.pointer";
import { createSidebarListMotion } from "./Sidebar.motion";
import { createSidebarShiftGuard } from "./Sidebar.shiftGuard";
import {
  pickSnoozePreset,
  resolveSnoozePresets,
  snoozeWakeLabel,
  type SnoozePreset,
} from "./Sidebar.snooze";
import { deriveProviderEntriesByEnvironment } from "../providerInstances";
import { useStableCallback } from "../hooks/useStableCallback";
import {
  resolveSidebarRouteReveal,
  type SidebarRouteReveal,
  useActiveRowReveal,
} from "./sidebar/routeReveal";
import { stackedThreadToast, toastManager } from "./ui/toast";
import { titleRegenerationToast } from "./threadTitleRegenerationToast";
import { copyThreadReference } from "../lib/copyThreadReference";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import { blockConfirmationShortcut, isInsideKeybindingCapture } from "../shortcuts/dispatcher";
import { SidebarContent, SidebarGroup, useSidebarMobile } from "./ui/sidebar";
import {
  joinableGroups,
  openThreadGroupDialog,
  ungrouped,
  useSetThreadGroups,
} from "./ThreadGroupDialog";
import {
  outlineGroupId,
  outlineSection,
  SidebarThreadGroup,
  useSidebarOutlines,
} from "./sidebar/SidebarThreadGroup";
import { SidebarChromeFooter, SidebarChromeHeader } from "./sidebar/SidebarChrome";
import { isSidebarUtilityPage } from "./sidebar/mainAppLocation";
import { onNavigationBlocked } from "../lib/navigationBlockers";
import { SidebarThreadHeader, SidebarHeaderIconButton } from "./sidebar/SidebarThreadHeader";
import { SidebarProjectScopeMenu } from "./sidebar/SidebarProjectScopeMenu";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "./ui/menu";
import {
  composerDraftHasUserContent,
  DraftId,
  useComposerDraftStore,
  usePromotingDraftThreadKeys,
} from "../composerDraftStore";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import {
  SidebarSearchResultRow,
  SortableThreadRow,
  type SidebarProviderEntry,
  type SidebarSweepAction,
} from "./sidebar/SidebarThreadRow";
import {
  draftTerminalLabel,
  SidebarDraftBlock,
  useDraftTerminalLabels,
  useSidebarDrafts,
} from "./sidebar/SidebarDraftBlock";
import {
  FolderRenameInput,
  isLeftHalfClick,
  SidebarArchiveFolderRow,
  SidebarProjectFolderHeader,
  sidebarFolderRowId,
} from "./sidebar/SidebarProjectFolderHeader";
import {
  clearDropEdgeAttribute,
  DEFAULT_SPECIAL_FOLDER_PLACEMENT,
  dedupeScratchProjectGroups,
  EMPTY_STRING_ARRAY,
  EMPTY_STRING_RECORD,
  EMPTY_THREAD_ORDER_RECORD,
  EMPTY_THREAD_SORT_RECORD,
  FOLDER_ORDER_SCHEMA,
  FOLDER_ORDER_STORAGE_KEY,
  FOLDER_SORT_MODE_STORAGE_KEY,
  FOLDER_THREAD_ORDER_SCHEMA,
  FOLDER_THREAD_ORDER_STORAGE_KEY,
  FOLDER_THREAD_SORT_SCHEMA,
  FOLDER_THREAD_SORT_STORAGE_KEY,
  isChatGptArchiveProject,
  isNoProjectScratch,
  orderFolderThreads,
  orderFoldersWithPinnedScratch,
  reorderKeysByPlacement,
  SidebarManualSortModeSchema,
  SPECIAL_FOLDER_PLACEMENT_SCHEMA,
  SPECIAL_FOLDER_PLACEMENT_STORAGE_KEY,
  startFolderPointerDrag,
  type SidebarManualSortMode,
  type SpecialArchivePlacement,
} from "./sidebar/sidebarFolderOrder";
import { ProjectFavicon } from "./ProjectFavicon";
import { ProjectIconPickerDialog } from "./settings/ProjectIconPickerDialog";
import { requestRevealOrReopenSettingsPopout } from "./SettingsPopoutWindow";
import chatGptArchiveFolders from "../data/chatGptArchiveFolders.json";
import {
  SidebarDragBoundary,
  SidebarSectionHeader,
  SidebarSectionPlaceholder,
} from "./sidebar/SidebarListMarkers";

declare module "@tanstack/react-router" {
  interface HistoryState {
    sidebarFileDropId?: string;
  }
}

let nextFileDropNavigationId = 0;

function sameSidebarProviderEntries(
  left: ReadonlyMap<string, SidebarProviderEntry>,
  right: ReadonlyMap<string, SidebarProviderEntry>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [instanceId, entry] of right) {
    const other = left.get(instanceId);
    if (
      other === undefined ||
      other.driverKind !== entry.driverKind ||
      other.enabled !== entry.enabled ||
      other.displayName !== entry.displayName ||
      other.accentColor !== entry.accentColor ||
      other.acpRegistryAgentId !== entry.acpRegistryAgentId ||
      other.acpRegistryIconUrl !== entry.acpRegistryIconUrl ||
      other.models !== entry.models
    ) {
      return false;
    }
  }
  return true;
}

// Resolve providers per environment because default instance ids collide across environments.
export const sidebarProviderEntriesAtom = Atom.make((get) => {
  const providersByEnvironment = get(environmentPresentations.providersByEnvironmentAtom);
  const derived = deriveProviderEntriesByEnvironment(
    [...get(environmentPresentations.serverConfigsAtom)].map(
      ([environmentId, config]) =>
        [environmentId, providersByEnvironment.get(environmentId) ?? [], config.settings] as const,
    ),
  );
  const previous = Option.getOrNull(
    get.self<ReadonlyMap<string, ReadonlyMap<string, SidebarProviderEntry>>>(),
  );
  const next = new Map<string, ReadonlyMap<string, SidebarProviderEntry>>();
  let changed = previous === null || previous.size !== derived.size;
  for (const [environmentId, entries] of derived) {
    const prior = previous?.get(environmentId);
    if (prior !== undefined && sameSidebarProviderEntries(prior, entries)) {
      next.set(environmentId, prior);
    } else {
      next.set(environmentId, entries);
      changed = true;
    }
  }
  return !changed && previous !== null ? previous : next;
}).pipe(Atom.withLabel("sidebar-provider-entries"));

// Most sidebar renders, such as each environment's reconnect, leave a row's props unchanged.
const MemoSortableThreadRow = memo(SortableThreadRow);

// A new strategy changes SortableContext's value, which re-renders every row. React Compiler can't
// memoize one built in the sidebar body from the derived drag order, but it memoizes one built here.
function SidebarSortableContext({
  children,
  items,
  enabled,
  settledOrder,
  settledExpanded,
  settledVisibleCount,
  routeThreadKey,
  snoozedThreadCount,
}: Required<
  Omit<Parameters<typeof createSidebarSortingStrategy>[0], "cardHeight" | "slimHeight">
> & {
  children: ReactNode;
}) {
  const strategy = createSidebarSortingStrategy({
    items,
    enabled,
    settledOrder,
    settledExpanded,
    settledVisibleCount,
    routeThreadKey,
    snoozedThreadCount,
  });
  return (
    <SortableContext items={items.map(sidebarListItemId)} strategy={strategy}>
      {children}
    </SortableContext>
  );
}

const EMPTY_PROVIDER_ENTRIES: ReadonlyMap<string, SidebarProviderEntry> = new Map();
const EMPTY_THREADS: readonly EnvironmentThreadShell[] = [];
const EMPTY_DRAFT_IDS: readonly DraftId[] = [];

const REVEAL_ROW_CLASS_NAME =
  "flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-sm text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground aria-disabled:cursor-default";
const SETTLED_SHELF_EXPANDED_KEY = "t3code:sidebar:settled-expanded";
const SNOOZED_SHELF_EXPANDED_KEY = "t3code:sidebar:snoozed-expanded";
const WORKING_SHELF_EXPANDED_KEY = "t3code:sidebar:working-expanded";
const INSTANT_FOLDER_LABEL_KEY = "m3:instant-folder";
const FOLDER_LABELS_STORAGE_KEY = "m3:sidebar:folder-labels";
const FOLDER_LABELS_SCHEMA = Schema.Record(Schema.String, Schema.String);
type FixedThreadShortcutAction = "thread-shortcut" | `thread-shortcut:${string}`;

function isFixedThreadShortcutAction(
  action: ThreadActionMenuId | FixedThreadShortcutAction,
): action is FixedThreadShortcutAction {
  return action === "thread-shortcut" || action.startsWith("thread-shortcut:");
}
const ARCHIVE_EXPANDED_STORAGE_KEY = "m3:sidebar:archive-folders-expanded";
const ARCHIVE_EXPANDED_SCHEMA = Schema.Record(Schema.String, Schema.Boolean);
const ARCHIVE_PREVIEW_COUNT = 25;

interface ChatGptArchiveSubfolder {
  readonly id: string;
  readonly name: string;
  readonly threadIds: readonly string[];
}

interface ChatGptArchiveFolder {
  readonly id: string;
  readonly name: string;
  readonly threadIds?: readonly string[];
  readonly subfolders?: readonly ChatGptArchiveSubfolder[];
}

const ARCHIVE_FOLDERS = chatGptArchiveFolders as readonly ChatGptArchiveFolder[];

const INSTANT_ICON_SCHEMA = Schema.NullOr(ProjectIconOverride);

const inboxReturns = createInboxReturnTracker();

type SidebarOptimisticDrop = {
  readonly key: string;
  readonly sourceSection: SidebarSection;
  readonly section: "pinned" | "active" | "settled";
  readonly occurredAt: string;
  readonly clearsSnooze: boolean;
  readonly order: readonly string[] | null;
  readonly keysAtDrop: ReadonlyMap<string, string | null>;
  readonly assignedKeys: ReadonlyMap<string, string>;
  /** Set when the drop moves the thread to another group (`to`), or out of its group. */
  readonly group?: { readonly from: string | null; readonly to: ThreadGroup | null };
};

interface SidebarThreadPartitionInput {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  /** Tasks linked environments run for a listed thread; they show under it. */
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, EnvironmentServerConfig>;
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
  readonly optimisticDrop: SidebarOptimisticDrop | null;
  readonly workingShelfEnabled: boolean;
  /** Boring mode: folders list active threads by the user's latest message. */
  readonly sortActiveBySend: boolean;
  // Snooze wakes, the queued-turn grace and the Working shelf's exit grace depend
  // on the clock, so the minute tick, the precise snooze-wake tick and the inbox
  // tracker's expiry version are inputs: a new key repartitions.
  readonly clockKey: string;
}

interface ImportedSidebarFolder {
  readonly projectId: string;
  readonly name: string;
  readonly expanded: boolean;
  readonly threadIds: readonly string[];
}

const importedSidebarFolders = JSON.parse(
  import.meta.env.VITE_T3_IMPORTED_SIDEBAR_LAYOUT || "[]",
) as readonly ImportedSidebarFolder[];
const importedSidebarFoldersByProject = new Map(
  importedSidebarFolders.map((folder) => [folder.projectId, folder]),
);
const importedSidebarProjectOrder = importedSidebarFolders.map((folder) => folder.projectId);

function importedLayoutForProject(group: SidebarProjectSnapshot) {
  return group.memberProjectRefs.length === 1
    ? importedSidebarFoldersByProject.get(group.memberProjectRefs[0]!.projectId)
    : undefined;
}

function scrollSidebarToTop(content: HTMLElement | null) {
  content?.closest("[data-slot=scroll-area-viewport]")?.scrollTo({ top: 0 });
}

function threadShellKey(thread: Pick<SidebarThreadSummary, "environmentId" | "id">): string {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

const NO_DRAGGED_ORDER: readonly string[] = [];
function resolveDraggedSettledOrder(
  drag: { readonly activeKey: string; readonly occurredAt: string },
  threadByKey: ReadonlyMap<string, EnvironmentThreadShell>,
  settledThreads: readonly EnvironmentThreadShell[],
) {
  const thread = threadByKey.get(drag.activeKey);
  if (thread === undefined) return NO_DRAGGED_ORDER;
  return sortSettledThreads([
    ...settledThreads.filter((candidate) => threadShellKey(candidate) !== drag.activeKey),
    applySidebarThreadDrop(thread, "settled", drag.occurredAt),
  ]).map(threadShellKey);
}

function routeThreadOnly(
  threads: readonly EnvironmentThreadShell[],
  routeThreadKey: string | null,
): readonly EnvironmentThreadShell[] {
  if (routeThreadKey === null) return EMPTY_THREADS;
  const routeThread = threads.find((thread) => threadShellKey(thread) === routeThreadKey);
  return routeThread === undefined ? EMPTY_THREADS : [routeThread];
}

// Separate hooks cache maps independently of later Sidebar hooks and preserve dnd-kit inputs.
function useSidebarThreads(input: {
  readonly projectScopeKey: string | null;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, EnvironmentServerConfig>;
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
  readonly optimisticDrop: SidebarOptimisticDrop | null;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly routeRowThreadKey: string | null;
  readonly departingThreadKey: string | null;
  // Set in boring mode: the project groups to fold active threads into, in order.
  readonly folderGroups: readonly SidebarProjectSnapshot[] | null;
  // Keeps folders with no active threads, so a project the user filtered to or pinned can start one.
  readonly keepEmptyFolders: (group: SidebarProjectSnapshot) => boolean;
  readonly folderLabelsByKey: Readonly<Record<string, string>>;
  readonly folderOrder: readonly string[];
  readonly folderSortMode: SidebarManualSortMode;
  readonly archivePlacement: SpecialArchivePlacement;
  readonly folderThreadOrder: Readonly<Record<string, readonly string[]>>;
  readonly folderThreadSort: Readonly<Record<string, SidebarManualSortMode>>;
}) {
  const {
    projectScopeKey,
    scopedProjectKeys,
    serverConfigs,
    connectedEnvironmentIds,
    optimisticDrop,
    threads,
    delegatedUnderParent,
    routeRowThreadKey,
    departingThreadKey,
    folderGroups,
    keepEmptyFolders: keepEmpty,
    folderLabelsByKey,
    folderOrder,
    folderSortMode,
    archivePlacement,
    folderThreadOrder,
    folderThreadSort,
  } = input;
  const shelfRouteThreadKey = routeRowThreadKey === departingThreadKey ? null : routeRowThreadKey;
  // Folders already separate the work, so boring mode has no Working shelf.
  const workingShelfEnabled =
    useClientSettings((s) => s.sidebarWorkingShelfEnabled) && folderGroups === null;
  const inboxReturnsVersion = useSyncExternalStore(
    inboxReturns.subscribe,
    inboxReturns.getSnapshot,
  );
  const nowMinute = useNowMinute();
  // Minute-quantized clocks would delay second-precise snooze wakes by up to a minute.
  const snoozeWakeClock = useSnoozeWakeClock(threads);
  const [settledShelfExpanded, setSettledShelfExpanded] = useLocalStorage(
    SETTLED_SHELF_EXPANDED_KEY,
    false,
    Schema.Boolean,
  );
  const [snoozedShelfExpanded, setSnoozedShelfExpanded] = useLocalStorage(
    SNOOZED_SHELF_EXPANDED_KEY,
    false,
    Schema.Boolean,
  );
  const [workingShelfExpanded, setWorkingShelfExpanded] = useLocalStorage(
    WORKING_SHELF_EXPANDED_KEY,
    false,
    Schema.Boolean,
  );
  // Shared with the old per-project sidebar, so folders keep their open state.
  const projectExpandedById = useUiStateStore((store) => store.projectExpandedById);
  const setProjectExpanded = useUiStateStore((store) => store.setProjectExpanded);
  const [showAllFolderKeys, setShowAllFolderKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [settledTail, setSettledTail] = useState({
    scopeKey: projectScopeKey,
    count: THREAD_LIST_SETTLED_INITIAL_COUNT,
  });
  if (settledTail.scopeKey !== projectScopeKey) {
    setSettledTail({ scopeKey: projectScopeKey, count: THREAD_LIST_SETTLED_INITIAL_COUNT });
  }
  const settledVisibleCount =
    settledTail.scopeKey === projectScopeKey
      ? settledTail.count
      : THREAD_LIST_SETTLED_INITIAL_COUNT;

  const partition = partitionSidebarThreads({
    threads,
    scopedProjectKeys,
    delegatedUnderParent,
    serverConfigs,
    connectedEnvironmentIds,
    optimisticDrop,
    workingShelfEnabled,
    // Keep active thread order persistent in folders so chats do not jump when messages arrive.
    sortActiveBySend: false,
    clockKey: `${nowMinute}:${snoozeWakeClock}:${inboxReturnsVersion}`,
  });

  const { pinnedThreads, activeThreads, workingThreads, snoozedThreads, settledThreads } =
    partition;
  // Older settled threads load in pages; the shelf lists them only as far as they are loaded.
  const olderSettledShelf = useOlderSettledShelf({
    scopes: resolveOlderSettledScopes({
      environmentIds: [...serverConfigs.keys()],
      scopedProjectKeys,
    }),
    expanded: settledShelfExpanded,
    visibleCount: settledVisibleCount,
  });
  const shelves = deriveThreadListShelves({
    workingThreads,
    snoozedThreads,
    settledThreads,
    workingShelfExpanded,
    snoozedShelfExpanded,
    settledShelfExpanded,
    workingRouteThreadKey: routeRowThreadKey,
    parkedRouteThreadKey: shelfRouteThreadKey,
    settledLimit: settledVisibleCount,
    isListedSettled: olderSettledShelf.isListed,
    unloadedSettledCount: olderSettledShelf.unloadedCount(partition.visibleThreads),
  });
  useOlderSettledShelfGrowth(olderSettledShelf, shelves.listedSettledThreads);
  const {
    settledCount,
    hiddenSettledCount,
    renderedSettledThreads,
    visibleSnoozedThreads,
    visibleWorkingThreads,
  } = shelves;
  const groupedProjectFolders =
    folderGroups === null
      ? null
      : groupSidebarThreadsByProject(
          importedSidebarProjectOrder.length === 0
            ? folderGroups
            : orderItemsByPreferredIds({
                items: folderGroups,
                preferredIds: importedSidebarProjectOrder,
                getId: (group) => importedLayoutForProject(group)?.projectId ?? group.projectKey,
              }),
          activeThreads,
          keepEmpty,
        );
  const dedupedProjectFolders = (() => {
    if (groupedProjectFolders === null) return null;
    const isNoProjectFolder = (entry: (typeof groupedProjectFolders)[number]) =>
      entry.group.isScratch === true ||
      entry.group.displayName.trim().toLowerCase() === "no project";
    const noProjectWithThreads = groupedProjectFolders.some(
      (entry) => isNoProjectFolder(entry) && entry.threads.length > 0,
    );
    if (!noProjectWithThreads) return groupedProjectFolders;
    // Hide any empty duplicate `No project` scratch folder (e.g. legacy `~/.t3/scratch` vs `~/.m3-code/scratch`).
    return groupedProjectFolders.filter(
      (entry) => !isNoProjectFolder(entry) || entry.threads.length > 0,
    );
  })();
  const folderActivityMs = new Map<string, number>();
  if (dedupedProjectFolders !== null) {
    for (const folder of dedupedProjectFolders) {
      let latest = 0;
      for (const thread of folder.threads) {
        const ms = Date.parse(
          thread.latestUserAuthoredMessageAt ?? thread.updatedAt ?? thread.createdAt,
        );
        if (Number.isFinite(ms) && ms > latest) latest = ms;
      }
      folderActivityMs.set(folder.group.projectKey, latest);
    }
  }
  const orderedFolderGroups =
    dedupedProjectFolders === null
      ? null
      : orderFoldersWithPinnedScratch({
          groups: dedupedProjectFolders.map((entry) => entry.group),
          mode: folderSortMode,
          preferredOrder: folderOrder,
          archivePlacement,
          getLabel: (group) =>
            group.displayName || importedLayoutForProject(group)?.name || group.projectKey,
          getActivityMs: (group) => folderActivityMs.get(group.projectKey) ?? 0,
        });
  const groupedFolderByProjectKey = new Map(
    dedupedProjectFolders?.map((entry) => [entry.group.projectKey, entry] as const) ?? [],
  );
  const projectFolders =
    orderedFolderGroups === null
      ? null
      : orderedFolderGroups.map((group) => {
          const folder = groupedFolderByProjectKey.get(group.projectKey)!;
          const imported = importedLayoutForProject(folder.group);
          const importedOrdered = imported
            ? orderItemsByPreferredIds({
                items: folder.threads,
                preferredIds: imported.threadIds,
                getId: (thread) => thread.id,
              })
            : folder.threads;
          const threads = orderFolderThreads({
            threads: importedOrdered,
            mode: folderThreadSort[folder.group.projectKey] ?? "manual",
            preferredKeys: folderThreadOrder[folder.group.projectKey] ?? EMPTY_STRING_ARRAY,
            getKey: threadShellKey,
          });
          const collapsed = !resolveProjectExpanded(
            projectExpandedById,
            sidebarFolderExpansionKeys(folder.group),
            imported?.expanded,
          );
          const showAll = !collapsed && showAllFolderKeys.has(folder.group.projectKey);
          // A closed folder previews nothing; open folders show up to 20 items directly before collapsing.
          const previewCount = collapsed
            ? 0
            : Math.max(20, PROJECT_FOLDER_PREVIEW_COUNT, imported?.threadIds.length ?? 0);
          const tail = threads.slice(previewCount);
          const hidden = tail.filter((thread) => threadShellKey(thread) !== routeRowThreadKey);
          const listsAll = showAll || hidden.length === 0;
          return {
            group: folder.group,
            label: folder.group.displayName || imported?.name,
            collapsed,
            allThreads: threads,
            threads: listsAll
              ? threads
              : [...threads.slice(0, previewCount), ...routeThreadOnly(tail, routeRowThreadKey)],
            hiddenThreads: listsAll ? EMPTY_THREADS : hidden,
            canShowLess: showAll && hidden.length > 0,
          };
        });
  const orderedThreads = [
    ...pinnedThreads,
    ...(projectFolders === null
      ? activeThreads
      : projectFolders.flatMap((folder) => folder.threads)),
    ...visibleWorkingThreads,
    ...visibleSnoozedThreads,
    ...renderedSettledThreads,
  ];
  const sectionByThreadKey = new Map<string, SidebarSection>();
  for (const [list, section] of [
    [pinnedThreads, "pinned"],
    [activeThreads, "active"],
    [workingThreads, "working"],
    [snoozedThreads, "snoozed"],
    [settledThreads, "settled"],
  ] as const) {
    for (const thread of list) sectionByThreadKey.set(threadShellKey(thread), section);
  }
  return {
    ...partition,
    threads,
    searchableThreads: [
      ...pinnedThreads,
      ...activeThreads,
      ...workingThreads,
      ...snoozedThreads,
      ...settledThreads,
    ],
    settledVisibleCount,
    settledCount,
    olderSettledShelf,
    hiddenSettledCount,
    showMoreSettled: () =>
      setSettledTail((current) => ({
        scopeKey: current.scopeKey,
        count: current.count + THREAD_LIST_SETTLED_PAGE_COUNT,
      })),
    settledShelfExpanded,
    toggleSettledShelf: () => setSettledShelfExpanded((value) => !value),
    expandSettledShelf: () => setSettledShelfExpanded(true),
    snoozedShelfExpanded,
    toggleSnoozedShelf: () => setSnoozedShelfExpanded((value) => !value),
    workingShelfExpanded,
    toggleWorkingShelf: () => setWorkingShelfExpanded((value) => !value),
    projectFolders,
    expandProjectFolder: (group: SidebarProjectSnapshot, showAll = false) => {
      const keys = sidebarFolderExpansionKeys(group);
      setProjectExpanded(keys, true);
      if (showAll) {
        setShowAllFolderKeys((current) => {
          if (current.has(group.projectKey)) return current;
          const next = new Set(current);
          next.add(group.projectKey);
          return next;
        });
      }
    },
    toggleProjectFolder: (group: SidebarProjectSnapshot) => {
      const keys = sidebarFolderExpansionKeys(group);
      setProjectExpanded(
        keys,
        !resolveProjectExpanded(
          projectExpandedById,
          keys,
          importedLayoutForProject(group)?.expanded,
        ),
      );
    },
    toggleProjectFolderShowAll: (projectKey: string) =>
      setShowAllFolderKeys((current) => {
        const next = new Set(current);
        if (!next.delete(projectKey)) next.add(projectKey);
        return next;
      }),
    renderedSettledThreads,
    visibleSnoozedThreads,
    visibleWorkingThreads,
    orderedThreadKeys: orderedThreads.map(threadShellKey),
    threadByKey: new Map(orderedThreads.map((thread) => [threadShellKey(thread), thread] as const)),
    settledThreadKeys: new Set(settledThreads.map(threadShellKey)),
    snoozedThreadKeys: new Set(snoozedThreads.map(threadShellKey)),
    sectionByThreadKey,
    pinnedKeys: pinnedThreads.map(threadShellKey),
    activeKeys: activeThreads.map(threadShellKey),
    pinnedKeysById: new Map(
      threads.map((thread) => [threadShellKey(thread), thread.pinOrderKey ?? null] as const),
    ),
    activeKeysById: new Map([
      ...threads.map((thread) => [threadShellKey(thread), thread.activeOrderKey ?? null] as const),
      ...[
        ...activeSortKeys(
          activeThreads,
          workingShelfEnabled ? inboxActiveOrder(partition.inboxReturnAt) : undefined,
          partition.visibleThreads,
        ),
      ].map(([thread, key]) => [threadShellKey(thread), key] as const),
    ]),
  };
}

function partitionSidebarThreads(input: SidebarThreadPartitionInput) {
  const {
    threads,
    scopedProjectKeys,
    delegatedUnderParent,
    serverConfigs,
    optimisticDrop,
    workingShelfEnabled,
    sortActiveBySend,
  } = input;
  const preciseNow = new Date().toISOString();
  const inboxObservation = inboxReturns.observe(workingShelfEnabled ? threads : null);
  // Availability gates dragging only; sorting stays consistent across clients.
  const partition = partitionThreadList({
    threads,
    now: preciseNow,
    scopedProjectKeys,
    delegatedUnderParent,
    snoozeEnvironmentIds: serverConfigs,
    settlementEnvironmentIds: serverConfigs,
    workingShelfEnabled,
    sortActiveBySend,
    isWorking: inboxObservation.isWorking,
    inboxReturnAt: inboxObservation.returnedAt,
    overrideThread:
      optimisticDrop === null
        ? undefined
        : (thread, threadKey) => {
            if (optimisticDrop.key !== threadKey) {
              // A drop can pin a member of the thread's group. Hold it in Pinned until that lands.
              const orderKey = optimisticDrop.assignedKeys.get(threadKey);
              return optimisticDrop.section === "pinned" &&
                orderKey !== undefined &&
                thread.pinnedAt == null
                ? {
                    section: "pinned",
                    thread: {
                      ...thread,
                      pinnedAt: optimisticDrop.occurredAt,
                      pinOrderKey: orderKey,
                    },
                  }
                : null;
            }
            const projected = applySidebarThreadDrop(
              thread,
              optimisticDrop.section,
              optimisticDrop.occurredAt,
              optimisticDrop.assignedKeys.get(threadKey),
            );
            const grouped = optimisticDrop.group
              ? { ...projected, group: optimisticDrop.group.to }
              : projected;
            const section: SidebarSection =
              optimisticDrop.section === "pinned"
                ? "pinned"
                : optimisticDrop.section === "settled"
                  ? "settled"
                  : workingShelfEnabled && !grouped.group && isThreadWorking(projected)
                    ? "working"
                    : "active";
            return {
              section,
              thread: optimisticDrop.clearsSnooze
                ? grouped
                : { ...grouped, snoozedAt: thread.snoozedAt, snoozedUntil: thread.snoozedUntil },
            };
          },
  });
  const draggableThreadKeys = resolveSidebarReorderableThreadKeys({
    threads: partition.visibleThreads,
    serverConfigs,
    connectedEnvironmentIds: input.connectedEnvironmentIds,
  });
  return {
    pinnedThreads:
      optimisticDrop?.section !== "pinned" || optimisticDrop.order === null
        ? partition.pinnedThreads
        : orderItemsByPreferredIds({
            items: partition.pinnedThreads,
            preferredIds: optimisticDrop.order,
            getId: threadShellKey,
          }),
    draggableThreadKeys,
    activeThreads:
      optimisticDrop?.section !== "active" || optimisticDrop.order === null
        ? partition.activeThreads
        : orderItemsByPreferredIds({
            items: partition.activeThreads,
            preferredIds: optimisticDrop.order,
            getId: threadShellKey,
          }),
    workingThreads: partition.workingThreads,
    snoozedThreads: partition.snoozedThreads,
    settledThreads: partition.settledThreads,
    visibleThreads: partition.visibleThreads,
    snoozeNow: preciseNow,
    inboxReturnAt: inboxObservation.returnedAt,
  };
}

function isOptimisticDropReleased(input: {
  readonly optimisticDrop: SidebarOptimisticDrop;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly pinnedKeys: readonly string[];
  readonly activeKeys: readonly string[];
  readonly now: string;
}): boolean {
  const { optimisticDrop, threads, pinnedKeys, activeKeys, now } = input;
  const canonicalByKey = new Map(
    threads.map((thread) => [
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      thread,
    ]),
  );
  const thread = canonicalByKey.get(optimisticDrop.key);
  if (thread === undefined || thread.archivedAt !== null) {
    return true;
  }
  const canonicalSection = effectiveSnoozed(thread, { now })
    ? "snoozed"
    : thread.settledOverride === "settled"
      ? "settled"
      : thread.pinnedAt != null
        ? "pinned"
        : "active";
  if (
    canonicalSection !== optimisticDrop.sourceSection &&
    canonicalSection !== optimisticDrop.section
  ) {
    return true;
  }
  // The group write goes last, so the drop holds its place until that write lands.
  // With thread groups off the shells list no group, so the write could never show here.
  if (
    optimisticDrop.group &&
    (thread.group?.id ?? null) === optimisticDrop.group.from &&
    readEnvironmentThreadGroupsEnabled(thread.environmentId)
  )
    return false;
  if (optimisticDrop.order === null) {
    // Settle emits unpin/unsnooze too; hold projected fields and sort times until the whole move completes.
    if (
      canonicalSection === optimisticDrop.section &&
      thread.pinnedAt == null &&
      (!optimisticDrop.clearsSnooze || thread.snoozedUntil == null)
    ) {
      return true;
    }
    return false;
  }
  if (canonicalSection !== optimisticDrop.section) return false;
  if (optimisticDrop.clearsSnooze && thread.snoozedUntil != null) return false;
  const destinationKeys = optimisticDrop.section === "pinned" ? pinnedKeys : activeKeys;
  const canonicalDestination = destinationKeys.flatMap((key) => {
    const canonical = canonicalByKey.get(key);
    return canonical === undefined ? [] : [canonical];
  });
  const keyByThread = new Map(
    canonicalDestination.map((thread) => [
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      (optimisticDrop.section === "pinned" ? thread.pinOrderKey : thread.activeOrderKey) ?? null,
    ]),
  );
  const heldOrder = optimisticDrop.order;
  const heldKeys = new Set(heldOrder);
  const membershipChanged =
    destinationKeys.length !== heldOrder.length ||
    destinationKeys.some((key) => !heldKeys.has(key));
  const foreignKeyLanded = destinationKeys.some((threadKey) => {
    const currentKey = keyByThread.get(threadKey) ?? null;
    if (currentKey === (optimisticDrop.keysAtDrop.get(threadKey) ?? null)) return false;
    return currentKey !== optimisticDrop.assignedKeys.get(threadKey);
  });
  const allAssignmentsLanded = [...optimisticDrop.assignedKeys].every(
    ([threadKey, orderKey]) => keyByThread.get(threadKey) === orderKey,
  );
  return membershipChanged || foreignKeyLanded || allAssignmentsLanded;
}

// Build maps in a hook so the compiler can prove they are frozen and cache them.
function useSidebarLookups() {
  const projects = useProjects();
  const environments = useEnvironmentIdentities();
  const serverConfigs = useServerConfigs();
  const providerEntriesByEnvironment = useAtomValue(sidebarProviderEntriesAtom);
  const projectGroups = useSidebarProjectGroups();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const projectByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const projectDisplayNameByKey = new Map(
    projectGroups.flatMap((group) =>
      group.memberProjectRefs.map(
        (project) => [`${project.environmentId}:${project.projectId}`, group.displayName] as const,
      ),
    ),
  );
  // Built from projects alone, not the sidebar's groups, which are rebuilt on every thread update
  // and would hand every row new arrays.
  const projectIconFallbacksByKey = new Map(
    buildProjectGroups({
      projects,
      settings: groupingSettings,
      preferredEnvironmentId: primaryEnvironmentId,
      groupScratchProjects: true,
    }).flatMap((group) => {
      const members = group.members.map((member) => member.project);
      return members.flatMap((member) => {
        const fallbacks = memberIconFallbacks(members, group.representative, member);
        return fallbacks.length > 0
          ? [[`${member.environmentId}:${member.id}`, fallbacks] as const]
          : [];
      });
    }),
  );
  return {
    projects,
    serverConfigs,
    projectGroups,
    environmentLabelById,
    providerEntriesByEnvironment,
    projectByKey,
    projectDisplayNameByKey,
    projectIconFallbacksByKey,
  };
}

function canOperateThreads(
  threads: ReadonlyArray<Pick<SidebarThreadSummary, "environmentId">>,
  triage = false,
): boolean {
  return threads.every((thread) =>
    triage
      ? threadTriagePermitted(thread.environmentId)
      : readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
  );
}

function checkThreadOperations(
  threads: ReadonlyArray<Pick<SidebarThreadSummary, "environmentId">>,
  triage = false,
): boolean {
  if (canOperateThreads(threads, triage)) return true;
  toastManager.add({
    type: "error",
    title: m(msg("Thread action unavailable")),
    description: m(msg("This connection cannot change one or more selected threads.")),
  });
  return false;
}

const SIDEBAR_DRAG_DISTANCE = 6;

// dnd-kit's 20% edge zone at full speed runs the list away while the pointer rests near the bottom.
const SIDEBAR_AUTO_SCROLL: AutoScrollOptions = { threshold: { x: 0, y: 0.05 }, acceleration: 3 };

const SIDEBAR_DRAG_LABEL_HEIGHT = 24;

const threadSearchResultId = (index: number) => `sidebar-thread-search-result-${index}`;

// Continuations that outlive a render read the open thread from the router.
function readRouteThreadKey(router: AnyRouter): string | null {
  const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  const draft =
    target?.kind === "draft"
      ? useComposerDraftStore.getState().getDraftSession(target.draftId)
      : null;
  const ref = resolveActiveThreadRouteRef(target, draft);
  return ref === null ? null : scopedThreadKey(ref);
}

export default function Sidebar({ routeReveal }: { routeReveal: SidebarRouteReveal }) {
  const gt = useGT();
  const messages = useMessages();
  const {
    projects,
    serverConfigs,
    projectGroups,
    environmentLabelById,
    providerEntriesByEnvironment,
    projectByKey,
    projectDisplayNameByKey,
    projectIconFallbacksByKey,
  } = useSidebarLookups();
  const delegatedUnderParent = useDelegatedUnderParent();
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const confirmThreadDelete = useClientSettings((s) => s.confirmThreadDelete);
  const confirmThreadArchive = useClientSettings((s) => s.confirmThreadArchive);
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const threadPopoutWindowsEnabled = useClientSettings((s) => s.threadPopoutWindowsEnabled);
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const {
    settleThread,
    unsettleThread,
    snoozeThread,
    unsnoozeThread,
    pinThread,
    unpinThread,
    confirmAndUnpinThread,
    requestThreadGroupUnpinConfirmation,
    turnThreadIntoProject,
    reorderPinnedThread,
    reorderActiveThread,
    markThreadUnread,
    archiveThread,
    deleteThread,
    deleteOrTrashThread,
  } = useThreadActions();
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const regenerateThreadTitle = useOrchestrationCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const setThreadGroup = useOrchestrationCommand(threadEnvironment.setGroup, {
    reportFailure: false,
  });
  const { copyToClipboard: copyPathToClipboard } = useCopyToClipboard<{ path: string }>({
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to copy path`,
          description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
        }),
      );
    },
  });
  const { copyToClipboard: copyBranchToClipboard } = useCopyToClipboard<{ branch: string }>({
    target: {
      target: "branch name",
      unavailableMessage: msg("Clipboard API is unavailable while copying branch name."),
      failureMessage: msg("Failed to copy branch name to the clipboard."),
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to copy branch`,
          description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
        }),
      );
    },
  });
  const { copyToClipboard: copyThreadIdToClipboard } = useCopyToClipboard<{ threadId: ThreadId }>({
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to copy thread ID`,
          description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
        }),
      );
    },
  });
  const boringSidebarEnabled = useClientSettings((settings) => settings.boringSidebarEnabled);
  const folderRowsMultiline = useClientSettings((settings) => settings.boringSidebarMultilineRows);
  const storedRowLayout = useClientSettings((settings) => settings.sidebarRowLayout);
  const newThreadContext = useHandleNewThread();
  // Row callbacks capture only the handler; the rest of the context changes with the route.
  const { handleNewThread } = newThreadContext;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const [selecting, setSelecting] = useState(false);
  const [selectedFolders, setSelectedFolders] = useState<readonly string[]>([]);
  const [selectedShared, setSelectedShared] = useState<readonly string[]>([]);
  const [renamingSharedKey, setRenamingSharedKey] = useState<string | null>(null);
  const sharedAnchor = useRef<string | null>(null);
  const folderAnchor = useRef<string | null>(null);
  const selectedCount = useThreadSelectionStore((state) => state.selectedThreadKeys.size);
  const selectionModeActive =
    selecting || selectedCount > 0 || selectedShared.length > 0 || selectedFolders.length > 0;
  const moveWorkspace = useAtomCommand(projectEnvironment.moveThreadWorkspace);
  const removeProject = useProjectRemoval();
  const clearSelection = useStableCallback(() => {
    useThreadSelectionStore.getState().clearSelection();
    setSelectedShared([]);
    setSelectedFolders([]);
    sharedAnchor.current = null;
    folderAnchor.current = null;
    setSelecting(false);
  });
  const toggleThreadSelection = useThreadSelectionStore((s) => s.toggleThread);
  const rangeSelectTo = useThreadSelectionStore((s) => s.rangeSelectTo);
  const acknowledgeWoke = useAcknowledgeThreadWoke();
  // A Settings or Usage modal keeps the thread behind it current.
  const routeTarget = useShownThreadRouteTarget().shownTarget;
  // Read matches, not location, so this agrees with the params routeTarget reads.
  const routeUtilityPathname = useMatches({
    select: (matches) =>
      matches.find((match) => isSidebarUtilityPage(match.pathname))?.pathname ?? null,
  });
  const routeDraftThread = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );
  const routeDraftRedirect = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getPromotedDraftRedirect(routeTarget.draftId) : null,
  );
  const environmentMachineById = useEnvironmentMachines();
  const projectGroupsRef = useRef(projectGroups);
  const persistedProjectScopeKeys = useUiStateStore((store) => store.sidebarProjectScopeKeys);
  const setPersistedProjectScopeKeys = useUiStateStore((store) => store.setSidebarProjectScopeKeys);
  const allProjectSnapshotsReady = useAllEnvironmentProjectSnapshotsReady();
  const allProjectConfigsReady = useAtomValue(environmentProjects.projectConfigsReadyAtom);
  // Hold dropped rows until server placement is confirmed; block another pickup from replacing the hold.
  const [optimisticDrop, setOptimisticDrop] = useState<SidebarOptimisticDrop | null>(null);
  const threadSearchInputRef = useRef<HTMLInputElement>(null);
  const [threadSearchQuery, setThreadSearchQuery] = useState("");
  const [searchHighlightKey, setSearchHighlightKey] = useState<string | null>(null);
  const [scrollActiveSearchResult, setScrollActiveSearchResult] = useState(true);
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const queuePendingFileDrop = useSidebarPendingFileDropStore((s) => s.queuePendingFileDrop);
  const clearPendingFileDrop = useSidebarPendingFileDropStore((s) => s.clearPendingFileDrop);
  const [folderLabelsByKey, setFolderLabelsByKey] = useLocalStorage(
    FOLDER_LABELS_STORAGE_KEY,
    EMPTY_STRING_RECORD,
    FOLDER_LABELS_SCHEMA,
  );
  const [folderOrder, setFolderOrder] = useLocalStorage(
    FOLDER_ORDER_STORAGE_KEY,
    EMPTY_STRING_ARRAY,
    FOLDER_ORDER_SCHEMA,
  );
  const [folderSortMode, setFolderSortMode] = useLocalStorage(
    FOLDER_SORT_MODE_STORAGE_KEY,
    "manual" as SidebarManualSortMode,
    SidebarManualSortModeSchema,
  );
  const [folderThreadOrder, setFolderThreadOrder] = useLocalStorage(
    FOLDER_THREAD_ORDER_STORAGE_KEY,
    EMPTY_THREAD_ORDER_RECORD,
    FOLDER_THREAD_ORDER_SCHEMA,
  );
  const [folderThreadSort, setFolderThreadSort] = useLocalStorage(
    FOLDER_THREAD_SORT_STORAGE_KEY,
    EMPTY_THREAD_SORT_RECORD,
    FOLDER_THREAD_SORT_SCHEMA,
  );
  const [allFoldersThreadSortMode, setAllFoldersThreadSortMode] = useLocalStorage(
    "m3:sidebar:all-folders-thread-sort",
    "manual" as SidebarManualSortMode,
    SidebarManualSortModeSchema,
  );
  const [specialFolderPlacement, setSpecialFolderPlacement] = useLocalStorage(
    SPECIAL_FOLDER_PLACEMENT_STORAGE_KEY,
    DEFAULT_SPECIAL_FOLDER_PLACEMENT,
    SPECIAL_FOLDER_PLACEMENT_SCHEMA,
  );
  const [instantFolderIcon, setInstantFolderIcon] = useLocalStorage(
    "m3:sidebar:instant-icon",
    null as ProjectIconOverride | null,
    INSTANT_ICON_SCHEMA,
  );
  const [instantIconPickerOpen, setInstantIconPickerOpen] = useState(false);
  const [draggingFolderKey, setDraggingFolderKey] = useState<string | null>(null);
  const projectFoldersRef = useRef<
    | readonly {
        readonly group: SidebarProjectSnapshot;
        readonly label?: string | undefined;
        readonly allThreads: readonly EnvironmentThreadShell[];
      }[]
    | null
  >(null);
  const applySingleFolderThreadSort = useStableCallback(
    (folderKey: string, mode: SidebarManualSortMode) => {
      setFolderThreadSort((current) => ({ ...current, [folderKey]: mode }));
    },
  );
  const applyAllFoldersThreadSort = useStableCallback((mode: SidebarManualSortMode) => {
    setAllFoldersThreadSortMode(mode);
    const folders = projectFoldersRef.current;
    if (!folders) return;
    setFolderThreadSort((current) => ({
      ...current,
      ...Object.fromEntries(folders.map(({ group }) => [group.projectKey, mode])),
    }));
  });
  const commitInFolderThreadReorder = useStableCallback(
    (folderKey: string, nextKeys: readonly string[]) => {
      setFolderThreadOrder((current) => ({
        ...current,
        [folderKey]: nextKeys,
      }));
      setFolderThreadSort((current) =>
        current[folderKey] === "manual" ? current : { ...current, [folderKey]: "manual" },
      );
    },
  );
  const [archiveExpandedById, setArchiveExpandedById] = useLocalStorage(
    ARCHIVE_EXPANDED_STORAGE_KEY,
    {} as Record<string, boolean>,
    ARCHIVE_EXPANDED_SCHEMA,
  );
  const [archiveShowAllKeys, setArchiveShowAllKeys] = useState(() => new Set<string>());
  const toggleArchiveFolder = useStableCallback((folderId: string) => {
    setArchiveExpandedById((current) => ({ ...current, [folderId]: !current[folderId] }));
  });
  const toggleArchiveShowAll = useStableCallback((folderId: string) => {
    setArchiveShowAllKeys((current) => {
      const next = new Set(current);
      if (!next.delete(folderId)) next.add(folderId);
      return next;
    });
  });
  const [renamingFolderKey, setRenamingFolderKey] = useState<string | null>(null);
  const [renamingFolderTitle, setRenamingFolderTitle] = useState("");
  const renamingFolderDefaultRef = useRef("");
  const handleFolderPointerDown = useStableCallback(
    (group: SidebarProjectSnapshot, event: ReactPointerEvent<HTMLElement>) => {
      if (group.isScratch || event.button !== 0 || renamingFolderKey !== null) return;
      if ((event.target as Element | null)?.closest("input")) return;
      startFolderPointerDrag({
        projectKey: group.projectKey,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        distance: SIDEBAR_DRAG_DISTANCE,
        selection: new Set(selectedFolders),
        getFolderKeys: () =>
          (projectFoldersRef.current ?? [])
            .filter((entry) => !entry.group.isScratch)
            .map((entry) => entry.group.projectKey),
        onDraggingChange: setDraggingFolderKey,
        onReorder: (nextKeys) => {
          setFolderOrder(nextKeys);
          setFolderSortMode("manual");
        },
      });
    },
  );
  const startFolderRename = useStableCallback(
    (folderKey: string, currentLabel: string, defaultLabel: string) => {
      renamingFolderDefaultRef.current = defaultLabel;
      setRenamingFolderKey(folderKey);
      setRenamingFolderTitle(currentLabel);
    },
  );
  const cancelFolderRename = useStableCallback(() => {
    setRenamingFolderKey(null);
    setRenamingFolderTitle("");
  });
  const { updateProjectGroup, canOrganizeProjectGroup } = useProjectGroupUpdate();
  const commitFolderRename = useStableCallback((folderKey: string, nextTitle: string) => {
    const trimmed = nextTitle.trim();
    const defaultLabel = renamingFolderDefaultRef.current;
    const targetProjectGroup = projectGroups.find((group) => group.projectKey === folderKey);
    if (targetProjectGroup) {
      if (trimmed && trimmed !== targetProjectGroup.displayName) {
        void updateProjectGroup(
          targetProjectGroup.memberProjects,
          (member) => {
            const preservedIcon = preservedProjectIconForRename(member, trimmed);
            return preservedIcon
              ? { title: trimmed, projectIcon: preservedIcon }
              : { title: trimmed };
          },
          gt`Failed to rename project`,
        );
      }
      // Clear any legacy local-only override so server project title stays in sync everywhere.
      setFolderLabelsByKey((current) => {
        if (!(folderKey in current)) return current;
        const next = { ...current };
        delete next[folderKey];
        return next;
      });
    } else {
      setFolderLabelsByKey((current) => {
        if (!trimmed || trimmed === defaultLabel) {
          if (!(folderKey in current)) return current;
          const next = { ...current };
          delete next[folderKey];
          return next;
        }
        if (current[folderKey] === trimmed) return current;
        return { ...current, [folderKey]: trimmed };
      });
    }
    setRenamingFolderKey(null);
    setRenamingFolderTitle("");
  });
  const [renamingThreadRef, setRenamingThreadRef] = useState<ScopedThreadRef | null>(null);
  const canOperateRenamingThread = useEnvironmentScope(
    renamingThreadRef?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  // Losing operate access cancels the rename without committing the title, so
  // the editor does not return and take focus when access comes back.
  if (renamingThreadRef !== null && !canOperateRenamingThread) setRenamingThreadRef(null);
  const renamingThreadKey =
    renamingThreadRef !== null && canOperateRenamingThread
      ? scopedThreadKey(renamingThreadRef)
      : null;
  const [renamingTitle, setRenamingTitle] = useState("");
  const renamingOriginalTitleRef = useRef("");
  const settlingThreadKeysRef = useRef(new Set<string>());
  const threadListRef = useRef<HTMLUListElement | null>(null);
  const searchResultsListRef = useRef<HTMLUListElement | null>(null);
  const sidebarContentRef = useRef<HTMLDivElement | null>(null);
  const dragLabelOffsetRef = useRef(0);
  const dragCarriedRef = useRef<{ height: number; contentHeight: number } | null>(null);
  const listMotionRef = useRef<ReturnType<typeof createSidebarListMotion> | null>(null);
  const shiftGuardRef = useRef<ReturnType<typeof createSidebarShiftGuard> | null>(null);
  const [dragState, setDragState] = useState<{
    readonly activeKey: string;
    readonly activeSection: SidebarSection;
    readonly occurredAt: string;
    readonly activationY: number | null;
    readonly targetSection: SidebarSection | null;
    /** The group the dragged thread would join or stay in. */
    readonly targetGroup: string | null;
    readonly contextDrag: boolean;
  } | null>(null);
  const dragSensorRef = useRef<SidebarPointerSensor | null>(null);
  const contextDragKeyRef = useRef<string | null>(null);
  const folderMoveRowRef = useRef<HTMLElement | null>(null);
  const dragScrollRef = useRef<{
    readonly viewport: Element;
    readonly top: number;
    readonly labelHeight: number;
    outside: boolean;
  } | null>(null);
  const [actionSweep, setActionSweep] = useState<{
    action: SidebarSweepAction;
    keys: ReadonlySet<string>;
  } | null>(null);
  const snoozingThreadKeysRef = useRef(new Set<string>());
  const removeFromSelection = useThreadSelectionStore((s) => s.removeFromSelection);
  const openAddProjectCommandPalette = useStableCallback(() => {
    if (isMobile) setOpenMobile(false);
    openCommandPalette({ open: "add-project" });
  });
  const routeThreadRef = resolveActiveThreadRouteRef(
    routeTarget,
    routeDraftThread,
    routeDraftRedirect,
  );
  const routeThreadKey = routeThreadRef ? scopedThreadKey(routeThreadRef) : null;

  // A selection made under one scope can hold threads the next scope hides.
  // The viewport outlives the scope and does not anchor, so a new list starts at the top.
  const setProjectScopeKeys = useStableCallback((keys: readonly string[]) => {
    clearSelection();
    setPersistedProjectScopeKeys(keys);
    scrollSidebarToTop(sidebarContentRef.current);
  });
  // A scope whose project is gone reads as all projects once every snapshot has
  // loaded. The stored keys are left alone, so the scope returns with its project.
  // An archived project's scope reads as all projects, matching the menu.
  const scopeGroups = orderFoldersWithPinnedScratch({
    groups: dedupeScratchProjectGroups(pickableProjectGroups(projectGroups)),
    mode: folderSortMode === "manual" ? "az" : folderSortMode,
    preferredOrder: folderOrder,
    archivePlacement: specialFolderPlacement.archive,
    getLabel: (group) => group.displayName,
    getActivityMs: () => 0,
  });
  const {
    projectScopeKeys: chosenProjectScopeKeys,
    projectGroups: chosenProjectGroups,
    scopedProjectKeys: chosenScopeProjectKeys,
  } = resolveSidebarProjectScope({
    groups: projectGroups,
    keys: persistedProjectScopeKeys,
    settings: projectGroupingSettings,
    canClearMissingScope: allProjectSnapshotsReady && allProjectConfigsReady,
  });
  const isSearchingThreads = threadSearchQuery.trim().length > 0;
  const trashedThreadKeys = useAllTrashedThreadKeys();
  const shells = useQuietThreadShells(isSearchingThreads);
  const groupThreads = useGroupThreadIds();
  const sharedSourceThreads = useSharedSourceThreadIds();
  const sharedProjectIds = useSharedProjectIds();
  const sharedFilter = useRooms((s) => s.sharedFilter);
  const sharedOnly = sharedFilter === "shared";
  const sharedSearchHitsCount = useRooms((s) =>
    isSearchingThreads &&
    s.sharedFilter !== "personal" &&
    Boolean(window.desktopBridge?.sharedRooms)
      ? searchSharedChats(s, threadSearchQuery).length
      : 0,
  );
  const archivedProjectIds = new Set(
    projects
      .filter((p) => p.archivedAt != null)
      .map((p) => JSON.stringify([p.environmentId, p.id])),
  );
  const rawThreads =
    archivedProjectIds.size === 0 && groupThreads.size === 0 && sharedSourceThreads.size === 0
      ? shells
      : shells.filter(
          (t) =>
            (!archivedProjectIds.size ||
              !archivedProjectIds.has(JSON.stringify([t.environmentId, t.projectId]))) &&
            (t.environmentId !== primaryEnvironmentId ||
              (!groupThreads.has(t.id) && !sharedSourceThreads.has(t.id))),
        );
  const threads =
    trashedThreadKeys.size === 0
      ? rawThreads
      : rawThreads.filter((thread) => !trashedThreadKeys.has(threadShellKey(thread)));
  const promotingDraftThreadKeys = usePromotingDraftThreadKeys();
  const listedThreads =
    promotingDraftThreadKeys.length === 0
      ? threads
      : threads.map((thread) =>
          promotingDraftThreadKeys.includes(threadShellKey(thread))
            ? asLaunchingThread(thread)
            : thread,
        );
  const routeRowThreadKey =
    routeThreadRef === null
      ? null
      : scopedThreadKey(resolveListedAncestorThreadRef(routeThreadRef, threads));
  // The open draft's first send names its thread in place; a finalized draft reached by
  // navigation resolves through its redirect instead, and still reveals.
  const routeKeyInPlace = routeDraftThread?.promotedTo != null;
  // An unsent draft or a utility page such as Pull Requests lists no row but is
  // still a route, so returning to the previous thread counts as a new route;
  // null is left for Settings' gap.
  const routeRevealKey =
    routeRowThreadKey ??
    (routeTarget?.kind === "draft"
      ? `draft:${routeTarget.draftId}`
      : routeUtilityPathname === null
        ? null
        : `page:${routeUtilityPathname}`);

  // History, the palette and links can open a thread the scope hides or the list
  // scrolled away; a remount starts at the top, so each mount scrolls to the open
  // thread once. Render decides the widening, so the first frame of the new route
  // already lists the row; the active row's ref callback scrolls to it.
  const { widensScope: revealWidensScope } = resolveSidebarRouteReveal({
    reveal: routeReveal,
    routeKey: routeRevealKey,
    routeKeyInPlace,
    isSearching: isSearchingThreads,
    scopedProjectKeys: chosenScopeProjectKeys,
    delegatedUnderParent,
    // An unsent draft's key names no thread, so it never scans the list.
    findThread: (key) =>
      key === routeRowThreadKey
        ? threads.find((candidate) => threadShellKey(candidate) === key)
        : undefined,
  });
  const projectScopeKeys = revealWidensScope ? [] : chosenProjectScopeKeys;
  const projectScopeKey = projectScopeKeys.length === 0 ? null : projectScopeKeys.join("\n");
  const toggleProjectScopeKey = useStableCallback((key: string) =>
    setProjectScopeKeys(
      projectScopeKeys.includes(key)
        ? projectScopeKeys.filter((candidate) => candidate !== key)
        : [...projectScopeKeys, key],
    ),
  );
  // The widened scope outlives the reveal, so it is written back to the persisted
  // scope. Route changes arrive from history, links and the palette, and only this
  // component holds the project groups that decide a widening, so no single
  // navigation handler can make the write.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes a route reveal's widened project scope back to the persisted sidebar scope and clears selection
  useEffect(() => {
    if (!revealWidensScope) return;
    clearSelection();
    setPersistedProjectScopeKeys([]);
  }, [clearSelection, revealWidensScope, setPersistedProjectScopeKeys]);
  const revealActiveRow = useActiveRowReveal(routeReveal, routeRevealKey, routeKeyInPlace);
  const [departingThreadKey, setDepartingThreadKey] = useState<string | null>(null);
  if (departingThreadKey !== null && departingThreadKey !== routeThreadKey) {
    setDepartingThreadKey(null);
  }
  const departRouteThread = (threadKey: string) => setDepartingThreadKey(threadKey);
  const stayOnRouteThread = (threadKey: string) =>
    setDepartingThreadKey((current) => (current === threadKey ? null : current));
  const showProjectEnvironments = projectGroupsSpanEnvironments(projectGroups);
  const rowLayout = resolveSidebarRowLayout(storedRowLayout);
  const scopedProjectGroups = revealWidensScope ? [] : chosenProjectGroups;
  const scopedProjectRefs = scopedProjectGroups.flatMap((project) => project.memberProjectRefs);
  const scopedProjectKeys = revealWidensScope ? null : chosenScopeProjectKeys;
  const searchEnvironmentLabels =
    environmentLabelById.size > 1
      ? Object.fromEntries(
          connectedEnvironmentIds.flatMap((environmentId) => {
            const label = environmentLabelById.get(environmentId);
            return label === undefined ? [] : [[environmentId, label]];
          }),
        )
      : undefined;
  const threadSearch = useThreadSearch(connectedEnvironmentIds, threadSearchQuery, {
    ...(scopedProjectGroups.length === 0
      ? {}
      : { projectIdsByEnvironment: groupProjectIdsByEnvironment(scopedProjectRefs) }),
    ...(searchEnvironmentLabels === undefined
      ? {}
      : { environmentLabels: searchEnvironmentLabels }),
  });
  const routeDraftIdForRows = routeTarget?.kind === "draft" ? routeTarget.draftId : null;
  const draftTerminalLabels = useDraftTerminalLabels();

  const openProjectSettings = useStableCallback(
    (projectGroup: SidebarProjectSnapshot, projectRef?: ScopedProjectRef) => {
      if (isMobile) {
        setOpenMobile(false);
      }
      requestRevealOrReopenSettingsPopout();
      void router.navigate({
        to: "/projects/$projectKey",
        params: {
          projectKey: getSidebarProjectSettingsKey(
            projectGroup,
            projectGroupingSettings,
            projects,
            projectRef,
          ),
        },
      });
    },
  );
  const { canPinProjectGroup: canPinProject, setProjectGroupPinned } = useProjectPin();
  const startThreadInProjectFolder = useStableCallback((group: SidebarProjectSnapshot) => {
    if (isMobile) setOpenMobile(false);
    const [entry] = buildSidebarProjectPickerEntries({
      groups: [group],
      preferredProjectRef: resolveThreadActionProjectRef({
        ...newThreadContext,
        activeThread: newThreadContext.activeThread ?? undefined,
      }),
    });
    const target = entry?.targetProject ?? group;
    if (target.environmentId === primaryEnvironmentId && window.desktopBridge?.sharedRooms) {
      const rs = useRooms.getState();
      const sharedRoomEntry = Object.entries(rs.memberships).find(
        ([roomId, m]) =>
          !rs.ignored.includes(roomId) &&
          m.project === target.id &&
          rs.entries.some((e) => e.id === roomId && e.kind === "invite"),
      );
      if (sharedRoomEntry) {
        const [roomId] = sharedRoomEntry;
        const newChatId = globalThis.crypto.randomUUID();
        const invite = rs.entries.find((e) => e.id === roomId && e.kind === "invite");
        if (invite) {
          const existingChats = invite.chats ?? [];
          const nextTitle = `Chat ${existingChats.length + 1}`;
          void roomRequest({
            action: "write",
            entry: {
              ...invite,
              at: Date.now(),
              chats: [...existingChats, { id: newChatId, title: nextTitle, history: "" }],
            },
          })
            .then(() => {
              void router.navigate({
                to: "/shared/$room/$chat",
                params: { room: roomId, chat: newChatId },
              });
            })
            .catch(() => {
              void handleNewThread(scopeProjectRef(target.environmentId, target.id));
            });
          return;
        }
      }
    }
    void handleNewThread(scopeProjectRef(target.environmentId, target.id));
  });
  const handleProjectFolderContextMenu = useStableCallback(
    (
      group: SidebarProjectSnapshot,
      position: { x: number; y: number },
      source: ContextMenuSource,
    ) => {
      const api = readLocalApi();
      if (!api) return;
      const isArchive = isChatGptArchiveProject(group);
      const mark = (active: boolean, label: string) => (active ? `✓ ${label}` : label);
      void (async () => {
        const clicked = await settlePromise(() =>
          api.contextMenu.show(
            [
              { id: "project-settings", label: gt`Project settings`, icon: "settings" },
              ...(window.desktopBridge?.sharedRooms &&
              group.environmentId === primaryEnvironmentId &&
              !isArchive &&
              !group.isScratch
                ? [{ id: "m3-share-project", label: gt`Share project` }]
                : []),
              ...(canPinProject(group)
                ? [
                    group.pinned
                      ? { id: "unpin", label: gt`Unpin project`, icon: "pin-off" }
                      : { id: "pin", label: gt`Pin project`, icon: "pin" },
                  ]
                : []),
              ...(!group.isScratch && canOrganizeProjectGroup(group.memberProjects)
                ? [{ id: "archive-project", label: gt`Archive project` }]
                : []),
              { id: "copy-path", label: gt`Copy path` },
              ...(isArchive
                ? [
                    {
                      id: "archive-bottom",
                      label: mark(specialFolderPlacement.archive === "bottom", gt`Pin at bottom`),
                      separatorBefore: true,
                    },
                    {
                      id: "archive-top",
                      label: mark(specialFolderPlacement.archive === "top", gt`Pin near top`),
                    },
                    {
                      id: "archive-sorted",
                      label: mark(
                        specialFolderPlacement.archive === "sorted",
                        gt`Sort with projects`,
                      ),
                    },
                  ]
                : []),
              ...(!group.isScratch && canOrganizeProjectGroup(group.memberProjects)
                ? [
                    {
                      id: "delete-project",
                      label: gt`Delete project`,
                      destructive: true,
                      separatorBefore: true,
                    },
                  ]
                : []),
            ],
            position,
            source,
          ),
        );
        if (clicked._tag === "Failure") return;
        switch (clicked.value) {
          case "m3-share-project":
            openRooms({ page: "share", project: group.id });
            return;
          case "project-settings":
            openProjectSettings(group);
            return;
          case "pin":
          case "unpin":
            setProjectGroupPinned(group, clicked.value === "pin");
            return;
          case "copy-path":
            copyPathToClipboard(group.workspaceRoot, { path: group.workspaceRoot });
            return;
          case "archive-project":
            await updateProjectGroup(
              group.memberProjects,
              { archived: true },
              gt`Failed to archive project`,
            );
            return;
          case "delete-project":
            await removeProject(group);
            return;
          case "archive-bottom":
            setSpecialFolderPlacement((current) => ({ ...current, archive: "bottom" }));
            return;
          case "archive-top":
            setSpecialFolderPlacement((current) => ({ ...current, archive: "top" }));
            return;
          case "archive-sorted":
            setSpecialFolderPlacement((current) => ({ ...current, archive: "sorted" }));
            return;
        }
      })();
    },
  );

  const {
    pinnedThreads,
    draggableThreadKeys,
    activeThreads,
    workingThreads,
    snoozedThreads,
    settledThreads,
    snoozeNow,
    searchableThreads,
    settledVisibleCount,
    settledCount,
    olderSettledShelf,
    hiddenSettledCount,
    showMoreSettled,
    settledShelfExpanded,
    toggleSettledShelf,
    expandSettledShelf,
    snoozedShelfExpanded,
    toggleSnoozedShelf,
    workingShelfExpanded,
    toggleWorkingShelf,
    projectFolders,
    expandProjectFolder,
    toggleProjectFolder,
    toggleProjectFolderShowAll,
    renderedSettledThreads,
    visibleSnoozedThreads,
    visibleWorkingThreads,
    orderedThreadKeys: allOrderedThreadKeys,
    threadByKey,
    settledThreadKeys,
    snoozedThreadKeys,
    sectionByThreadKey,
    pinnedKeys,
    activeKeys,
    pinnedKeysById,
    activeKeysById,
  } = useSidebarThreads({
    projectScopeKey,
    scopedProjectKeys,
    serverConfigs,
    connectedEnvironmentIds,
    optimisticDrop,
    threads: listedThreads,
    delegatedUnderParent,
    routeRowThreadKey,
    departingThreadKey,
    folderGroups: boringSidebarEnabled
      ? scopedProjectGroups.length === 0
        ? scopeGroups
        : scopedProjectGroups
      : null,
    keepEmptyFolders: (group) => scopedProjectGroups.length > 0 || !group.archived,
    folderLabelsByKey,
    folderOrder,
    folderSortMode,
    archivePlacement: specialFolderPlacement.archive,
    folderThreadOrder,
    folderThreadSort,
  });

  const setThreadGroups = useSetThreadGroups();
  const { outlines, groupOutlines, groupOutlinesByGroup, toggleGroup, orderedThreadKeys } =
    useSidebarOutlines({
      sections: [
        ["pinned", pinnedThreads],
        ["active", projectFolders === null ? activeThreads : []],
        ["working", workingShelfExpanded ? visibleWorkingThreads : []],
        ["snoozed", snoozedShelfExpanded ? visibleSnoozedThreads : []],
        ["settled", settledShelfExpanded ? renderedSettledThreads : []],
      ],
      routeKey: routeRowThreadKey,
      threadKeys: allOrderedThreadKeys,
      settledThreads,
    });
  // Unpin group also covers pinned members the outline hides (other projects, snoozed, settled),
  // since any of them would bring the group back to Pinned.
  const pinnedThreadsByGroup = threadGroups(
    threads.filter((thread) => thread.archivedAt === null && thread.pinnedAt != null),
  );
  const groupPinTargets = (outline: Parameters<typeof SidebarThreadGroup>[0]["outline"]) =>
    outline.section === "pinned"
      ? (pinnedThreadsByGroup.get(outline.group.id) ?? EMPTY_THREADS)
      : outline.members;
  // Ranked across environments as the palette ranks them, so one
  // environment's list does not sit above another's better matches; rows
  // lock in place once multi-environment responses settle or the user navigates.
  const searchCandidates = isSearchingThreads
    ? filterSearchableThreads(searchableThreads)
    : searchableThreads;
  const searchProjectTitleOf = (thread: EnvironmentThreadShell) => {
    const project = projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
    return project && !project.isScratch ? project.title : null;
  };
  const searchEnvironmentLabelOf =
    environmentLabelById.size > 1
      ? (thread: EnvironmentThreadShell) => environmentLabelById.get(thread.environmentId) ?? null
      : undefined;
  const threadByMatchKey =
    threadSearch.matches.length === 0
      ? null
      : new Map(
          searchCandidates.map((thread) => [
            threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
            thread,
          ]),
        );
  const rankedServerMatches =
    threadByMatchKey === null
      ? []
      : rankMessageMatches(
          threadSearch.matches,
          (match) => {
            const thread = threadByMatchKey.get(threadSearchMatchKey(match));
            return thread
              ? threadSearchSubject(
                  thread,
                  searchProjectTitleOf(thread),
                  searchEnvironmentLabelOf?.(thread),
                )
              : undefined;
          },
          foldSearchQuery(threadSearchQuery),
          // oxlint-disable-next-line react/purity -- Recency ranking samples the clock when the search matches change; the compiler recomputes it only then.
          Date.now(),
          // A list filter, as on mobile: a pick would move rows unexplained.
          { picks: false },
        );
  const serverMatchByKey = new Map(
    rankedServerMatches.map((match) => [threadSearchMatchKey(match), match] as const),
  );
  const [shownMessageOrder, setShownMessageOrder] = useState<ShownOrder | null>(null);
  const messageOrder = nextShownOrder(
    shownMessageOrder,
    threadSearch.query,
    [...serverMatchByKey.keys()],
    Number.POSITIVE_INFINITY,
    { locked: searchHighlightKey !== null || threadSearch.isSettled },
  );
  if (messageOrder !== shownMessageOrder) setShownMessageOrder(messageOrder);
  const { titleMatches: threadTitleResults, contentMatches: threadContentResults } =
    searchThreadList(searchCandidates, threadSearchQuery, new Set(messageOrder.keys), undefined, {
      projectTitleOf: searchProjectTitleOf,
      ...(searchEnvironmentLabelOf === undefined
        ? {}
        : { environmentLabelOf: searchEnvironmentLabelOf }),
      // Keep the unvirtualized sidebar search list bounded when a query matches a large project name.
      titleLimit: 50,
    });
  const threadSearchResults = [...threadTitleResults, ...threadContentResults];
  // Only rows listed for their messages show one, and open find on it.
  const threadSearchMatchByKey = new Map(
    threadContentResults.flatMap((thread) => {
      const key = threadSearchMatchKey({
        environmentId: thread.environmentId,
        threadId: thread.id,
      });
      const match = serverMatchByKey.get(key);
      return match ? [[key, match] as const] : [];
    }),
  );
  const threadSearchResultKeys = threadSearchResults.map((thread) =>
    scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
  );

  // The highlight follows its thread, so rows that arrive late do not move
  // it under Enter; a new query starts at the top.
  const searchHighlightIndex =
    searchHighlightKey === null ? 0 : threadSearchResultKeys.indexOf(searchHighlightKey);
  const activeSearchResultIndex = Math.max(0, searchHighlightIndex);
  if (searchHighlightIndex < 0 && !scrollActiveSearchResult) {
    setScrollActiveSearchResult(true);
  }
  const setActiveSearchResultIndex = (index: number | ((index: number) => number)) =>
    setSearchHighlightKey(
      threadSearchResultKeys[
        typeof index === "function" ? index(activeSearchResultIndex) : index
      ] ?? null,
    );
  const moveSearchHighlight = (step: 1 | -1) => {
    const count = threadSearchResults.length;
    setScrollActiveSearchResult(true);
    setActiveSearchResultIndex((activeSearchResultIndex + step + count) % count);
  };

  const orderedThreadKeysRef = useRef(orderedThreadKeys);
  // Read changing maps/sets through refs so streamed events preserve row callbacks.
  const threadByKeyRef = useRef(threadByKey);
  const settledThreadKeysRef = useRef(settledThreadKeys);
  const snoozedThreadKeysRef = useRef(snoozedThreadKeys);

  const { draftIds, routeDraftComposer } = useSidebarDrafts(
    scopedProjectKeys,
    routeDraftIdForRows,
    draftTerminalLabels,
  );
  // Draft rows sit above the threads, so jumps and traversal reach them first.
  // Search hides them, so they drop out while it is open.
  const listedDraftIds = isSearchingThreads ? EMPTY_DRAFT_IDS : draftIds;
  const draftIdByRowKey = new Map<string, DraftId>(listedDraftIds.map((id) => [`draft:${id}`, id]));
  const orderedRowKeys = [...draftIdByRowKey.keys(), ...orderedThreadKeys];
  const [fixedThreadJumps, setFixedThreadJumps] = useLocalStorage(
    "m3:sidebar:fixed-thread-jumps",
    EMPTY_STRING_RECORD,
    FOLDER_LABELS_SCHEMA,
  );
  const fixedKeys = new Set(Object.values(fixedThreadJumps));
  const unassignedRows = orderedRowKeys.filter((key) => !fixedKeys.has(key));
  const jumpRowKeys = Array.from(
    { length: 9 },
    (_, index) => fixedThreadJumps[String(index + 1)] ?? unassignedRows.shift(),
  );
  const routeDraftRowKey = `draft:${routeDraftIdForRows}`;
  const routeRowKey = draftIdByRowKey.has(routeDraftRowKey) ? routeDraftRowKey : routeRowThreadKey;

  const browserTabs = useChatTabsStore((state) => state.tabs);
  const jumpLabelByKey = (() => {
    const mapping = new Map<string, string>();
    // Map ⌘1–⌘9 badges directly to open browser tabs so sidebar rows match tab numbers
    // (⌘1–⌘8 for tabs 1..8, and ⌘9 for the last tab when 9+ tabs are open).
    if (browserTabs.length > 0) {
      const prefix =
        typeof navigator !== "undefined" && isMacPlatform(navigator.platform) ? "⌘" : "Ctrl+";
      for (let index = 0; index < Math.min(8, browserTabs.length); index += 1) {
        const tab = browserTabs[index];
        if (!tab) continue;
        const jumpCommand = threadJumpCommandForIndex(index);
        const label =
          (jumpCommand && shortcutLabelForCommand(keybindings, jumpCommand)) ||
          `${prefix}${index + 1}`;
        mapping.set(tab.key, label);
      }
      if (browserTabs.length >= 9) {
        const lastTab = browserTabs[browserTabs.length - 1];
        if (lastTab) {
          const jumpCommand = threadJumpCommandForIndex(8);
          const label =
            (jumpCommand && shortcutLabelForCommand(keybindings, jumpCommand)) || `${prefix}9`;
          mapping.set(lastTab.key, label);
        }
      }
      return mapping;
    }
    for (const [index, rowKey] of jumpRowKeys.entries()) {
      if (rowKey === undefined) continue;
      const jumpCommand = threadJumpCommandForIndex(index);
      if (!jumpCommand) break;
      const label = shortcutLabelForCommand(keybindings, jumpCommand);
      if (label) mapping.set(rowKey, label);
    }
    return mapping;
  })();

  const navigateToThread = (threadRef: ScopedThreadRef, state?: HistoryState) => {
    if (useThreadSelectionStore.getState().selectedThreadKeys.size > 0) {
      clearSelection();
    }
    if (isMobile) {
      setOpenMobile(false);
    }
    return router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
      ...(state ? { state } : {}),
    });
  };

  const handleThreadFileDrop = async (threadRef: ScopedThreadRef, files: File[]) => {
    const landedBefore =
      router.buildLocation({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(threadRef),
      }).pathname === router.state.location.pathname;
    if (landedBefore) {
      queuePendingFileDrop({ threadRef, files });
      return;
    }

    // Hand files to the composer only once this drop's own history entry commits. Wait on that
    // entry, not navigate: TanStack leaves navigate pending when a blocker declines the push,
    // and settles it early when a later navigation starts.
    const navigationId = `sidebar-file-drop-${(nextFileDropNavigationId += 1)}`;
    const settled = Promise.withResolvers<void>();
    let queuedId: string | null = null;
    const unsubscribeCommit = router.history.subscribe(({ location }) => {
      if (location.state.sidebarFileDropId !== navigationId) return;
      if (queuedId === null) queuedId = queuePendingFileDrop({ threadRef, files });
      settled.resolve();
    });
    const unsubscribeBlocked = onNavigationBlocked(router.history, (state) => {
      if (state.sidebarFileDropId === navigationId) settled.resolve();
    });
    navigateToThread(threadRef, { sidebarFileDropId: navigationId }).catch(() => {
      if (queuedId !== null) clearPendingFileDrop(queuedId);
      settled.resolve();
    });
    await settled.promise;
    unsubscribeCommit();
    unsubscribeBlocked();
  };

  const navigateToDraft = (draftId: DraftId) => {
    clearSelection();
    if (isMobile) {
      setOpenMobile(false);
    }
    void router.navigate({ to: "/draft/$draftId", params: { draftId } });
  };

  const clearThreadSearch = () => {
    useSearchQueryHistoryStore.getState().remember(threadSearchQuery);
    setThreadSearchQuery("");
    setScrollActiveSearchResult(true);
    setSearchHighlightKey(null);
  };
  const flashSidebarElement = useStableCallback((selector: string) => {
    let attempts = 0;
    const tryLocate = () => {
      const el = document.querySelector<HTMLElement>(selector);
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        el.classList.remove("m3-sidebar-locate-flash");
        void el.offsetWidth;
        el.classList.add("m3-sidebar-locate-flash");
        window.setTimeout(() => el.classList.remove("m3-sidebar-locate-flash"), 1900);
        return;
      }
      attempts += 1;
      if (attempts < 12) window.requestAnimationFrame(tryLocate);
    };
    window.requestAnimationFrame(() => window.requestAnimationFrame(tryLocate));
  });

  const revealThreadInSidebar = (thread: EnvironmentThreadShell) => {
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (projectFolders) {
      const folder = projectFolders.find((candidate) =>
        candidate.group.memberProjects.some(
          (member) =>
            member.environmentId === thread.environmentId && member.id === thread.projectId,
        ),
      );
      if (folder) {
        const needsShowAll = folder.hiddenThreads.some(
          (hidden) => hidden.environmentId === thread.environmentId && hidden.id === thread.id,
        );
        if (folder.collapsed || needsShowAll) {
          expandProjectFolder(folder.group, needsShowAll);
        }
        if (isChatGptArchiveProject(folder.group, folder.label)) {
          let matchedArchiveFolderId: string | null = null;
          let matchedSubfolderId: string | null = null;
          for (const archiveFolder of ARCHIVE_FOLDERS) {
            if (archiveFolder.threadIds?.includes(thread.id)) {
              matchedArchiveFolderId = archiveFolder.id;
              break;
            }
            if (archiveFolder.subfolders) {
              for (const sub of archiveFolder.subfolders) {
                if (sub.threadIds.includes(thread.id)) {
                  matchedArchiveFolderId = archiveFolder.id;
                  matchedSubfolderId = sub.id;
                  break;
                }
              }
              if (matchedArchiveFolderId) break;
            }
          }
          setArchiveExpandedById((current) => ({
            ...current,
            ...(matchedArchiveFolderId
              ? {
                  [matchedArchiveFolderId]: true,
                  ...(matchedSubfolderId ? { [matchedSubfolderId]: true } : {}),
                }
              : { "m3:archive:other": true }),
          }));
        }
      }
    }
    if (settledThreadKeys.has(key) && !settledShelfExpanded) {
      expandSettledShelf();
    }
    flashSidebarElement(`[data-sidebar-row="${CSS.escape(key)}"]`);
  };

  const revealSharedChatInSidebar = (room: string, chat: string, projectId?: ProjectId) => {
    clearThreadSearch();
    if (projectId && projectFolders) {
      const folder = projectFolders.find((candidate) =>
        candidate.group.memberProjects.some((member) => member.id === projectId),
      );
      if (folder && folder.collapsed) {
        expandProjectFolder(folder.group, false);
      }
    }
    flashSidebarElement(`[data-shared-chat-key="${CSS.escape(`${room}:${chat}`)}"]`);
  };

  const selectThreadSearchResult = (thread: EnvironmentThreadShell) => {
    useSearchQueryHistoryStore.getState().remember(threadSearchQuery);
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    // A row listed for a message match opens find on it, as the palette does.
    const match = threadSearchMatchByKey.get(
      threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
    );
    const query = threadSearch.query;
    navigateToThread(ref);
    clearThreadSearch();
    revealThreadInSidebar(thread);
    if (match) openThreadFindOnQuery(scopedThreadKey(ref), findForMessageMatch(match, query));
  };
  const handleThreadSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && threadSearchResults.length === 0)
      useSearchQueryHistoryStore.getState().remember(threadSearchQuery);
    if (event.key === "Escape" && isSearchingThreads) {
      event.preventDefault();
      event.stopPropagation();
      clearThreadSearch();
      return;
    }
    if (threadSearchResults.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveSearchHighlight(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveSearchHighlight(-1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const result = threadSearchResults[activeSearchResultIndex];
      if (result) selectThreadSearchResult(result);
    }
  };

  // The ref write stops the compiler memoizing this, and every row receives it.
  const startThreadRename = useStableCallback((threadRef: ScopedThreadRef, title: string) => {
    if (!readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)) return;
    setRenamingThreadRef(threadRef);
    setRenamingTitle(title);
    renamingOriginalTitleRef.current = title;
  });
  const cancelThreadRename = () => setRenamingThreadRef(null);
  const commitThreadRename = (threadRef: ScopedThreadRef, title: string) => {
    const originalTitle = renamingOriginalTitleRef.current;
    void (async () => {
      if (!readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)) return;
      const trimmed = title.trim();
      setRenamingThreadRef(null);
      if (trimmed.length === 0) {
        toastManager.add({ type: "warning", title: gt`Thread title cannot be empty` });
        return;
      }
      if (trimmed === originalTitle) return;
      const result = await updateThreadMetadata({
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId, title: trimmed },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to rename thread`,
            description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };

  const readOpensPullRequestsInRightPanel = useStableCallback(() => routeThreadRef !== null);
  const handleThreadClick = (event: ReactMouseEvent, threadRef: ScopedThreadRef) => {
    if (isSidebarNestedLinkClick(event.target)) return;
    const isMac = isMacPlatform(navigator.platform);
    const isModClick = isMac ? event.metaKey : event.ctrlKey;
    const threadKey = scopedThreadKey(threadRef);
    const openThreadKey =
      routeRowThreadKey !== null && orderedThreadKeysRef.current.includes(routeRowThreadKey)
        ? routeRowThreadKey
        : null;
    if (isModClick || (selecting && !event.shiftKey)) {
      event.preventDefault();
      toggleThreadSelection(threadKey, selecting ? null : openThreadKey);
      return;
    }
    if (event.shiftKey) {
      event.preventDefault();
      rangeSelectTo(threadKey, orderedThreadKeysRef.current, openThreadKey);
      return;
    }
    setSelectedShared([]);
    setSelectedFolders([]);
    // macOS keeps counting quick clicks across rows, so only the open row's trailing click is a double-click.
    if (isTrailingDoubleClick(event.detail) && routeThreadKey === threadKey) {
      return;
    }
    navigateToThread(threadRef);
  };
  const handleThreadClickStable = useStableCallback(handleThreadClick);

  // Snapshot navigation before partition mutation; background parks use a null plan.
  const planForwardNavigation = (
    threadKey: string,
    coParkingKeys?: ReadonlySet<string>,
    wrap = true,
  ): (() => void) | null => {
    if (readRouteThreadKey(router) !== threadKey) return null;
    const shell = threadByKeyRef.current.get(threadKey);
    const orderedKeys = orderedThreadKeysRef.current;
    const settledKeys = settledThreadKeysRef.current;
    const snoozedKeys = snoozedThreadKeysRef.current;
    const anchorKey = routeThreadKey === threadKey ? routeRowThreadKey : null;
    const currentIndex = orderedKeys.indexOf(anchorKey ?? threadKey);
    const nextCardRefs =
      currentIndex === -1
        ? []
        : [
            ...orderedKeys.slice(currentIndex + 1),
            ...(wrap ? orderedKeys.slice(0, currentIndex) : []),
          ].flatMap((key) => {
            const thread = threadByKeyRef.current.get(key);
            return thread &&
              !settledKeys.has(key) &&
              !snoozedKeys.has(key) &&
              !coParkingKeys?.has(key)
              ? [scopeThreadRef(thread.environmentId, thread.id)]
              : [];
          });
    return () => {
      // Another client can delete, settle or snooze a candidate while the park is pending.
      const now = new Date().toISOString();
      const nextRef = nextCardRefs.find((ref) => {
        const thread = readThreadShell(ref);
        return (
          thread !== null &&
          thread.settledOverride !== "settled" &&
          !effectiveSnoozed(thread, { now })
        );
      });
      if (nextRef) navigateToThread(nextRef);
      else if (shell) void handleNewThread(scopeProjectRef(shell.environmentId, shell.projectId));
      else void router.navigate({ to: "/" });
    };
  };

  const attemptSettle = (
    threadRef: ScopedThreadRef,
    opts: { coSettlingKeys?: ReadonlySet<string> } = {},
  ) => {
    void (async () => {
      const threadKey = scopedThreadKey(threadRef);
      if (settlingThreadKeysRef.current.has(threadKey)) return;
      settlingThreadKeysRef.current.add(threadKey);
      const navigateAfterSettle = planForwardNavigation(threadKey, opts.coSettlingKeys);
      if (navigateAfterSettle) departRouteThread(threadKey);
      const result = await settleThread(threadRef);
      settlingThreadKeysRef.current.delete(threadKey);
      if (result._tag === "Failure") {
        stayOnRouteThread(threadKey);
        if (!isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Failed to settle thread`,
              description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
            }),
          );
        }
        return;
      }
      if (
        shouldNavigateAfterThreadPark({
          threadKey,
          currentThreadKey: readRouteThreadKey(router),
          action: "settle",
          now: new Date().toISOString(),
          thread: readThreadShell(threadRef),
        })
      ) {
        navigateAfterSettle?.();
      } else {
        stayOnRouteThread(threadKey);
      }
    })();
  };
  const attemptSettleStable = useStableCallback(attemptSettle);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this sidebar's settle handler in the module-level settleAndAdvance registry
  useEffect(() => registerSettleAndAdvance(attemptSettleStable), [attemptSettleStable]);
  // Send-and-next stops at the end of the list (new thread) instead of wrapping to the top.
  const planNextThreadStable = useStableCallback(
    (threadRef: ScopedThreadRef) =>
      planForwardNavigation(scopedThreadKey(threadRef), undefined, false) ?? (() => {}),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this sidebar's list order in the module-level advanceToNextThread registry
  useEffect(() => registerAdvanceToNextThread(planNextThreadStable), [planNextThreadStable]);
  const settleThreads = (threadKeys: readonly string[]) => {
    const coSettlingKeys = new Set(threadKeys);
    for (const threadKey of threadKeys) {
      const thread = threadByKeyRef.current.get(threadKey);
      if (!thread || thread.settledOverride === "settled") continue;
      attemptSettle(scopeThreadRef(thread.environmentId, thread.id), { coSettlingKeys });
    }
  };
  const attemptUnsettle = (threadRef: ScopedThreadRef) => {
    void (async () => {
      const result = await unsettleThread(threadRef);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to un-settle thread`,
            description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };
  const attemptUnsnooze = (threadRef: ScopedThreadRef) => {
    void (async () => {
      const result = await unsnoozeThread(threadRef);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to wake thread`,
            description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };
  const restrictBelowPins: Modifier = (args) =>
    restrictBelowSidebarLabel(args, dragLabelOffsetRef.current);
  const restrictCarriedRows: Modifier = (args) =>
    restrictCarriedRowsToScrollContent(args, dragCarriedRef.current);
  const dndModifiers = [
    restrictToVerticalAxis,
    restrictBelowPins,
    restrictToFirstScrollableAncestor,
    // Last: keeping the heading on screen must not push its members past the content end.
    restrictCarriedRows,
  ];
  const attachListMotionRef = (node: HTMLUListElement) => {
    threadListRef.current = node;
    const motion = createSidebarListMotion(node);
    listMotionRef.current = motion;
    motion.update(false);
    const shiftGuard = createSidebarShiftGuard(node);
    shiftGuardRef.current = shiftGuard;
    return () => {
      // Search replaces this list while the Sidebar stays mounted, and a drag
      // whose rows are gone can never drop. The compiler memoizes this callback
      // with no deps (it reads only refs), so the cleanup runs only on unmount.
      dragSensorRef.current?.cancel();
      motion.dispose();
      shiftGuard.dispose();
      if (listMotionRef.current === motion) listMotionRef.current = null;
      if (shiftGuardRef.current === shiftGuard) shiftGuardRef.current = null;
      if (threadListRef.current === node) threadListRef.current = null;
    };
  };

  const attachTreeRef = (node: HTMLUListElement) => {
    const detachMotion = attachListMotionRef(node);
    const detachTree = attachSidebarTree(node);
    return () => {
      detachTree?.();
      detachMotion();
    };
  };

  const inFolderDropRef = useRef<{
    readonly element: HTMLElement;
    readonly folderKey: string;
    readonly activeKey: string;
    readonly targetKey: string;
    readonly edge: "before" | "after";
  } | null>(null);

  const clearInFolderDrop = () => {
    clearDropEdgeAttribute(inFolderDropRef.current?.element);
    inFolderDropRef.current = null;
  };

  const resolveInFolderDrop = (point: { x: number; y: number }) => {
    const folders = projectFoldersRef.current;
    if (!folders) return null;
    const activeKey = contextDragKeyRef.current;
    if (activeKey === null || !threadListRef.current) return null;
    const sourceRow = threadListRef.current.querySelector<HTMLElement>(
      `[data-sidebar-row="${CSS.escape(activeKey)}"]`,
    );
    const sourceParent = sourceRow?.dataset.sidebarParent;
    if (!sourceParent || !sourceParent.startsWith("folder:")) return null;
    const folderKey = sourceParent.slice("folder:".length);
    const folder = folders.find((entry) => entry.group.projectKey === folderKey);
    if (!folder || isChatGptArchiveProject(folder.group, folder.label)) return null;
    const hovered = document
      .elementFromPoint(point.x, point.y)
      ?.closest<HTMLElement>("[data-sidebar-row]");
    const targetKey = hovered?.dataset.sidebarRow;
    if (
      !hovered ||
      !targetKey ||
      targetKey === activeKey ||
      targetKey.endsWith(":more") ||
      hovered.dataset.sidebarParent !== sourceParent
    ) {
      return null;
    }
    const folderThreadKeys = new Set(folder.allThreads.map(threadShellKey));
    if (!folderThreadKeys.has(activeKey) || !folderThreadKeys.has(targetKey)) return null;
    const rect = hovered.getBoundingClientRect();
    const edge: "before" | "after" = point.y < rect.top + rect.height / 2 ? "before" : "after";
    return { element: hovered, folderKey, activeKey, targetKey, edge };
  };

  // Folder rows drag out to the composer, onto another project's folder, or within their folder.
  const isContextDrag =
    projectFolders !== null ||
    dragState?.contextDrag === true ||
    dragState?.activeSection === "working";
  const dragTargetSection = isContextDrag ? null : (dragState?.targetSection ?? null);
  const finishThreadDrag = (started: boolean) => {
    dragSensorRef.current = null;
    contextDragKeyRef.current = null;
    const scroll = dragScrollRef.current;
    dragScrollRef.current = null;
    endThreadContextDrag();
    showFolderMoveTarget(null);
    clearInFolderDrop();
    if (started) {
      listMotionRef.current?.release(scroll && !scroll.outside ? scroll.labelHeight : 0);
      setDragState(null);
    }
  };
  const attachDragSensor = (sensor: SidebarPointerSensor) => {
    dragSensorRef.current = sensor;
  };
  const cancelThreadDrag = () => {
    dragSensorRef.current?.cancel();
  };
  // A dragged heading carries the listed threads of its group. The callbacks below read refs
  // only: a render value here would stop the compiler from caching them.
  const groupDragThreads = (key: string) => {
    const groupId = outlineGroupId(key);
    const section = outlineSection(key);
    // A group can list in two sections. The heading carries the rows under it only.
    return groupId === undefined
      ? []
      : [...threadByKeyRef.current.values()].filter(
          (thread) =>
            thread.group?.id === groupId &&
            sectionByThreadKeyRef.current.get(threadShellKey(thread)) === section,
        );
  };
  const contextDragThreads = (): ReadonlyArray<ScopedThreadRef> => {
    const key = contextDragKeyRef.current;
    if (key === null) return [];
    const members = groupDragThreads(key);
    if (members.length > 0)
      return members.map((member) => scopeThreadRef(member.environmentId, member.id));
    const selected = useThreadSelectionStore.getState().selectedThreadKeys;
    const keys = selected.has(key) ? [...selected] : [key];
    return keys.flatMap((candidate) => {
      const ref = parseScopedThreadKey(candidate);
      return ref ? [ref] : [];
    });
  };
  // The folder a lone thread would move to, opened in the menu's "Move to project" dialog.
  const resolveFolderMove = (point: { x: number; y: number }) => {
    const key = contextDragKeyRef.current;
    const thread = key === null ? undefined : threadByKeyRef.current.get(key);
    if (
      !thread ||
      contextDragThreads().length !== 1 ||
      !canMoveThreadWorkspace(thread) ||
      !threadRuntimeCanArchive(thread.runtime)
    ) {
      return null;
    }
    const row = document
      .elementFromPoint(point.x, point.y)
      ?.closest<HTMLElement>("[data-project-folder]");
    const group = row
      ? projectGroupsRef.current.find((group) => group.projectKey === row.dataset.projectFolder)
      : undefined;
    const members = group?.memberProjects.filter(
      (member) => member.environmentId === thread.environmentId,
    );
    if (!row || !members || members.some((member) => member.id === thread.projectId)) return null;
    const project = members.find((member) => !member.archivedAt && !member.isScratch);
    return project ? { row, thread, projectId: project.id } : null;
  };
  const showFolderMoveTarget = (row: HTMLElement | null) => {
    if (folderMoveRowRef.current === row) return;
    folderMoveRowRef.current?.removeAttribute("data-thread-move-over");
    row?.setAttribute("data-thread-move-over", "");
    folderMoveRowRef.current = row;
  };
  const pointerOutsideThreadList = (point: { x: number; y: number }) => {
    // Search results replace the thread list, so only one of them is mounted.
    const bounds = (threadListRef.current ?? searchResultsListRef.current)?.getBoundingClientRect();
    return bounds !== undefined && (point.x < bounds.left || point.x > bounds.right);
  };
  // The path out of the list often crosses dnd-kit's edge zone, which autoscrolls the sidebar.
  const restoreDragScroll = () => {
    const scroll = dragScrollRef.current;
    if (!scroll) return;
    scroll.outside = true;
    if (scroll.viewport.scrollTop !== scroll.top) scroll.viewport.scrollTop = scroll.top;
  };
  const moveThreadContextDrag = (point: { x: number; y: number }) => {
    // Search results cannot reorder, so their context preview starts inside the list.
    const contextDrag = searchResultsListRef.current !== null || pointerOutsideThreadList(point);
    setDragState((current) =>
      current === null || current.contextDrag === contextDrag
        ? current
        : { ...current, contextDrag },
    );
    const folderMove = contextDrag ? null : resolveFolderMove(point);
    showFolderMoveTarget(folderMove?.row ?? null);
    if (!contextDrag) {
      const scroll = dragScrollRef.current;
      if (scroll?.outside) {
        scroll.outside = false;
        scroll.viewport.scrollTop = scroll.top + scroll.labelHeight;
      }
      if (folderMove !== null) {
        clearInFolderDrop();
        moveThreadContextDragGhost(point, {
          title: folderMove.thread.title.trim() || gt`Thread`,
          count: 1,
        });
        return true;
      }
      const inFolderDrop = resolveInFolderDrop(point);
      if (inFolderDrop !== null) {
        if (inFolderDropRef.current && inFolderDropRef.current.element !== inFolderDrop.element) {
          inFolderDropRef.current.element.removeAttribute("data-sidebar-drop-edge");
        }
        inFolderDrop.element.setAttribute("data-sidebar-drop-edge", inFolderDrop.edge);
        inFolderDropRef.current = inFolderDrop;
        endThreadContextDrag();
        return true;
      }
      clearInFolderDrop();
      endThreadContextDrag();
      return false;
    }
    clearInFolderDrop();
    restoreDragScroll();
    const threads = contextDragThreads();
    const dragKey = contextDragKeyRef.current ?? "";
    const threadRef = parseScopedThreadKey(dragKey);
    const title =
      groupDragThreads(dragKey)[0]?.group?.name ||
      (threadRef && readThreadShell(threadRef)?.title.trim()) ||
      gt`Thread`;
    moveThreadContextDragGhost(point, { title, count: threads.length });
    return true;
  };
  const dropThreadContextDrag = (point: { x: number; y: number }) => {
    const folderMove = resolveFolderMove(point);
    if (folderMove) {
      clearInFolderDrop();
      const { thread, projectId } = folderMove;
      openThreadWorkspaceDialog(
        scopeThreadRef(thread.environmentId, thread.id),
        "project",
        projectId,
      );
      return true;
    }
    const inFolderDrop = resolveInFolderDrop(point);
    if (inFolderDrop) {
      clearInFolderDrop();
      const folder = projectFoldersRef.current?.find(
        (entry) => entry.group.projectKey === inFolderDrop.folderKey,
      );
      if (folder) {
        const currentKeys = folder.allThreads.map(threadShellKey);
        const nextKeys = reorderKeysByPlacement(
          currentKeys,
          inFolderDrop.activeKey,
          inFolderDrop.targetKey,
          inFolderDrop.edge,
          useThreadSelectionStore.getState().selectedThreadKeys,
        );
        if (nextKeys) {
          commitInFolderThreadReorder(inFolderDrop.folderKey, nextKeys);
        }
      }
      return true;
    }
    clearInFolderDrop();
    if (!pointerOutsideThreadList(point)) return false;
    restoreDragScroll();
    dropThreadContext(point, contextDragThreads());
    return true;
  };
  // useSensor memoizes options identity; fresh options rebuild DndContext and every sortable row.
  const pointerSensorOptions = {
    distance: SIDEBAR_DRAG_DISTANCE,
    onAttach: attachDragSensor,
    onFinish: finishThreadDrag,
    onMove: moveThreadContextDrag,
    onDrop: dropThreadContextDrag,
    commitReleasePosition: true,
  };
  const dndSensors = useSensors(useSensor(SidebarPointerSensor, pointerSensorOptions));
  const sectionByThreadKeyRef = useRef(sectionByThreadKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes committed list data to refs read by stable drag and sweep callbacks
  useLayoutEffect(() => {
    projectGroupsRef.current = projectGroups;
    projectFoldersRef.current = projectFolders;
    orderedThreadKeysRef.current = orderedThreadKeys;
    threadByKeyRef.current = threadByKey;
    settledThreadKeysRef.current = settledThreadKeys;
    snoozedThreadKeysRef.current = snoozedThreadKeys;
    sectionByThreadKeyRef.current = sectionByThreadKey;
  });
  const startActionSweep = useStableCallback(
    (threadRef: ScopedThreadRef, action: SidebarSweepAction, event: PointerEvent) => {
      const originKey = scopedThreadKey(threadRef);
      const originSection = sectionByThreadKeyRef.current.get(originKey);
      const canApply = (key: string) => {
        const thread = threadByKeyRef.current.get(key);
        return (
          thread !== undefined &&
          sectionByThreadKeyRef.current.get(key) === originSection &&
          serverConfigs.has(thread.environmentId)
        );
      };
      let targetKey: string | null = null;
      let sweptKeys: string[] = [];
      const sweepTo = (key: string | null) => {
        if (key === null || key === targetKey) return;
        targetKey = key;
        sweptKeys = resolveSidebarSweepKeys(orderedThreadKeysRef.current, originKey, key, canApply);
        setActionSweep({ action, keys: new Set(sweptKeys) });
      };
      dragSensorRef.current = new SidebarPointerSensor({
        active: originKey,
        event,
        options: {
          distance: SIDEBAR_DRAG_DISTANCE,
          onAttach: () => {},
          onFinish: () => {
            dragSensorRef.current = null;
            setActionSweep(null);
          },
          // Leaving the list backs out of the press: show no sweep, and a release there applies nothing.
          onMove: (point) => {
            if (!pointerOutsideThreadList(point)) return false;
            targetKey = null;
            sweptKeys = [];
            setActionSweep(null);
            return true;
          },
          onDrop: pointerOutsideThreadList,
        },
        onPending: () => {},
        onStart: () => sweepTo(originKey),
        onMove: ({ y }) =>
          sweepTo(threadListRef.current && sidebarThreadKeyAtY(threadListRef.current, y)),
        onEnd: () => {
          const keys = sweptKeys.filter(canApply);
          if (action === "settle") {
            settleThreads(keys);
            return;
          }
          for (const key of keys) {
            const ref = parseScopedThreadKey(key);
            if (ref === null) continue;
            if (action === "unsettle") attemptUnsettle(ref);
            else attemptUnsnooze(ref);
          }
        },
        onCancel: () => {},
        onAbort: () => {},
      });
    },
  );
  // Release during render when server state catches up so canonical order appears in the same frame.
  if (
    optimisticDrop !== null &&
    isOptimisticDropReleased({
      optimisticDrop,
      threads,
      pinnedKeys,
      activeKeys,
      now: snoozeNow,
    })
  ) {
    setOptimisticDrop(null);
  }
  const attemptPin = (threadRef: ScopedThreadRef) => {
    void (async () => {
      const result = await pinThread(threadRef);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to pin thread`,
            description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };
  const attemptUnpin = (
    threadRef: ScopedThreadRef,
    confirmation?: ReturnType<typeof requestThreadGroupUnpinConfirmation>,
  ) => {
    void (async () => {
      const result = await confirmAndUnpinThread(threadRef, confirmation);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to unpin thread`,
            description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };
  const pinThreadGroup = useStableCallback((outlineId: string) => {
    const outline = groupOutlines.get(outlineId);
    if (!outline) return;
    const targets = groupPinTargets(outline);
    if (!checkThreadOperations(targets)) return;
    const refs = targets.map((member) => scopeThreadRef(member.environmentId, member.id));
    if (outline.section === "pinned") {
      const confirmation = requestThreadGroupUnpinConfirmation(outline.group.name);
      for (const ref of refs) attemptUnpin(ref, confirmation);
    } else {
      // Each pin goes to the top of Pinned, so pin the last thread first.
      for (const ref of refs.toReversed()) attemptPin(ref);
    }
  });

  const handleThreadDragStart = (event: DragStartEvent) => {
    const activeKey = String(event.active.id);
    contextDragKeyRef.current = activeKey;
    // A group moves within its section only, so its drag shows no section labels.
    const draggedGroup = groupOutlines.has(activeKey);
    const activeSection =
      sectionByThreadKey.get(activeKey) ?? groupOutlines.get(activeKey)?.section;
    if (activeSection === undefined) return;
    listMotionRef.current?.suspend();
    const list = threadListRef.current;
    const viewport = list?.closest('[data-slot="scroll-area-viewport"]');
    // The labels are sized in rem, and the interface font size setting changes the root size.
    const labelHeight =
      (SIDEBAR_DRAG_LABEL_HEIGHT *
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize)) /
      16;
    // dnd-kit compensates for the headers above the lifted row once, on pickup.
    dragScrollRef.current =
      viewport && projectFolders === null && activeSection !== "working" && !draggedGroup
        ? {
            viewport,
            top: viewport.scrollTop,
            labelHeight: labelHeight * (activeSection === "pinned" ? 1 : 2),
            outside: false,
          }
        : null;
    // The lifted row stops under the label of the first section it can drop in.
    const header = list?.querySelector<HTMLElement>(
      draggedGroup && activeSection === "active"
        ? '[data-testid="sidebar-pinned-divider"]'
        : '[data-testid="sidebar-pinned-header"]',
    );
    if (list && header) {
      const listRect = list.getBoundingClientRect();
      const scale = list.offsetWidth > 0 ? listRect.width / list.offsetWidth : 1;
      dragLabelOffsetRef.current =
        header.getBoundingClientRect().top -
        listRect.top +
        (draggedGroup ? 0 : labelHeight * scale);
    } else {
      dragLabelOffsetRef.current = 0;
    }
    const heading = draggedGroup
      ? list?.querySelector(`[data-sidebar-row="${CSS.escape(activeKey)}"]`)?.closest("li")
      : null;
    let carried = null;
    if (heading && viewport) {
      const members = new Set(groupOutlines.get(activeKey)!.members.map(threadShellKey));
      let last: Element = heading;
      for (
        let row = heading.nextElementSibling;
        row instanceof HTMLElement && members.has(row.dataset.threadItem ?? "");
        row = row.nextElementSibling
      ) {
        last = row;
      }
      carried = {
        height: last.getBoundingClientRect().bottom - heading.getBoundingClientRect().bottom,
        contentHeight: viewport.scrollHeight,
      };
    }
    dragCarriedRef.current = carried;
    setDragState({
      activeKey,
      activeSection,
      targetSection: activeSection,
      targetGroup: outlines.get(activeKey)?.group.id ?? null,
      contextDrag: false,
      occurredAt: new Date().toISOString(),
      activationY:
        event.activatorEvent instanceof PointerEvent ? event.activatorEvent.clientY : null,
    });
  };
  const hasProjectFolders = projectFolders !== null && projectFolders.length > 0;
  // Subscribe to draft content only when an otherwise empty sidebar could toggle its empty state.
  const canShowEmptyState =
    !isSearchingThreads &&
    !hasProjectFolders &&
    pinnedThreads.length + activeThreads.length + workingThreads.length + snoozedThreads.length ===
      0 &&
    (settledCount === 0 || scopedProjectGroups.length > 0);
  const showEmptyState = useComposerDraftStore(
    (store) =>
      canShowEmptyState &&
      !Object.entries(store.draftThreadsByThreadKey).some(
        ([draftKey, session]) =>
          session.promotedTo == null &&
          (scopedProjectKeys === null ||
            scopedProjectKeys.has(`${session.environmentId}:${session.projectId}`)) &&
          (draftTerminalLabel(session, draftTerminalLabels) !== null ||
            composerDraftHasUserContent(store.draftsByThreadKey[draftKey])),
      ),
  );
  const sidebarListItemsFresh = ((): readonly SidebarListItem[] => {
    const rowsOf = (
      list: readonly EnvironmentThreadShell[],
      section: SidebarSection,
    ): SidebarListItem[] =>
      list.flatMap((thread): SidebarListItem[] => {
        const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
        const outline = outlines.get(key);
        if (!outline) return [{ kind: "thread", key, section }];
        const group = outline.group.id;
        return [
          ...(outline.members[0] === thread
            ? [
                {
                  kind: "group" as const,
                  key: outline.id,
                  section,
                  group,
                  ...(outline.collapsed ? { collapsed: true as const } : {}),
                },
              ]
            : []),
          {
            kind: "thread",
            key,
            section,
            group,
            // A collapsed group keeps the open thread's row, so the user can see where they are.
            ...(outline.collapsed && key !== routeRowThreadKey ? { hidden: true } : {}),
          },
        ];
      });
    // Boring mode keeps a pinned open project or one the user filtered to, so it can start a thread.
    if (
      !hasProjectFolders &&
      pinnedThreads.length +
        activeThreads.length +
        workingThreads.length +
        snoozedThreads.length +
        settledCount ===
        0
    ) {
      return [];
    }
    const items: SidebarListItem[] = [{ kind: "marker", marker: "pinned-header" }];
    const pinnedRows = rowsOf(pinnedThreads, "pinned");
    items.push(...pinnedRows);
    items.push({ kind: "marker", marker: "pinned-divider" });
    const activeRows = rowsOf(activeThreads, "active");
    items.push({ kind: "marker", marker: "active-placeholder" });
    items.push(...activeRows);
    if (workingThreads.length > 0) {
      items.push({ kind: "marker", marker: "working-header" });
      items.push(...rowsOf(visibleWorkingThreads, "working"));
    }
    if (snoozedThreads.length > 0) {
      items.push({ kind: "marker", marker: "snoozed-header" });
      items.push(...rowsOf(visibleSnoozedThreads, "snoozed"));
    }
    items.push({ kind: "marker", marker: "settled-header" });
    const settledRows = rowsOf(renderedSettledThreads, "settled");
    items.push({ kind: "marker", marker: "settled-placeholder" });
    items.push(...settledRows);
    return items;
  })();
  // Preserve the list while streamed updates leave order unchanged to retain row memoization.
  const sidebarListItemsKey = sidebarListItemsFresh
    .map((item) =>
      item.kind === "marker"
        ? item.marker
        : item.section +
          ":" +
          item.key +
          (item.kind === "thread" && item.group
            ? ":" + item.group + (item.hidden ? ":hidden" : "")
            : item.kind === "group" && item.collapsed
              ? ":collapsed"
              : ""),
    )
    .join("\n");
  const [sidebarListItemsState, setSidebarListItems] = useState(sidebarListItemsFresh);
  const [sidebarListItemsKeyState, setSidebarListItemsKeyState] = useState(sidebarListItemsKey);
  let sidebarListItems = sidebarListItemsState;
  if (sidebarListItemsKeyState !== sidebarListItemsKey) {
    setSidebarListItemsKeyState(sidebarListItemsKey);
    setSidebarListItems(sidebarListItemsFresh);
    // Update the local list too; threadByKey already omits rows moved into collapsed shelves.
    sidebarListItems = sidebarListItemsFresh;
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the dnd-kit drag sensor when the dragged row leaves the list
  useEffect(() => {
    if (
      dragState !== null &&
      !sidebarListItems.some((item) => item.kind !== "marker" && item.key === dragState.activeKey)
    ) {
      cancelThreadDrag();
    }
  }, [cancelThreadDrag, dragState, sidebarListItems]);
  // Only order, section, or draft changes need layout reads and motion.
  const listMotionLayoutKey = [
    sidebarListItemsKey,
    projectFolders
      ?.map(
        (folder) =>
          `${folder.group.projectKey}:${folder.canShowLess}:${folder.threads.map(threadShellKey).join(",")}`,
      )
      .join("\n") ?? "",
    draftIds.join("\n"),
  ].join("\0");
  const listMotionAnimate = dragState === null && sidebarListItems.length + draftIds.length > 0;
  // Cache on both fields so layout-key changes trigger the effect even when animate is unchanged.
  const listMotionPass = { layoutKey: listMotionLayoutKey, animate: listMotionAnimate };
  const shelfLayoutKey = [
    workingShelfExpanded,
    snoozedShelfExpanded,
    settledShelfExpanded,
    showEmptyState,
  ].join(":");
  const previousShelfLayoutKeyRef = useRef(shelfLayoutKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records moved rows and updates list motion after each layout-affecting commit
  useLayoutEffect(() => {
    shiftGuardRef.current?.update();
    // Expanding a shelf or hiding the empty state shifts offsets even for stationary rows.
    const shelvesUnchanged = previousShelfLayoutKeyRef.current === shelfLayoutKey;
    previousShelfLayoutKeyRef.current = shelfLayoutKey;
    listMotionRef.current?.update(listMotionPass.animate && shelvesUnchanged);
  }, [listMotionPass, shelfLayoutKey]);
  const handleThreadDragOver = (event: DragOverEvent) => {
    const target = event.over
      ? resolveSidebarDropTarget(sidebarListItems, String(event.active.id), String(event.over.id))
      : null;
    const targetSection = target?.section ?? null;
    const targetGroup = target?.group ?? null;
    setDragState((current) =>
      current === null ||
      current.activeKey !== String(event.active.id) ||
      (current.targetSection === targetSection && current.targetGroup === targetGroup)
        ? current
        : { ...current, targetSection, targetGroup },
    );
  };

  // Keep non-drag orders constant to preserve sorting strategy and row identity during streaming.
  const draggedSettledOrder =
    dragState === null
      ? NO_DRAGGED_ORDER
      : resolveDraggedSettledOrder(dragState, threadByKey, settledThreads);
  const operableEnvironments = useEnvironmentsWithScope(
    connectedEnvironmentIds.map((environmentId) => ({ environmentId })),
    AuthOrchestrationOperateScope,
  );
  const reorderableKeys = new Set(
    [...draggableThreadKeys].filter((key) => {
      const thread = threadByKey.get(key);
      return thread && operableEnvironments.has(thread.environmentId);
    }),
  );
  const draggedKey = dragState?.activeKey;
  const dragActivationY = dragState?.activationY;
  // What dropping the dragged row on `overId` does. Null when the drop changes nothing.
  const planDrop = (activeKey: string, overId: string) => {
    const target = resolveSidebarDropTarget(sidebarListItems, activeKey, overId);
    if (target === null) return null;
    const outline = groupOutlines.get(activeKey);
    if (outline) {
      const pinned = target.section === "pinned";
      const order = pinned ? target.pinnedOrder : target.activeOrder;
      const current = pinned ? pinnedKeys : activeKeys;
      if (order.every((key, index) => key === current[index])) return null;
      // Unpinned members of a pinned group follow its pinned members and hold no place of their own.
      const members = outline.members.filter((member) => !pinned || member.pinnedAt != null);
      const assignments = planSidebarGroupMove({
        members: members.map(threadShellKey),
        target,
        keysById: pinned ? pinnedKeysById : activeKeysById,
        reorderableKeys,
      });
      const thread = members[0];
      if (!assignments || !thread) return null;
      return {
        target,
        thread,
        source: outline.section,
        group: undefined,
        plan: pinned
          ? ({ kind: "reorder-pinned", order, assignments } as const)
          : ({
              kind: "move-active",
              order,
              assignments,
              unpin: false,
              unsettle: false,
              unsnooze: false,
            } as const),
      };
    }
    const thread = threadByKey.get(activeKey);
    const listed = sectionByThreadKey.get(activeKey);
    if (thread === undefined || listed === undefined) return null;
    // An unpinned member of a pinned group lists under Pinned. A drop there pins it.
    const source = listed === "pinned" && thread.pinnedAt == null ? "active" : listed;
    const plan = planSidebarThreadDrop({
      activeKey,
      activeSection: source,
      activePinned: thread.pinnedAt != null,
      activeSettled: thread.settledOverride === "settled",
      supportsSettlement: serverConfigs.has(thread.environmentId),
      target,
      pinnedOrder: pinnedKeys,
      pinnedKeysById,
      reorderableKeys,
      activeOrder: activeKeys,
      activeKeysById,
    });
    // A pin with no key goes to the top of Pinned, and the thread's group would go with it.
    if (
      (listed === "pinned" || target.group !== null) &&
      plan.kind === "pin" &&
      plan.orderKey === undefined
    )
      return null;
    const from = thread.group?.id ?? null;
    const to = target.group === null ? null : groupOutlinesByGroup.get(target.group)?.group;
    // A thread that comes back from Snoozed or Settled keeps its group wherever it lands.
    const group =
      to === undefined ||
      target.group === from ||
      (listed !== "pinned" && listed !== "active") ||
      !reorderableKeys.has(activeKey) ||
      !readEnvironmentThreadGroupsEnabled(thread.environmentId)
        ? undefined
        : { from, to };
    if (plan.kind === "none") {
      // No plan also means the order could not be written. Only a drop that keeps the order and
      // leaves the group's first place alone can change the group with no key write.
      const order = target.section === "pinned" ? target.pinnedOrder : target.activeOrder;
      const current = target.section === "pinned" ? pinnedKeys : activeKeys;
      if (
        group === undefined ||
        target.section !== source ||
        target.heir !== undefined ||
        order.length !== current.length ||
        order.some((key, index) => key !== current[index])
      )
        return null;
    }
    return { target, thread, source, group, plan };
  };
  const dndCollisionDetection =
    draggedKey === undefined
      ? createSidebarCollisionDetection(() => true)
      : createSidebarCollisionDetection((id) => planDrop(draggedKey, id) !== null, {
          items: sidebarListItems,
          activationY: dragActivationY ?? null,
        });
  const handleThreadDragEnd = (event: DragEndEvent) => {
    // Dragging a chat horizontally out past the sidebar pops it into its own window.
    if (threadPopoutsSupported && threadPopoutWindowsEnabled && event.delta.x > 120) {
      const draggedKey = String(event.active.id);
      const draggedThread = threadByKey.get(draggedKey);
      if (draggedThread) {
        const sidebarEl =
          document.querySelector<HTMLElement>('[data-slot="sidebar-inner"]') ??
          document.querySelector<HTMLElement>('[data-slot="sidebar"]');
        const activator = event.activatorEvent;
        const startX =
          activator && "clientX" in activator && typeof activator.clientX === "number"
            ? activator.clientX
            : null;
        const releaseX = startX === null ? null : startX + event.delta.x;
        const sidebarRight = sidebarEl?.getBoundingClientRect().right ?? null;
        if (
          (releaseX !== null && sidebarRight !== null && releaseX > sidebarRight + 40) ||
          (event.over == null && (event.collisions?.length ?? 0) === 0 && event.delta.x > 180)
        ) {
          popOutThread(scopeThreadRef(draggedThread.environmentId, draggedThread.id));
          return;
        }
      }
    }
    if (projectFolders !== null) return;
    // dnd-kit publishes `over` in an effect, one commit behind the measured collisions.
    const overId = event.collisions?.[0]?.id ?? event.over?.id;
    const planned = overId === undefined ? null : planDrop(String(event.active.id), String(overId));
    if (planned === null) return;
    const { plan, target, thread: activeThread, group } = planned;
    const activeKey = threadShellKey(activeThread);
    const threadRef = scopeThreadRef(activeThread.environmentId, activeThread.id);
    if (plan.kind === "settle" && settlingThreadKeysRef.current.has(activeKey)) return;
    const assignments =
      plan.kind === "pin"
        ? [
            ...(plan.orderKey === undefined ? [] : [{ id: activeKey, orderKey: plan.orderKey }]),
            ...plan.extraAssignments,
          ]
        : plan.kind === "reorder-pinned" || plan.kind === "move-active"
          ? plan.assignments
          : [];
    if (
      !checkThreadOperations(
        [activeKey, ...assignments.map(({ id }) => id)].flatMap((key) => {
          const thread = threadByKey.get(key);
          return thread ? [thread] : [];
        }),
      )
    )
      return;
    const drop = {
      key: activeKey,
      sourceSection: planned.source,
      section: target.section,
      occurredAt: new Date().toISOString(),
      clearsSnooze:
        plan.kind === "pin" ||
        plan.kind === "settle" ||
        (plan.kind === "move-active" && plan.unsnooze),
      order:
        plan.kind === "settle"
          ? null
          : plan.kind !== "none"
            ? plan.order
            : target.section === "pinned"
              ? target.pinnedOrder
              : target.activeOrder,
      // Stored keys, not sort keys: an unpinned row gaining its implied key is not a foreign write.
      keysAtDrop:
        target.section === "active"
          ? new Map([...threadByKey].map(([key, thread]) => [key, thread.activeOrderKey ?? null]))
          : pinnedKeysById,
      assignedKeys: new Map(assignments.map(({ id, orderKey }) => [id, orderKey])),
      ...(group ? { group } : {}),
    };
    setOptimisticDrop(drop);
    void (async () => {
      const run = async (
        operation: Promise<AtomCommandResult<unknown, unknown>>,
        title: string,
      ) => {
        const result = await operation;
        if (result._tag === "Success") return true;
        setOptimisticDrop((current) => (current === drop ? null : current));
        if (!isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title,
              description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
            }),
          );
        }
        return false;
      };
      switch (plan.kind) {
        case "settle": {
          settlingThreadKeysRef.current.add(activeKey);
          const navigateAfterSettle = planForwardNavigation(activeKey);
          if (navigateAfterSettle) departRouteThread(activeKey);
          const settled = await run(settleThread(threadRef), gt`Failed to settle thread`).finally(
            () => settlingThreadKeysRef.current.delete(activeKey),
          );
          if (
            settled &&
            shouldNavigateAfterThreadPark({
              threadKey: activeKey,
              currentThreadKey: readRouteThreadKey(router),
              action: "settle",
              now: new Date().toISOString(),
              thread: readThreadShell(threadRef),
            })
          )
            navigateAfterSettle?.();
          else stayOnRouteThread(activeKey);
          return;
        }
        case "move-active":
          if (plan.unpin && !(await run(unpinThread(threadRef), gt`Failed to unpin thread`)))
            return;
          if (
            plan.unsettle &&
            !(await run(unsettleThread(threadRef), gt`Failed to un-settle thread`))
          )
            return;
          if (plan.unsnooze && !(await run(unsnoozeThread(threadRef), gt`Failed to wake thread`)))
            return;
          break;
        case "pin":
          if (
            !(await run(
              pinThread(threadRef, plan.orderKey === undefined ? {} : { orderKey: plan.orderKey }),
              gt`Failed to pin thread`,
            ))
          )
            return;
          break;
        case "reorder-pinned":
        case "none":
          break;
      }
      const keyWrites =
        plan.kind === "pin" ? plan.extraAssignments : plan.kind === "none" ? [] : plan.assignments;
      for (const assignment of keyWrites) {
        const thread = threadByKey.get(assignment.id);
        if (thread === undefined) continue;
        const ref = scopeThreadRef(thread.environmentId, thread.id);
        if (
          !(await run(
            plan.kind === "move-active"
              ? reorderActiveThread(ref, assignment.orderKey)
              : // An unpinned member of a pinned group has no key to reorder. The key pins it.
                thread.pinnedAt == null
                ? pinThread(ref, { orderKey: assignment.orderKey })
                : reorderPinnedThread(ref, assignment.orderKey),
            plan.kind === "move-active"
              ? gt`Failed to reorder active threads`
              : gt`Failed to reorder pinned threads`,
          ))
        )
          return;
      }
      if (group) {
        await run(
          setThreadGroup({
            environmentId: activeThread.environmentId,
            input: {
              threadId: activeThread.id,
              group: group.to,
              expectedGroup: activeThread.group ?? null,
            },
          }),
          gt`Failed to update the thread group`,
        );
      }
    })();
  };
  const performSnooze = async (
    threadRef: ScopedThreadRef,
    preset: Pick<SnoozePreset, "snoozedUntil">,
    opts: { coSnoozingKeys?: ReadonlySet<string> } = {},
  ) => {
    const threadKey = scopedThreadKey(threadRef);
    if (snoozingThreadKeysRef.current.has(threadKey)) {
      return { status: "skipped" } as const;
    }
    snoozingThreadKeysRef.current.add(threadKey);
    const navigateAfterSnooze = planForwardNavigation(threadKey, opts.coSnoozingKeys);
    if (navigateAfterSnooze) departRouteThread(threadKey);
    const result = await snoozeThread(threadRef, preset.snoozedUntil);
    snoozingThreadKeysRef.current.delete(threadKey);
    if (result._tag === "Failure") {
      stayOnRouteThread(threadKey);
      return isAtomCommandInterrupted(result)
        ? ({ status: "interrupted" } as const)
        : ({ status: "failure", error: squashAtomCommandFailure(result) } as const);
    }
    if (
      shouldNavigateAfterThreadPark({
        threadKey,
        currentThreadKey: readRouteThreadKey(router),
        action: "snooze",
        now: new Date().toISOString(),
        thread: readThreadShell(threadRef),
      })
    ) {
      navigateAfterSnooze?.();
    } else {
      stayOnRouteThread(threadKey);
    }
    return { status: "success" } as const;
  };
  const attemptSnooze = useStableCallback(
    (
      threadRef: ScopedThreadRef,
      preset: Pick<SnoozePreset, "snoozedUntil">,
      opts: { coSnoozingKeys?: ReadonlySet<string> } = {},
    ) => {
      void (async () => {
        const outcome = await performSnooze(threadRef, preset, opts);
        if (outcome.status === "failure") {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Failed to snooze thread`,
              description: thrownErrorMessage(outcome.error, m) ?? gt`An error occurred.`,
            }),
          );
          return;
        }
      })();
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this sidebar's snooze handler in the module-level snoozeAndAdvance registry
  useEffect(() => registerSnoozeAndAdvance(attemptSnooze), [attemptSnooze]);

  const snoozeThreads = async (
    selectedThreads: readonly EnvironmentThreadShell[],
    preset: Pick<SnoozePreset, "snoozedUntil">,
  ) => {
    if (!checkThreadOperations(selectedThreads, true)) return;
    const coSnoozingKeys = new Set(selectedThreads.map(threadShellKey));
    clearSelection();
    const outcomes = await Promise.all(
      selectedThreads.map(async (thread) => {
        const threadRef = scopeThreadRef(thread.environmentId, thread.id);
        const outcome = await performSnooze(threadRef, preset, { coSnoozingKeys });
        return { outcome, threadRef };
      }),
    );
    const snoozedThreadRefs = outcomes.flatMap(({ outcome, threadRef }) =>
      outcome.status === "success" ? [threadRef] : [],
    );
    const failures = outcomes.flatMap(({ outcome }) =>
      outcome.status === "failure" ? [outcome.error] : [],
    );

    if (failures.length > 0) {
      const firstError = failures[0];
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title:
            snoozedThreadRefs.length > 0
              ? gt`${plural(
                  { count: failures.length },
                  {
                    one: part`Failed to snooze ${{ count: failures.length }} thread`,
                    other: part`Failed to snooze ${{ count: failures.length }} threads`,
                  },
                )}`
              : gt`Failed to snooze threads`,
          description: thrownErrorMessage(firstError, m) ?? gt`An error occurred.`,
        }),
      );
    }
  };

  const handleMultiSelectContextMenu = useStableCallback(
    async (position: { x: number; y: number }, source: ContextMenuSource) => {
      const api = readLocalApi();
      if (!api) return;
      const selectedThreadKeys = [...useThreadSelectionStore.getState().selectedThreadKeys];
      const threadKeys = selectedThreadKeys.filter((threadKey) =>
        threadByKeyRef.current.has(threadKey),
      );
      if (threadKeys.length === 0) return;
      const count = threadKeys.length;
      const selectionNow = new Date();
      const selectedThreads = threadKeys.flatMap((threadKey) => {
        const thread = threadByKeyRef.current.get(threadKey);
        return thread ? [thread] : [];
      });
      const settlingThreads = selectedThreads.filter(
        (thread) => thread.settledOverride !== "settled",
      );
      const canSnoozeSelection = selectedThreads.every(
        (thread) =>
          serverConfigs.has(thread.environmentId) &&
          canSnooze(thread, { now: selectionNow.toISOString() }),
      );
      const titleRegenerationThreads = selectedThreads.filter((thread) =>
        serverConfigs.has(thread.environmentId),
      );
      const regeneratableTitleThreads = titleRegenerationThreads.filter(
        (thread) => thread.titleRegeneration == null,
      );
      const titleRegenerationMenuItem = buildBulkTitleRegenerationContextMenuItem({
        supportedCount: titleRegenerationThreads.length,
        actionableCount: regeneratableTitleThreads.length,
      });
      const pinnedSelectedThreads = selectedThreads.filter(
        (thread) => serverConfigs.has(thread.environmentId) && thread.pinnedAt != null,
      );
      const unpinMenuItem = buildBulkUnpinContextMenuItem({
        pinnedCount: pinnedSelectedThreads.length,
      });
      // Same rule as the single-thread menu: only a settled, completed run can be marked unread.
      const markUnreadThreads = selectedThreads.filter(
        (thread) =>
          canMarkLatestRunUnread(thread.latestRun) && threadRuntimeCanArchive(thread.runtime),
      );
      // Presets sync across environments, so the first selected thread's stand for all.
      const menuOpenedAt = new Date();
      const snoozePresets = resolveSnoozePresets(
        menuOpenedAt,
        timestampFormat,
        selectedThreads[0]!.environmentId,
      );
      const sidebarProjectRank = new Map<string, number>();
      if (projectFolders) {
        projectFolders.forEach((folder, idx) => {
          for (const member of folder.group.memberProjects) {
            sidebarProjectRank.set(`${member.environmentId}:${member.id}`, idx);
          }
        });
      }
      const seenNoProject = { added: false };
      const destinations = projects
        .filter((p) => {
          if (p.archivedAt) return false;
          const isScratchLike = isNoProjectScratch({
            isScratch: p.isScratch,
            displayName: p.title,
          });
          if (isScratchLike) {
            if (seenNoProject.added) return false;
            seenNoProject.added = true;
          }
          return selectedThreads.every(
            (t) =>
              t.environmentId === p.environmentId &&
              t.projectId !== p.id &&
              threadRuntimeCanArchive(t.runtime) &&
              canMoveThreadWorkspace(t),
          );
        })
        .toSorted((a, b) => {
          const aScratch = isNoProjectScratch({ isScratch: a.isScratch, displayName: a.title });
          const bScratch = isNoProjectScratch({ isScratch: b.isScratch, displayName: b.title });
          if (aScratch !== bScratch) return aScratch ? -1 : 1;
          const aRank =
            sidebarProjectRank.get(`${a.environmentId}:${a.id}`) ?? Number.MAX_SAFE_INTEGER;
          const bRank =
            sidebarProjectRank.get(`${b.environmentId}:${b.id}`) ?? Number.MAX_SAFE_INTEGER;
          if (aRank !== bRank) return aRank - bRank;
          return a.title.localeCompare(b.title, undefined, { numeric: true });
        });
      const groups = joinableGroups(selectedThreads);
      const clicked = await settlePromise(() =>
        api.contextMenu.show(
          // Same groups as the single-thread menu: status, edit and organize, remove.
          joinMenuGroups([
            [
              ...(unpinMenuItem
                ? [{ ...unpinMenuItem, disabled: !canOperateThreads(pinnedSelectedThreads) }]
                : []),
              ...(canSnoozeSelection
                ? [
                    {
                      id: "snooze",
                      label: gt`Snooze (${{ count }})`,
                      disabled: !canOperateThreads(selectedThreads, true),
                      children: [
                        ...snoozePresets.map((preset) => ({
                          id: `snooze:${preset.id}`,
                          label: preset.label,
                          detail: preset.whenLabel,
                          disabled: !canOperateThreads(selectedThreads, true),
                        })),
                        {
                          id: "snooze:custom",
                          label: gt`Custom…`,
                          separatorBefore: snoozePresets.length > 0,
                          disabled: !canOperateThreads(selectedThreads, true),
                        },
                      ],
                    },
                  ]
                : []),
              {
                id: "settle",
                label: gt`Settle (${{ count: settlingThreads.length }})`,
                disabled: settlingThreads.length === 0 || !canOperateThreads(settlingThreads, true),
              },
              ...(markUnreadThreads.length > 0
                ? [
                    {
                      id: "mark-unread",
                      label: gt`Mark unread (${{ count: markUnreadThreads.length }})`,
                    },
                  ]
                : []),
            ],
            [
              ...(destinations.length
                ? [
                    {
                      id: "move",
                      label: gt`Move to project`,
                      children: destinations.map((p) => ({ id: "move:" + p.id, label: p.title })),
                    },
                  ]
                : []),
              {
                id: "archive",
                label: gt`Archive`,
                disabled:
                  !canOperateThreads(selectedThreads) ||
                  !selectedThreads.every((t) => threadRuntimeCanArchive(t.runtime)),
              },
              ...(titleRegenerationMenuItem
                ? [
                    {
                      ...titleRegenerationMenuItem,
                      disabled:
                        titleRegenerationMenuItem.disabled ||
                        !canOperateThreads(regeneratableTitleThreads),
                    },
                  ]
                : []),
              ...(groups
                ? buildGroupMenuItems({
                    grouped: selectedThreads.some((thread) => thread.group),
                    groups,
                    disabled: !canOperateThreads(selectedThreads),
                  })
                : []),
            ],
            [
              {
                id: "delete",
                label: gt`Delete (${{ count }})`,
                destructive: true,
                disabled: !canOperateThreads(selectedThreads),
              },
            ],
          ]),
          position,
          source,
        ),
      );
      if (clicked._tag === "Failure" || clicked.value === null) return;
      const actionTargets =
        clicked.value === "unpin"
          ? pinnedSelectedThreads
          : clicked.value === "regenerate-title"
            ? regeneratableTitleThreads
            : clicked.value === "settle"
              ? settlingThreads.flatMap((thread) => {
                  const current = threadByKeyRef.current.get(
                    scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
                  );
                  return current && current.settledOverride !== "settled" ? [current] : [];
                })
              : selectedThreads;
      if (clicked.value === "settle" && actionTargets.length === 0) return;
      if (
        clicked.value !== "mark-unread" &&
        !checkThreadOperations(actionTargets, isThreadTriageAction(clicked.value))
      )
        return;
      const destination = destinations.find((p) => "move:" + p.id === clicked.value);
      if (destination || clicked.value === "archive") {
        for (const thread of selectedThreads) {
          const result = destination
            ? await moveWorkspace({
                environmentId: thread.environmentId,
                input: {
                  threadId: thread.id,
                  target: { type: "project", projectId: destination.id },
                },
              })
            : await archiveThread(scopeThreadRef(thread.environmentId, thread.id));
          if (result._tag === "Failure") {
            toastManager.add({
              type: "error",
              title: destination
                ? gt`Could not change the workspace.`
                : gt`Failed to archive thread`,
            });
            return;
          }
          removeFromSelection([threadShellKey(thread)]);
        }
        clearSelection();
        return;
      }
      // Read again: a group can be renamed or removed while the menu is open.
      const joined = joinableGroups(selectedThreads)?.find(
        (g) => clicked.value === `group:${g.id}`,
      );
      if (joined || clicked.value === "group" || clicked.value === "ungroup") {
        clearSelection();
        if (joined)
          void setThreadGroups(selectedThreads.map((thread) => ({ thread, group: joined })));
        else if (clicked.value === "group")
          openThreadGroupDialog({ kind: "add", threads: selectedThreads });
        else void setThreadGroups(ungrouped(selectedThreads));
        return;
      }
      if (clicked.value?.startsWith("snooze:")) {
        const preset =
          clicked.value === "snooze:custom"
            ? await requestCustomSnooze()
            : pickSnoozePreset(
                snoozePresets,
                clicked.value.slice("snooze:".length),
                timestampFormat,
                selectedThreads[0]!.environmentId,
              );
        if (preset) {
          await snoozeThreads(selectedThreads, preset);
        }
        return;
      }
      if (clicked.value === "unpin") {
        for (const thread of pinnedSelectedThreads) {
          attemptUnpin(scopeThreadRef(thread.environmentId, thread.id));
        }
        clearSelection();
        return;
      }
      if (clicked.value === "regenerate-title") {
        clearSelection();
        const toast = titleRegenerationToast(
          await Promise.all(
            regeneratableTitleThreads.map((thread) =>
              regenerateThreadTitle({
                environmentId: thread.environmentId,
                input: { threadId: thread.id },
              }),
            ),
          ),
        );
        if (toast) toastManager.add(toast);
        return;
      }
      if (clicked.value === "settle") {
        settleThreads(
          actionTargets.map((thread) =>
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
          ),
        );
        clearSelection();
        return;
      }
      if (clicked.value === "mark-unread") {
        for (const thread of markUnreadThreads) {
          markThreadUnread(scopeThreadRef(thread.environmentId, thread.id));
        }
        clearSelection();
        return;
      }
      if (clicked.value !== "delete") return;
      if (
        !checkThreadOperations(
          threadKeys.flatMap((threadKey) => {
            const thread = threadByKeyRef.current.get(threadKey);
            return thread ? [thread] : [];
          }),
        )
      )
        return;
      const toTrash: Array<{
        environmentId: EnvironmentId;
        parentThreadId: ThreadId | null;
        threadId: ThreadId;
        title: string;
        threadKey: string;
      }> = [];
      const toDeleteNow: string[] = [];
      for (const threadKey of threadKeys) {
        const thread = threadByKeyRef.current.get(threadKey);
        if (!thread) continue;
        if (thread.latestUserMessageAt !== null) {
          toTrash.push({
            environmentId: thread.environmentId,
            parentThreadId:
              thread.lineage.sideChat === true ? (thread.lineage.parentThreadId ?? null) : null,
            threadId: thread.id,
            title: thread.title,
            threadKey,
          });
        } else {
          toDeleteNow.push(threadKey);
        }
      }
      for (const entry of toTrash) {
        moveThreadToTrash({
          environmentId: entry.environmentId,
          parentThreadId: entry.parentThreadId,
          threadId: entry.threadId,
          title: entry.title,
        });
        closeThreadPopout(scopeThreadRef(entry.environmentId, entry.threadId));
      }
      if (toTrash.length > 0) {
        const toastId = toastManager.add({
          type: "info",
          title:
            toTrash.length === 1
              ? gt`Moved to Recently deleted`
              : gt`Moved ${{ count: toTrash.length }} threads to Recently deleted`,
          description:
            toTrash.length === 1
              ? gt`"${{ title: toTrash[0]!.title }}" will be kept for 30 days.`
              : gt`Kept for 30 days before permanent deletion.`,
          actionProps: {
            children: gt`Undo`,
            onClick: () => {
              for (const entry of toTrash) {
                restoreThreadFromTrash(entry.environmentId, entry.threadId);
              }
              toastManager.close(toastId);
            },
          },
        });
      }
      const deletedThreadKeys = new Set<string>(toTrash.map((entry) => entry.threadKey));
      let firstFailure: unknown = null;
      if (toDeleteNow.length > 0) {
        const res = await deleteSelectedThreadEntries({
          entries: toDeleteNow.map((threadKey) => ({ threadKey })),
          delete: async ({ threadKey }, deletedSoFar) => {
            const thread = threadByKeyRef.current.get(threadKey);
            if (!thread) return null;
            return deleteThread(scopeThreadRef(thread.environmentId, thread.id), {
              deletedThreadKeys: deletedSoFar,
            });
          },
        });
        for (const key of res.deletedThreadKeys) deletedThreadKeys.add(key);
        firstFailure = res.firstFailure;
      }
      if (firstFailure !== null) {
        const firstError = squashAtomCommandFailure(
          firstFailure as Parameters<typeof squashAtomCommandFailure>[0],
        );
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to delete threads`,
            description: thrownErrorMessage(firstError, m) ?? gt`An error occurred.`,
          }),
        );
      }
      removeFromSelection(
        getThreadKeysToDeselectAfterDelete(selectedThreadKeys, deletedThreadKeys, (threadKey) => {
          const threadRef = parseScopedThreadKey(threadKey);
          return threadRef !== null && readThreadShell(threadRef) !== null;
        }),
      );
    },
  );

  const handleDraftContextMenu = useStableCallback(
    (draftId: DraftId, position: { x: number; y: number }, source: ContextMenuSource) => {
      void (async () => {
        const api = readLocalApi();
        const session = useComposerDraftStore.getState().getDraftSession(draftId);
        if (!api || !session || session.promotedTo) return;
        const projectGroup = projectGroupsRef.current.find((group) =>
          group.memberProjectRefs.some(
            (ref) =>
              ref.environmentId === session.environmentId && ref.projectId === session.projectId,
          ),
        );
        const workspacePath =
          session.worktreePath ??
          projectByKey.get(`${session.environmentId}:${session.projectId}`)?.workspaceRoot;
        const clicked = await settlePromise(() =>
          api.contextMenu.show(
            buildDraftActionMenuItems({
              hasPath: Boolean(workspacePath),
              hasBranch: Boolean(session.branch),
              hasProject: projectGroup != null,
            }),
            position,
            source,
          ),
        );
        if (clicked._tag === "Failure") return;
        switch (clicked.value) {
          case "project-settings":
            if (projectGroup)
              openProjectSettings(projectGroup, {
                environmentId: session.environmentId,
                projectId: session.projectId,
              });
            return;
          case "copy-path":
            if (workspacePath) copyPathToClipboard(workspacePath, { path: workspacePath });
            return;
          case "copy-branch":
            if (session.branch) copyBranchToClipboard(session.branch, { branch: session.branch });
            return;
          case "discard": {
            // The menu may outlive draft promotion; discarding then would strand the send.
            const current = useComposerDraftStore.getState().getDraftSession(draftId);
            if (current && !current.promotedTo) discardComposerDraft(draftId);
            return;
          }
        }
      })();
    },
  );

  const handleThreadContextMenu = useStableCallback(
    (
      threadRef: ScopedThreadRef,
      position: { x: number; y: number },
      source: ContextMenuSource,
      fromSearch = false,
    ) => {
      void (async () => {
        const api = readLocalApi();
        if (!api) return;
        const threadKey = scopedThreadKey(threadRef);
        const selectionState = useThreadSelectionStore.getState();
        // Search results are not selectable rows, so they always act on their own thread.
        if (
          !fromSearch &&
          selectionState.hasSelection() &&
          selectionState.selectedThreadKeys.has(threadKey)
        ) {
          await handleMultiSelectContextMenu(position, source);
          return;
        }
        // Search results also reach threads in collapsed shelves, which are not rendered rows.
        const thread =
          threadByKeyRef.current.get(threadKey) ??
          searchableThreads.find((candidate) => threadShellKey(candidate) === threadKey);
        if (!thread) return;
        const threadWorkspacePath =
          thread.worktreePath ??
          projectByKey.get(`${thread.environmentId}:${thread.projectId}`)?.workspaceRoot ??
          null;
        const configLoaded = serverConfigs.has(thread.environmentId);
        const isRegeneratingTitle = thread.titleRegeneration != null;
        const isSettled = settledThreadKeysRef.current.has(threadKey);
        const isSnoozed = snoozedThreadKeysRef.current.has(threadKey);
        const isPinned = thread.pinnedAt != null;
        const snoozePresets = resolveSnoozePresets(
          new Date(),
          timestampFormat,
          thread.environmentId,
        );
        // The menu item the user reads decides the action, also when the pop-out closes meanwhile.
        const wasPoppedOut = isThreadPoppedOut(threadRef);
        const clicked = await settlePromise(() =>
          api.contextMenu.show<ThreadActionMenuId | FixedThreadShortcutAction>(
            [
              ...buildSidebarThreadMenuItems({
                canOperate: readEnvironmentScope(
                  threadRef.environmentId,
                  AuthOrchestrationOperateScope,
                ),
                canTriage: threadTriagePermitted(threadRef.environmentId),
                ...(readEnvironmentThreadGroupsEnabled(thread.environmentId)
                  ? { grouped: !!thread.group }
                  : {}),
                branch: thread.branch ?? null,
                isPinned,
                isSettled,
                isSnoozed,
                canSnoozeNow: canSnooze(thread, { now: new Date().toISOString() }),
                isRegeneratingTitle,
                isRunning: !threadRuntimeCanArchive(thread.runtime),
                hasCompletedRun: canMarkLatestRunUnread(thread.latestRun),
                canShareWithGuest: appAtomRegistry.get(
                  canShareWithGuestAtom(threadRef.environmentId),
                ),
                canMoveWorkspace: canMoveThreadWorkspace(thread),
                canContinueElsewhere:
                  threadCanStartHandoff(thread.handoff) &&
                  readCanMoveThreads(threadRef.environmentId),
                canTurnIntoProject: canTurnThreadIntoProject(threadRef),
                canRename: !fromSearch,
                // With Labs off, an open window still offers its way back.
                canPopout: threadPopoutsSupported && (threadPopoutWindowsEnabled || wasPoppedOut),
                isPoppedOut: wasPoppedOut,
                ...(threadKey === routeThreadKey
                  ? { shortcutLabel: (command) => shortcutLabelForCommand(keybindings, command) }
                  : {}),
                supports: {
                  settlement: configLoaded,
                  snooze: configLoaded,
                  pinning: configLoaded,
                  titleRegeneration: configLoaded,
                },
                snoozePresets,
                confirmsDelete: confirmThreadDelete,
              }),
            ],
            position,
            source,
          ),
        );
        if (clicked._tag === "Failure" || clicked.value === null) return;
        if (isFixedThreadShortcutAction(clicked.value)) {
          if (clicked.value === "thread-shortcut") return;
          const slot = clicked.value.slice("thread-shortcut:".length);
          const next = Object.fromEntries(
            Object.entries(fixedThreadJumps).filter(([, key]) => key !== threadKey),
          );
          if (slot !== "clear") next[slot] = threadKey;
          setFixedThreadJumps(next);
          return;
        }
        if (
          threadActionRequiresOperate(clicked.value) &&
          !checkThreadOperations([thread], isThreadTriageAction(clicked.value))
        )
          return;
        if (clicked.value?.startsWith("snooze:")) {
          const preset =
            clicked.value === "snooze:custom"
              ? await requestCustomSnooze()
              : pickSnoozePreset(
                  snoozePresets,
                  clicked.value.slice("snooze:".length),
                  timestampFormat,
                  thread.environmentId,
                );
          if (preset) attemptSnooze(threadRef, preset);
          return;
        }
        switch (clicked.value) {
          case "group":
            openThreadGroupDialog({ kind: "add", threads: [thread] });
            return;
          case "ungroup":
            void setThreadGroups(ungrouped([thread]));
            return;
          case "popout":
            if (wasPoppedOut) closeThreadPopout(threadRef);
            else popOutThread(threadRef);
            return;
          case "settle":
            attemptSettle(threadRef);
            return;
          case "unsettle":
            attemptUnsettle(threadRef);
            return;
          case "unsnooze":
            attemptUnsnooze(threadRef);
            return;
          case "pin":
            attemptPin(threadRef);
            return;
          case "unpin":
            attemptUnpin(threadRef);
            return;
          case "turn-into-project": {
            const result = await turnThreadIntoProject(threadRef);
            if (result._tag === "Success") {
              toastManager.add({
                type: "success",
                title: gt`Project created`,
                description: thread.title,
              });
            } else if (!isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: gt`Could not turn thread into a project`,
                  description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
                }),
              );
            }
            return;
          }
          case "rename":
            startThreadRename(threadRef, thread.title);
            return;
          case "share-guest":
            openGuestShareDialog(threadRef);
            return;
          case "move-workspace":
            openThreadWorkspaceDialog(threadRef, "project");
            return;
          case "continue-elsewhere":
            openThreadHandoffDialog(threadRef);
            return;
          case "regenerate-title": {
            if (isRegeneratingTitle) return;
            const toast = titleRegenerationToast([
              await regenerateThreadTitle({
                environmentId: threadRef.environmentId,
                input: { threadId: threadRef.threadId },
              }),
            ]);
            if (toast) toastManager.add(toast);
            return;
          }
          case "mark-unread":
            markThreadUnread(threadRef);
            return;
          case "copy-path":
            if (!threadWorkspacePath) {
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: gt`Path unavailable`,
                  description: gt`This thread does not have a workspace path to copy.`,
                }),
              );
              return;
            }
            copyPathToClipboard(threadWorkspacePath, { path: threadWorkspacePath });
            return;
          case "copy-branch":
            if (thread.branch) {
              copyBranchToClipboard(thread.branch, { branch: thread.branch });
            }
            return;
          case "copy-thread":
            void copyThreadReference(
              threadChipCopyTarget(threadRef, thread.title, configuredHostedAppUrl(), m),
            );
            return;
          case "copy-thread-id":
            copyThreadIdToClipboard(thread.id, { threadId: thread.id });
            return;
          case "archive": {
            if (confirmThreadArchive) {
              const confirmed = await settlePromise(() =>
                api.dialogs.confirm(gt`Archive thread "${{ title: thread.title }}"?`),
              );
              if (confirmed._tag === "Failure" || !confirmed.value) return;
            }
            let didArchive = false;
            const result = await archiveThread(threadRef, {
              onArchived: () => {
                didArchive = true;
              },
            });
            if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: didArchive
                    ? gt`Thread archived, but navigation failed`
                    : gt`Failed to archive thread`,
                  description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
                }),
              );
              return;
            }
            return;
          }
          case "delete": {
            const result = await deleteOrTrashThread(threadRef);
            if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: gt`Failed to delete thread`,
                  description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
                }),
              );
              return;
            }
            return;
          }
          default:
            return;
        }
      })();
    },
  );
  const handleSearchResultContextMenu = useStableCallback(
    (threadRef: ScopedThreadRef, position: { x: number; y: number }, source: ContextMenuSource) =>
      handleThreadContextMenu(threadRef, position, source, true),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to window keydown for thread navigation shortcuts using the current thread list
  useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent, capture: boolean) => {
      if (event.defaultPrevented || event.repeat || isCommandPaletteOpen() || isModelPickerOpen()) {
        return;
      }
      if (isInsideKeybindingCapture(event.target)) return;
      const command = resolveShortcutCommand(event, keybindings, {
        platform: navigator.platform,
        matchCommand: (candidate) =>
          capture
            ? threadTraversalDirectionFromCommand(candidate) !== null
            : threadJumpIndexFromCommand(candidate) !== null,
        readContext: () => threadShortcutContext(routeThreadRef),
      });
      const navigateToRowKey = (targetRowKey: string | null) => {
        if (!targetRowKey) return false;
        const targetDraftId = draftIdByRowKey.get(targetRowKey);
        const targetThread =
          threadByKey.get(targetRowKey) ??
          (fixedKeys.has(targetRowKey)
            ? searchableThreads.find((thread) => threadShellKey(thread) === targetRowKey)
            : undefined);
        if (targetDraftId === undefined && !targetThread) return false;
        event.preventDefault();
        event.stopPropagation();
        if (targetDraftId !== undefined) navigateToDraft(targetDraftId);
        else if (targetThread)
          navigateToThread(scopeThreadRef(targetThread.environmentId, targetThread.id));
        return true;
      };
      // Traversal runs before a focused editor can consume the key. Jumps wait for the
      // bubble phase, because focused widgets (the SSH host suggestions) claim them.
      const traversalDirection = capture ? threadTraversalDirectionFromCommand(command) : null;
      const jumpIndex = capture ? null : threadJumpIndexFromCommand(command ?? "");
      if (traversalDirection === null && jumpIndex === null) return;
      if (blockConfirmationShortcut(event)) return;
      if (traversalDirection !== null) {
        navigateToRowKey(
          resolveAdjacentThreadId({
            threadIds: orderedRowKeys,
            currentThreadId: routeRowKey,
            direction: traversalDirection,
          }),
        );
        return;
      }
      if (jumpIndex === null) return;
      const targetTab = browserTabs.length > 0 ? browserTabs[jumpIndex] : undefined;
      navigateToRowKey(targetTab ? targetTab.key : (jumpRowKeys[jumpIndex] ?? null));
    };
    const onCaptureKeyDown = (event: KeyboardEvent) => onWindowKeyDown(event, true);
    const onBubbleKeyDown = (event: KeyboardEvent) => onWindowKeyDown(event, false);
    window.addEventListener("keydown", onCaptureKeyDown, true);
    window.addEventListener("keydown", onBubbleKeyDown);
    return () => {
      window.removeEventListener("keydown", onCaptureKeyDown, true);
      window.removeEventListener("keydown", onBubbleKeyDown);
    };
  }, [
    browserTabs,
    draftIdByRowKey,
    fixedKeys,
    jumpRowKeys,
    keybindings,
    navigateToDraft,
    navigateToThread,
    orderedRowKeys,
    routeRowKey,
    routeThreadRef,
    searchableThreads,
    threadByKey,
  ]);

  const showJumpHints = useThreadJumpHintsVisible(keybindings, routeThreadRef);
  const draftJumpLabelById = showJumpHints
    ? new Map(
        listedDraftIds.flatMap((id) => {
          const label = jumpLabelByKey.get(`draft:${id}`);
          return label ? [[id, label] as const] : [];
        }),
      )
    : null;

  const handleNewThreadClick = (event?: ReactMouseEvent) => {
    const scopedProjectRef = resolveScopedNewThreadProjectRef({
      shiftKey: event?.shiftKey ?? false,
      // The folder sidebar's header button always opens the picker.
      scopedProjectGroups: boringSidebarEnabled ? [] : scopedProjectGroups,
      viewed: newThreadContext.activeThread ?? newThreadContext.activeDraftThread,
    });
    if (scopedProjectRef) {
      if (isMobile) setOpenMobile(false);
      void handleNewThread(scopedProjectRef);
      return;
    }
    if (
      shouldCreateNewThreadInCurrentProject(
        event?.shiftKey ?? false,
        scopeGroups.length,
        projectGroups.length,
      )
    ) {
      if (isMobile) setOpenMobile(false);
      // With no current or open project, such as when every project is archived, pick one.
      void startNewThreadFromContext({
        activeDraftThread: newThreadContext.activeDraftThread,
        activeThread: newThreadContext.activeThread ?? undefined,
        defaultProjectRef: newThreadContext.defaultProjectRef,
        handleNewThread,
      }).then((started) => {
        if (!started) openCommandPalette({ open: "new-thread-in" });
      });
      return;
    }
    if (isMobile) setOpenMobile(false);
    openCommandPalette({ open: "new-thread-in" });
  };

  const newThreadShortcutLabel =
    shortcutLabelForCommand(keybindings, "chat.new") ??
    (shouldCreateNewThreadInCurrentProject(false, scopeGroups.length, projectGroups.length)
      ? shortcutLabelForCommand(keybindings, "chat.newLocal")
      : undefined);
  const newThreadInProjectShortcutLabel = shortcutLabelForCommand(keybindings, "chat.newLocal");
  const [instantFolderCollapsed, setInstantFolderCollapsed] = useLocalStorage(
    "m3:sidebar:instant-collapsed",
    false,
    Schema.Boolean,
  );
  const InstantFolderIcon = instantFolderCollapsed ? FolderClosedIcon : FolderOpenIcon;
  const instantLabel = folderLabelsByKey[INSTANT_FOLDER_LABEL_KEY] ?? "instant";
  const isRenamingInstantFolder = renamingFolderKey === INSTANT_FOLDER_LABEL_KEY;
  const instantHeaderClassName =
    "flex h-7 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  const handleInstantFolderContextMenu = useStableCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const api = readLocalApi();
      if (!api) return;
      const position = { x: Math.round(event.clientX), y: Math.round(event.clientY) };
      void (async () => {
        const clicked = await settlePromise(() =>
          api.contextMenu.show(
            [
              { id: "change-icon", label: gt`Change icon…` },
              ...(instantFolderIcon ? [{ id: "clear-icon", label: gt`Remove icon` }] : []),
              {
                id: "toggle-placement",
                label:
                  specialFolderPlacement.instant === "top" ? gt`Move to bottom` : gt`Move to top`,
              },
            ],
            position,
            "mouse",
          ),
        );
        if (clicked._tag === "Failure") return;
        if (clicked.value === "change-icon") {
          setInstantIconPickerOpen(true);
        } else if (clicked.value === "clear-icon") {
          setInstantFolderIcon(null);
        } else if (clicked.value === "toggle-placement") {
          setSpecialFolderPlacement((current) => ({
            ...current,
            instant: current.instant === "top" ? "bottom" : "top",
          }));
        }
      })();
    },
  );
  const instantCustomFavicon = instantFolderIcon ? (
    <ProjectFavicon
      project={{
        environmentId: EnvironmentId.make("local"),
        workspaceRoot: "",
        title: instantLabel,
        faviconPath: null,
        projectIcon: instantFolderIcon,
      }}
      className="size-4 shrink-0"
    />
  ) : null;
  const toggleFolderSelection = (
    group: SidebarProjectSnapshot,
    event?: Pick<ReactMouseEvent, "metaKey" | "ctrlKey" | "shiftKey">,
  ) => {
    if (group.isScratch || (!selecting && !event?.shiftKey && !event?.metaKey && !event?.ctrlKey)) {
      clearSelection();
      toggleProjectFolder(group);
      return;
    }
    const key = group.projectKey;
    const keys = (projectFolders ?? [])
      .filter((f) => !f.group.isScratch && (!sharedOnly || sharedProjectIds.has(f.group.id)))
      .map((f) => f.group.projectKey);
    const start = keys.indexOf(folderAnchor.current ?? "");
    const end = keys.indexOf(key);
    if (event?.shiftKey && start >= 0 && end >= 0) {
      setSelectedFolders([
        ...new Set([
          ...selectedFolders,
          ...keys.slice(Math.min(start, end), Math.max(start, end) + 1),
        ]),
      ]);
    } else {
      folderAnchor.current = key;
      setSelectedFolders(
        selectedFolders.includes(key)
          ? selectedFolders.filter((k) => k !== key)
          : [...selectedFolders, key],
      );
    }
  };
  const sharedActions = async (keys: readonly string[], pos: { x: number; y: number }) => {
    const api = readLocalApi();
    if (!api || !keys.length) return;
    const [roomId, chatId] = keys[0]!.split(":");
    const local =
      roomId && chatId
        ? useRooms.getState().memberships[roomId]?.groupThreads?.[chatId]
        : undefined;
    const popoutRef =
      local && primaryEnvironmentId && threadPopoutsSupported
        ? scopeThreadRef(primaryEnvironmentId, local)
        : null;
    const action = await api.contextMenu.show(
      [
        ...(keys.length === 1
          ? [
              ...(popoutRef ? [{ id: "popout", label: gt`Open in new window` }] : []),
              { id: "share", label: gt`Share` },
              { id: "copy-link", label: gt`Copy link` },
              { id: "copy-chat", label: gt`Make a copy` },
            ]
          : []),
        { id: "archive", label: gt`Archive` },
        { id: "remove-for-me", label: gt`Remove for me` },
        {
          id: "delete",
          label: gt`Delete for everyone`,
          destructive: true,
          separatorBefore: true,
        },
      ],
      pos,
      "mouse",
    );
    if (!action) return;
    if (action === "remove-for-me") {
      archiveShared(keys, true);
      return;
    }
    if (action === "popout" && popoutRef) popOutThread(popoutRef);
    if (action === "copy-link" && roomId && chatId) {
      try {
        const { driveFolderId } = await roomRequest({ action: "access", room: roomId });
        if (driveFolderId) {
          await navigator.clipboard.writeText(
            `t3code://app/#/shared/${roomId}/${chatId}?folder=${driveFolderId}`,
          );
          toastManager.add({ type: "success", title: gt`Link copied` });
        } else toastManager.add({ type: "error", title: gt`Could not create share link.` });
      } catch {
        toastManager.add({ type: "error", title: gt`Could not create share link.` });
      }
    }
    if (action === "copy-chat" && roomId && chatId) {
      useRooms.setState({ copyRequest: keys[0] });
      if (popoutRef && isThreadPoppedOut(popoutRef)) popOutThread(popoutRef);
      else
        await router.navigate({
          to: "/shared/$room/$chat",
          params: { room: roomId, chat: chatId },
        });
    }
    if (action === "archive") archiveShared(keys, true);
    if (action === "share") {
      const [room, chat] = keys[0]!.split(":");
      const project = room && useRooms.getState().memberships[room]?.project;
      if (room && chat && project) openRooms({ page: "share", project, room, chat });
    }
    if (action === "delete") {
      if (
        !(await api.dialogs.confirm(
          gt`Delete the selected shared chats for everyone? This keeps the original local chats.`,
          { variant: "destructive" },
        ))
      )
        return;
      try {
        for (const key of keys) {
          const [room, chat] = key.split(":");
          if (!room || !chat) continue;
          await roomRequest({ action: "write", entry: createEntry(room, chat, "delete", "") });
        }
      } catch {
        toastManager.add({ type: "error", title: gt`Shared chat sync failed.` });
      }
    }
    clearSelection();
  };
  const selectionActions = async (event: ReactMouseEvent) => {
    const pos = { x: event.clientX, y: event.clientY };
    const selectedThreadKeys = [...useThreadSelectionStore.getState().selectedThreadKeys].filter(
      (key) => threadByKeyRef.current.has(key),
    );
    const hasThreads = selectedThreadKeys.length > 0;
    const hasFolders = selectedFolders.length > 0;
    const hasShared = selectedShared.length > 0;
    const typeCount = Number(hasThreads) + Number(hasFolders) + Number(hasShared);
    if (typeCount === 0) return;

    // Single-type selections preserve their full specialized menus.
    if (typeCount === 1 && hasShared) return sharedActions(selectedShared, pos);
    if (typeCount === 1 && hasThreads) return handleMultiSelectContextMenu(pos, "mouse");

    const api = readLocalApi();
    if (!api) return;

    const groups = (projectFolders ?? [])
      .map((folder) => folder.group)
      .filter((group) => selectedFolders.includes(group.projectKey));
    const members = groups.flatMap((group) => group.memberProjects);
    const selectedThreads = selectedThreadKeys.flatMap((key) => {
      const thread = threadByKeyRef.current.get(key);
      return thread ? [thread] : [];
    });

    // Collect movable threads from both directly selected threads and selected projects (deduplicated).
    const folderProjectIds = new Set(members.map((m) => `${m.environmentId}:${m.id}`));
    const movableThreadMap = new Map<string, EnvironmentThreadShell>();
    for (const thread of selectedThreads) {
      if (canMoveThreadWorkspace(thread) && threadRuntimeCanArchive(thread.runtime)) {
        movableThreadMap.set(threadShellKey(thread), thread);
      }
    }
    if (folderProjectIds.size > 0) {
      for (const thread of threadByKeyRef.current.values()) {
        if (
          folderProjectIds.has(`${thread.environmentId}:${thread.projectId}`) &&
          canMoveThreadWorkspace(thread) &&
          threadRuntimeCanArchive(thread.runtime)
        ) {
          movableThreadMap.set(threadShellKey(thread), thread);
        }
      }
    }
    const movableThreads = [...movableThreadMap.values()];
    const moveDestinations =
      movableThreads.length > 0
        ? projects.filter(
            (p) =>
              !p.archivedAt &&
              !p.isScratch &&
              movableThreads.some(
                (t) => t.environmentId === p.environmentId && t.projectId !== p.id,
              ),
          )
        : [];

    const totalCount = selectedThreads.length + groups.length + selectedShared.length;
    const canArchiveThreads =
      !hasThreads ||
      (canOperateThreads(selectedThreads) &&
        selectedThreads.every((t) => threadRuntimeCanArchive(t.runtime)));
    const canArchiveFolders = !hasFolders || canOrganizeProjectGroup(members);
    const canDeleteThreads = !hasThreads || canOperateThreads(selectedThreads);

    const menuItems =
      typeCount === 1 && hasFolders
        ? [
            { id: "top", label: gt`Move to top` },
            { id: "bottom", label: gt`Move to bottom` },
            ...(moveDestinations.length > 0
              ? [
                  {
                    id: "move",
                    label: gt`Move chats to project`,
                    children: moveDestinations.map((p) => ({
                      id: "move:" + p.id,
                      label: p.title,
                    })),
                  },
                ]
              : []),
            { id: "archive", label: gt`Archive`, disabled: !canArchiveFolders },
            {
              id: "delete",
              label: gt`Delete`,
              destructive: true,
              separatorBefore: true,
              disabled: !canArchiveFolders,
            },
          ]
        : [
            ...(moveDestinations.length > 0
              ? [
                  {
                    id: "move",
                    label: gt`Move chats to project`,
                    children: moveDestinations.map((p) => ({
                      id: "move:" + p.id,
                      label: p.title,
                    })),
                  },
                ]
              : []),
            {
              id: "archive",
              label: gt`Archive (${{ count: totalCount }})`,
              disabled: !canArchiveThreads || !canArchiveFolders,
            },
            {
              id: "delete",
              label: gt`Delete (${{ count: totalCount }})`,
              destructive: true,
              separatorBefore: true,
              disabled: !canDeleteThreads || !canArchiveFolders,
            },
          ];

    const action = await api.contextMenu.show(menuItems, pos, "mouse");
    if (!action) return;

    const destination = moveDestinations.find((p) => "move:" + p.id === action);
    if (destination) {
      let moved = 0;
      for (const thread of movableThreads) {
        if (
          thread.environmentId !== destination.environmentId ||
          thread.projectId === destination.id
        )
          continue;
        const result = await moveWorkspace({
          environmentId: thread.environmentId,
          input: {
            threadId: thread.id,
            target: { type: "project", projectId: destination.id },
          },
        });
        if (result._tag === "Failure") {
          toastManager.add({ type: "error", title: gt`Could not change the workspace.` });
          break;
        }
        moved += 1;
      }
      if (moved > 0) {
        toastManager.add({
          type: "success",
          title: gt`Moved ${{ count: moved }} chats to ${{ project: destination.title }}`,
        });
      }
      clearSelection();
      return;
    }

    if (action === "top" || action === "bottom") {
      const keys = groups.map((g) => g.projectKey);
      const rest = (projectFolders ?? [])
        .map((f) => f.group.projectKey)
        .filter((k) => !keys.includes(k));
      setFolderOrder(action === "top" ? [...keys, ...rest] : [...rest, ...keys]);
      setFolderSortMode("manual");
      clearSelection();
      return;
    }

    if (action === "archive") {
      if (groups.length > 0) {
        await updateProjectGroup(members, { archived: true }, gt`Failed to archive project`);
      }
      for (const thread of selectedThreads) {
        await archiveThread(scopeThreadRef(thread.environmentId, thread.id));
      }
      if (selectedShared.length > 0) {
        archiveShared(selectedShared, true);
      }
      clearSelection();
      return;
    }

    if (action === "delete") {
      if (typeCount > 1) {
        const confirmed = await api.dialogs.confirm(
          gt`Delete ${{ count: totalCount }} selected items?`,
          { variant: "destructive" },
        );
        if (!confirmed) return;
      }
      const deletedThreadKeys = new Set(selectedThreads.map((thread) => threadShellKey(thread)));
      for (const thread of selectedThreads) {
        await deleteThread(scopeThreadRef(thread.environmentId, thread.id), {
          deletedThreadKeys,
        });
      }
      for (const key of selectedShared) {
        const [room, chat] = key.split(":");
        if (!room || !chat) continue;
        await roomRequest({
          action: "write",
          entry: createEntry(room, chat, "delete", ""),
        }).catch(() => undefined);
      }
      for (const group of groups) {
        if (!(await removeProject(group))) break;
      }
      clearSelection();
    }
  };
  const instantFolderItems = isElectron
    ? [
        <li
          key="m3-instant-folder"
          className="group/project-folder relative mt-1.5 list-none first:mt-0"
          onContextMenu={handleInstantFolderContextMenu}
        >
          {isRenamingInstantFolder ? (
            <div data-sidebar-instant className={instantHeaderClassName}>
              <InstantFolderIcon
                aria-hidden
                className="size-3.5 shrink-0 text-sidebar-muted-foreground"
              />
              {instantCustomFavicon}
              <FolderRenameInput
                title={renamingFolderTitle}
                ariaLabel={gt`Folder name`}
                onTitleChange={setRenamingFolderTitle}
                onCommit={() => commitFolderRename(INSTANT_FOLDER_LABEL_KEY, renamingFolderTitle)}
                onCancel={cancelFolderRename}
              />
              <ChevronDownIcon
                aria-hidden
                className={cn(
                  "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
                  instantFolderCollapsed && "-rotate-90",
                )}
              />
            </div>
          ) : (
            <div
              role="button"
              tabIndex={0}
              data-sidebar-instant
              aria-expanded={!instantFolderCollapsed}
              className={instantHeaderClassName}
              onClick={() => setInstantFolderCollapsed((collapsed) => !collapsed)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setInstantFolderCollapsed((collapsed) => !collapsed);
                }
              }}
            >
              <button
                type="button"
                data-folder-rename-icon="true"
                aria-label={gt`Rename ${{ name: instantLabel }}`}
                title={gt`Rename`}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  startFolderRename(INSTANT_FOLDER_LABEL_KEY, instantLabel, "instant");
                }}
                className="group/rename-ico relative -ml-1 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground transition-colors hover:bg-primary/15 hover:text-primary"
              >
                <InstantFolderIcon
                  aria-hidden
                  className="size-3.5 transition-all duration-150 group-hover/rename-ico:scale-75 group-hover/rename-ico:opacity-0"
                />
                <PencilIcon
                  aria-hidden
                  className="absolute size-3 scale-75 opacity-0 transition-all duration-150 group-hover/rename-ico:scale-100 group-hover/rename-ico:opacity-100"
                />
              </button>
              {instantCustomFavicon}
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-sidebar-foreground/90">
                {instantLabel}
              </span>
              {instantFolderCollapsed ? (
                <span className="text-xs tabular-nums text-sidebar-muted-foreground">2</span>
              ) : null}
              <ChevronDownIcon
                aria-hidden
                className={cn(
                  "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
                  instantFolderCollapsed && "-rotate-90",
                )}
              />
            </div>
          )}
        </li>,
        ...(!instantFolderCollapsed
          ? [
              <li key="m3-instant-chat" className="list-none">
                <button
                  type="button"
                  data-sidebar-instant-item="chat"
                  className="group/instant-row flex h-8 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left text-sm text-sidebar-foreground/90 outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => openPersonalChat("chatgpt")}
                >
                  <OpenAI
                    className="size-3.5 shrink-0 text-sidebar-muted-foreground group-hover/instant-row:text-sidebar-foreground"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate">Chat</span>
                  <ExternalLinkIcon
                    aria-hidden
                    className="size-3 shrink-0 text-sidebar-muted-foreground opacity-0 transition-opacity group-hover/instant-row:opacity-100 group-focus-visible/instant-row:opacity-100"
                  />
                </button>
              </li>,
              <li key="m3-instant-gem" className="list-none">
                <button
                  type="button"
                  data-sidebar-instant-item="gem"
                  className="group/instant-row flex h-8 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left text-sm text-sidebar-foreground/90 outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => openPersonalChat("gemini")}
                >
                  <Gemini
                    className="size-3.5 shrink-0 text-sidebar-muted-foreground group-hover/instant-row:text-sidebar-foreground"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate">Gem</span>
                  <ExternalLinkIcon
                    aria-hidden
                    className="size-3 shrink-0 text-sidebar-muted-foreground opacity-0 transition-opacity group-hover/instant-row:opacity-100 group-focus-visible/instant-row:opacity-100"
                  />
                </button>
              </li>,
            ]
          : []),
      ]
    : null;
  return (
    <SidebarFolderDrop>
      <SidebarChromeHeader isElectron={isElectron} />
      <SidebarContent
        ref={sidebarContentRef}
        className="min-h-full"
        fixedHeader={
          <SidebarGroup className="z-[1]">
            <SidebarThreadHeader
              hasProjects={projectGroups.length > 0}
              sortMenu={
                boringSidebarEnabled ? (
                  <Menu>
                    <MenuTrigger
                      render={
                        <SidebarHeaderIconButton label={gt`Sort folders and chats`}>
                          <ArrowUpDownIcon />
                        </SidebarHeaderIconButton>
                      }
                    />
                    <MenuPopup align="end">
                      <MenuGroup>
                        <MenuGroupLabel>{gt`Project folders`}</MenuGroupLabel>
                        {(
                          [
                            ["manual", gt`Custom order (drag)`],
                            ["az", gt`A to Z`],
                            ["za", gt`Z to A`],
                            ["newest", gt`Newest activity`],
                            ["oldest", gt`Oldest activity`],
                          ] as const
                        ).map(([mode, label]) => (
                          <MenuItem key={mode} onClick={() => setFolderSortMode(mode)}>
                            <CheckIcon
                              className={cn(
                                "size-3.5 shrink-0",
                                folderSortMode === mode ? "opacity-100" : "opacity-0",
                              )}
                            />
                            <MenuItemLabel>{label}</MenuItemLabel>
                          </MenuItem>
                        ))}
                      </MenuGroup>
                      <MenuSeparator />
                      <MenuGroup>
                        <MenuGroupLabel>{gt`All folders' chats`}</MenuGroupLabel>
                        {(
                          [
                            ["manual", gt`Custom order (keep fixed)`],
                            ["az", gt`A to Z`],
                            ["za", gt`Z to A`],
                            ["newest", gt`Newest first`],
                            ["oldest", gt`Oldest first`],
                          ] as const
                        ).map(([mode, label]) => (
                          <MenuItem key={mode} onClick={() => applyAllFoldersThreadSort(mode)}>
                            <CheckIcon
                              className={cn(
                                "size-3.5 shrink-0",
                                allFoldersThreadSortMode === mode ? "opacity-100" : "opacity-0",
                              )}
                            />
                            <MenuItemLabel>{label}</MenuItemLabel>
                          </MenuItem>
                        ))}
                      </MenuGroup>
                    </MenuPopup>
                  </Menu>
                ) : null
              }
              projectScope={
                <>
                  <SidebarHeaderIconButton
                    label={gt`Select`}
                    aria-pressed={selecting}
                    onClick={() => (selecting ? clearSelection() : setSelecting(true))}
                  >
                    <ListChecksIcon />
                  </SidebarHeaderIconButton>
                  <SidebarProjectScopeMenu
                    scopeGroups={scopeGroups}
                    scopedProjectGroups={scopedProjectGroups}
                    projectScopeKeys={projectScopeKeys}
                    showProjectEnvironments={showProjectEnvironments}
                    primaryEnvironmentId={primaryEnvironmentId}
                    environmentMachineById={environmentMachineById}
                    keybindings={keybindings}
                    onSetProjectScopeKeys={setProjectScopeKeys}
                    onToggleProjectScopeKey={toggleProjectScopeKey}
                    onOpenProjectSettings={openProjectSettings}
                    onOpenAddProject={openAddProjectCommandPalette}
                  />
                </>
              }
              onNewThread={handleNewThreadClick}
              newThreadDisabled={projects.length === 0}
              newThreadShortcutLabel={newThreadShortcutLabel}
              newThreadInProjectShortcutLabel={newThreadInProjectShortcutLabel}
              showNewThreadInProjectHint={
                !shouldCreateNewThreadInCurrentProject(
                  false,
                  scopeGroups.length,
                  projectGroups.length,
                )
              }
              searchInputRef={threadSearchInputRef}
              searchQuery={threadSearchQuery}
              onSearchQueryChange={(value) => {
                setThreadSearchQuery(value);
                setScrollActiveSearchResult(true);
                setSearchHighlightKey(null);
              }}
              onSearchKeyDown={handleThreadSearchKeyDown}
              isSearching={isSearchingThreads}
              searchResultCount={threadSearchResults.length}
              activeSearchResultIndex={activeSearchResultIndex}
              onClearSearch={clearThreadSearch}
            />
            {selecting || selectedCount || selectedShared.length || selectedFolders.length ? (
              <div className="flex items-center gap-1 py-1">
                <Button size="xs" variant="ghost" onClick={clearSelection}>{gt`Cancel`}</Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!selectedCount && !selectedShared.length && !selectedFolders.length}
                  onClick={selectionActions}
                >
                  {gt`Actions`} ({selectedCount + selectedShared.length + selectedFolders.length})
                </Button>
              </div>
            ) : null}
            <SharedRooms />
            {!sharedOnly && specialFolderPlacement.instant === "top" && instantFolderItems ? (
              <ul className="mt-1.5 flex flex-col gap-0.5">{instantFolderItems}</ul>
            ) : null}
          </SidebarGroup>
        }
      >
        <SidebarGroup className="flex-1" role="presentation">
          {isSearchingThreads ? (
            sharedOnly ? (
              <SharedSearchResults query={threadSearchQuery} onReveal={revealSharedChatInSidebar} />
            ) : (
              <>
                {window.desktopBridge?.sharedRooms && sharedFilter !== "personal" ? (
                  <SharedSearchResults
                    query={threadSearchQuery}
                    onReveal={revealSharedChatInSidebar}
                  />
                ) : null}
                {threadSearchResults.length > 0 ? (
                  <DndContext
                    sensors={dndSensors}
                    autoScroll={false}
                    onDragStart={(event) => {
                      contextDragKeyRef.current = String(event.active.id);
                    }}
                  >
                    <ul
                      ref={searchResultsListRef}
                      id="sidebar-thread-search-results"
                      role="listbox"
                      aria-label={gt`Thread search results`}
                      className="flex flex-col gap-px"
                    >
                      {threadSearchResults.map((thread, index) => {
                        const threadKey = scopedThreadKey(
                          scopeThreadRef(thread.environmentId, thread.id),
                        );
                        const isHighlighted = activeSearchResultIndex === index;
                        return (
                          <SidebarSearchResultRow
                            isSettled={settledThreadKeys.has(threadKey)}
                            key={threadKey}
                            thread={thread}
                            project={
                              projectByKey.get(`${thread.environmentId}:${thread.projectId}`) ??
                              null
                            }
                            projectIconFallbacks={projectIconFallbacksByKey.get(
                              `${thread.environmentId}:${thread.projectId}`,
                            )}
                            projectDisplayName={
                              projectDisplayNameByKey.get(
                                `${thread.environmentId}:${thread.projectId}`,
                              ) ?? null
                            }
                            environmentLabel={
                              environmentLabelById.get(thread.environmentId) ?? null
                            }
                            environmentMachine={
                              environmentMachineById.get(thread.environmentId) ?? "server"
                            }
                            providerEntryByInstanceId={
                              providerEntriesByEnvironment.get(thread.environmentId) ??
                              EMPTY_PROVIDER_ENTRIES
                            }
                            isHighlighted={isHighlighted}
                            scrollIntoView={isHighlighted && scrollActiveSearchResult}
                            isRouteActive={routeRowThreadKey === threadKey}
                            resultId={threadSearchResultId(index)}
                            searchMatch={
                              threadSearchMatchByKey.get(
                                threadSearchMatchKey({
                                  environmentId: thread.environmentId,
                                  threadId: thread.id,
                                }),
                              ) ?? null
                            }
                            searchQuery={threadSearchQuery}
                            searchMatchQuery={threadSearch.query}
                            onHighlight={() => {
                              setScrollActiveSearchResult(false);
                              setActiveSearchResultIndex(index);
                            }}
                            onSelect={() => selectThreadSearchResult(thread)}
                            onContextMenu={handleSearchResultContextMenu}
                            onFileDropThreads={handleThreadFileDrop}
                          />
                        );
                      })}
                    </ul>
                  </DndContext>
                ) : sharedSearchHitsCount === 0 ? (
                  <p
                    role="status"
                    className="px-2 py-6 text-center text-xs text-sidebar-muted-foreground"
                  >
                    {threadSearch.isPending
                      ? gt`Searching thread messages…`
                      : threadSearch.failed
                        ? gt`Couldn't search thread messages`
                        : gt`No threads found`}
                  </p>
                ) : null}
              </>
            )
          ) : null}
          {/* A scope can hide every active thread; say so even when its project still has settled ones. */}
          {showEmptyState ? (
            <div className="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs text-muted-foreground/60">
              {projects.length === 0 ? (
                <>
                  <span>
                    <T>No projects yet</T>
                  </span>
                  <button
                    type="button"
                    onClick={openAddProjectCommandPalette}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                  >
                    <PlusIcon className="-mx-0.5 size-3" />
                    <T>Add project</T>
                  </button>
                </>
              ) : scopedProjectGroups.length > 0 ? (
                <>
                  <span>
                    {settledCount > 0
                      ? scopedProjectGroups.length > 1
                        ? gt`No active threads in these projects`
                        : gt`No active threads in ${{ project: scopedProjectGroups[0]!.displayName }}`
                      : scopedProjectGroups.length > 1
                        ? gt`No threads in these projects yet`
                        : gt`No threads in ${{ project: scopedProjectGroups[0]!.displayName }} yet`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setProjectScopeKeys([])}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                  >
                    <T>Show all projects</T>
                  </button>
                </>
              ) : (
                <T>No threads yet</T>
              )}
            </div>
          ) : null}
          {!isSearchingThreads ? (
            <DndContext
              sensors={dndSensors}
              autoScroll={isContextDrag ? false : SIDEBAR_AUTO_SCROLL}
              collisionDetection={dndCollisionDetection}
              modifiers={dndModifiers}
              onDragStart={handleThreadDragStart}
              onDragOver={handleThreadDragOver}
              onDragEnd={handleThreadDragEnd}
            >
              <SidebarSortableContext
                items={sidebarListItems}
                enabled={!isContextDrag}
                settledOrder={draggedSettledOrder}
                settledExpanded={settledShelfExpanded}
                settledVisibleCount={settledVisibleCount}
                routeThreadKey={routeRowThreadKey}
                snoozedThreadCount={snoozedThreads.length}
              >
                <ul
                  ref={attachTreeRef}
                  // Presentation flattens VoiceOver's list interaction boundary while preserving descendant
                  // controls.
                  role="presentation"
                  className={cn(
                    "relative flex flex-col gap-px",
                    sidebarListItems.length > 0 && "flex-1",
                    actionSweep !== null && "**:pointer-events-none",
                    // Projected rows (two boundary labels, two hints) extend the scroll range; a range that
                    // shrinks as the target changes clamps scrollTop and flips the target under a still pointer.
                    // A group drag projects none.
                    dragState !== null &&
                      !groupOutlines.has(dragState.activeKey) &&
                      "after:pointer-events-none after:absolute after:inset-x-0 after:-bottom-30 after:h-px after:content-['']",
                  )}
                >
                  {(() => {
                    const draggedOutline =
                      dragState === null || isContextDrag
                        ? undefined
                        : groupOutlines.get(dragState.activeKey);
                    const renderThreadRow = (
                      thread: EnvironmentThreadShell,
                      section: SidebarSection,
                      // The tree row of the project folder this row sits in.
                      folderRow?: string,
                    ) => {
                      const threadKey = scopedThreadKey(
                        scopeThreadRef(thread.environmentId, thread.id),
                      );
                      const isCard =
                        section === "active" || section === "pinned" || section === "working";
                      const outline = outlines.get(threadKey);
                      const rowVariant = outline
                        ? "outline"
                        : folderRow
                          ? folderRowsMultiline
                            ? "folder-multiline"
                            : "folder"
                          : isCard
                            ? "card"
                            : "slim";
                      return (
                        <MemoSortableThreadRow
                          key={threadKey}
                          sortableId={threadKey}
                          contextDrag={isContextDrag}
                          sortableDisabled={
                            renamingThreadKey === threadKey ||
                            !draggableThreadKeys.has(threadKey) ||
                            optimisticDrop !== null
                          }
                          thread={thread}
                          variant={rowVariant}
                          lastInGroup={
                            outline?.collapsed === true || outline?.members.at(-1) === thread
                          }
                          followsGroupDrag={outline !== undefined && outline === draggedOutline}
                          dragInGroup={
                            dragState?.activeKey === threadKey && !isContextDrag
                              ? dragState.targetSection !== "settled" &&
                                dragState.targetGroup !== null
                              : null
                          }
                          activeGroup={outline?.active}
                          layout={rowLayout}
                          section={section}
                          navigationParent={
                            outline?.id ??
                            folderRow ??
                            (section === "working" || section === "snoozed" || section === "settled"
                              ? `shelf:${section}`
                              : undefined)
                          }
                          variantAction={
                            section === "snoozed"
                              ? "unsnooze"
                              : section === "settled"
                                ? "unsettle"
                                : "settle"
                          }
                          settlementSupported={serverConfigs.has(thread.environmentId)}
                          snoozeSupported={serverConfigs.has(thread.environmentId)}
                          pinningSupported={serverConfigs.has(thread.environmentId)}
                          multiplePullRequestsSupported={serverConfigs.has(thread.environmentId)}
                          isPinned={thread.pinnedAt != null}
                          dropVerb={
                            dragState?.activeKey === threadKey
                              ? resolveSidebarDropVerb(dragState.activeSection, dragTargetSection)
                              : null
                          }
                          dragOverPinned={
                            dragState?.activeKey === threadKey && dragTargetSection === "pinned"
                          }
                          sweepAction={actionSweep?.keys.has(threadKey) ? actionSweep.action : null}
                          snoozeWakeLabelText={
                            section === "snoozed" &&
                            !outline?.sharedWakeAt &&
                            thread.snoozedUntil != null
                              ? snoozeWakeLabel(
                                  thread.snoozedUntil,
                                  { now: new Date().toISOString() },
                                  messages,
                                )
                              : null
                          }
                          wokeAt={threadWokeAt(thread, { now: snoozeNow })}
                          isActive={routeRowThreadKey === threadKey}
                          revealRef={routeRowThreadKey === threadKey ? revealActiveRow : undefined}
                          isRouteThread={routeThreadKey === threadKey}
                          readOpensPullRequestsInRightPanel={readOpensPullRequestsInRightPanel}
                          jumpLabel={showJumpHints ? (jumpLabelByKey.get(threadKey) ?? null) : null}
                          environmentLabel={environmentLabelById.get(thread.environmentId) ?? null}
                          environmentMachine={
                            environmentMachineById.get(thread.environmentId) ?? "server"
                          }
                          project={
                            projectByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null
                          }
                          projectIconFallbacks={projectIconFallbacksByKey.get(
                            `${thread.environmentId}:${thread.projectId}`,
                          )}
                          projectDisplayName={
                            projectDisplayNameByKey.get(
                              `${thread.environmentId}:${thread.projectId}`,
                            ) ?? null
                          }
                          providerEntryByInstanceId={
                            providerEntriesByEnvironment.get(thread.environmentId) ??
                            EMPTY_PROVIDER_ENTRIES
                          }
                          timestampFormat={timestampFormat}
                          onThreadClick={handleThreadClickStable}
                          selectionMode={selectionModeActive}
                          onThreadActivate={navigateToThread}
                          onStartRename={startThreadRename}
                          onRenameTitleChange={setRenamingTitle}
                          onCommitRename={commitThreadRename}
                          onCancelRename={cancelThreadRename}
                          isRenaming={renamingThreadKey === threadKey}
                          renamingTitle={renamingThreadKey === threadKey ? renamingTitle : ""}
                          onContextMenu={handleThreadContextMenu}
                          onSettle={attemptSettleStable}
                          onActionSweepStart={startActionSweep}
                          onUnsettle={attemptUnsettle}
                          onSnooze={attemptSnooze}
                          onUnsnooze={attemptUnsnooze}
                          onUnpin={attemptUnpin}
                          onAcknowledgeWoke={acknowledgeWoke}
                          onFileDropThreads={handleThreadFileDrop}
                        />
                      );
                    };
                    const from =
                      isContextDrag || draggedOutline ? null : (dragState?.activeSection ?? null);
                    const items: ReactNode[] = [
                      <SidebarDraftBlock
                        key="draft-sessions"
                        draftIds={draftIds}
                        routeDraftComposer={routeDraftComposer}
                        terminalLabels={draftTerminalLabels}
                        jumpLabelByDraftId={draftJumpLabelById}
                        projectByKey={projectByKey}
                        projectIconFallbacksByKey={projectIconFallbacksByKey}
                        projectDisplayNameByKey={projectDisplayNameByKey}
                        routeDraftId={routeDraftIdForRows}
                        layout={rowLayout}
                        onNavigateToDraft={navigateToDraft}
                        onDraftContextMenu={handleDraftContextMenu}
                      />,
                    ];
                    for (const item of sidebarListItems) {
                      if (item.kind === "group") {
                        const outline = groupOutlines.get(item.key);
                        if (!outline) continue;
                        const pinTargets = groupPinTargets(outline);
                        items.push(
                          <SidebarThreadGroup
                            key={outline.id}
                            outline={outline}
                            canEdit={canOperateThreads(outline.members)}
                            canSettle={canOperateThreads(outline.members, true)}
                            canPin={
                              pinTargets.length > 0 &&
                              pinTargets.every((member) =>
                                serverConfigs.has(member.environmentId),
                              ) &&
                              canOperateThreads(pinTargets)
                            }
                            onPin={pinThreadGroup}
                            contextDrag={isContextDrag}
                            draggable={
                              (item.section === "pinned" || item.section === "active") &&
                              optimisticDrop === null
                            }
                            timestampFormat={timestampFormat}
                            snoozeNow={snoozeNow}
                            onSnooze={(choice) => void snoozeThreads(outline.members, choice)}
                            onWake={() => {
                              if (!checkThreadOperations(outline.members, true)) return;
                              for (const member of outline.members)
                                attemptUnsnooze(scopeThreadRef(member.environmentId, member.id));
                            }}
                            onToggle={() => toggleGroup(outline.section, outline.group.id)}
                            onSettle={() => {
                              if (!checkThreadOperations(outline.members, true)) return;
                              if (outline.section === "settled") {
                                for (const member of outline.members)
                                  attemptUnsettle(scopeThreadRef(member.environmentId, member.id));
                              } else {
                                settleThreads(outline.members.map(threadShellKey));
                              }
                            }}
                            newThreadDestinations={() =>
                              threadGroupDestinations({
                                members: threads.filter(
                                  (t) => t.group?.id === outline.group.id && t.archivedAt === null,
                                ),
                                projectLabel: (projectRef) => {
                                  const key =
                                    `${projectRef.environmentId}:${projectRef.projectId}` as const;
                                  const project = projectByKey.get(key);
                                  return project &&
                                    project.archivedAt == null &&
                                    connectedEnvironmentIds.includes(projectRef.environmentId) &&
                                    readEnvironmentThreadGroupsEnabled(projectRef.environmentId) &&
                                    readEnvironmentScope(
                                      projectRef.environmentId,
                                      AuthOrchestrationOperateScope,
                                    )
                                    ? (projectDisplayNameByKey.get(key) ?? project.title)
                                    : null;
                                },
                                environmentLabel: (environmentId) =>
                                  environmentLabelById.get(environmentId) ?? null,
                              })
                            }
                            onNewThread={(projectRef) => {
                              if (isMobile) setOpenMobile(false);
                              void handleNewThread(projectRef, { group: outline.group });
                            }}
                            onEdit={(kind) => {
                              const members = threads.filter(
                                (t) => t.group?.id === outline.group.id && t.archivedAt === null,
                              );
                              if (checkThreadOperations(members))
                                openThreadGroupDialog({
                                  kind,
                                  group: outline.group,
                                  threads: members,
                                });
                            }}
                          />,
                        );
                        continue;
                      }
                      if (item.kind === "thread") {
                        // Folders draw active rows in their own place below.
                        if (projectFolders !== null && item.section === "active") continue;
                        if (!item.hidden)
                          items.push(renderThreadRow(threadByKey.get(item.key)!, item.section));
                        continue;
                      }
                      if (projectFolders !== null && item.marker === "active-placeholder") {
                        for (const folder of projectFolders) {
                          const isSharedFolder =
                            folder.group.environmentId === primaryEnvironmentId &&
                            sharedProjectIds.has(folder.group.id);
                          if (sharedOnly && !isSharedFolder) {
                            continue;
                          }
                          if (
                            sharedFilter === "personal" &&
                            isSharedFolder &&
                            folder.allThreads.length === 0
                          ) {
                            continue;
                          }
                          const folderRow = sidebarFolderRowId(folder.group.projectKey);
                          const showMore = !folder.collapsed && folder.hiddenThreads.length > 0;
                          const defaultFolderLabel = folder.label ?? folder.group.displayName;
                          const isArchiveFolder = isChatGptArchiveProject(
                            folder.group,
                            defaultFolderLabel,
                          );
                          const folderLabel = folder.label ?? folder.group.displayName;
                          const resolvedFolderLabel = defaultFolderLabel;
                          items.push(
                            <SidebarProjectFolderHeader
                              key={`project-folder:${folder.group.projectKey}`}
                              group={folder.group}
                              label={folderLabel}
                              collapsed={folder.collapsed}
                              hiddenThreads={folder.hiddenThreads}
                              isRenaming={renamingFolderKey === folder.group.projectKey}
                              isDragging={draggingFolderKey === folder.group.projectKey}
                              renamingTitle={
                                renamingFolderKey === folder.group.projectKey
                                  ? renamingFolderTitle
                                  : ""
                              }
                              selected={selectedFolders.includes(folder.group.projectKey)}
                              selectionMode={selectionModeActive}
                              onToggle={toggleFolderSelection}
                              onNewThread={startThreadInProjectFolder}
                              onPointerDown={handleFolderPointerDown}
                              onContextMenu={handleProjectFolderContextMenu}
                              onStartRename={(group) =>
                                startFolderRename(
                                  group.projectKey,
                                  resolvedFolderLabel,
                                  defaultFolderLabel,
                                )
                              }
                              onRenameTitleChange={setRenamingFolderTitle}
                              onCommitRename={(group) =>
                                commitFolderRename(group.projectKey, renamingFolderTitle)
                              }
                              onCancelRename={cancelFolderRename}
                            />,
                          );
                          if (
                            !folder.collapsed &&
                            sharedFilter !== "personal" &&
                            folder.group.environmentId === primaryEnvironmentId &&
                            window.desktopBridge?.sharedRooms
                          )
                            items.push(
                              <SharedRows
                                selected={selectedShared}
                                selectionMode={selectionModeActive}
                                renamingKey={renamingSharedKey}
                                onStartRename={setRenamingSharedKey}
                                onFinishRename={() => setRenamingSharedKey(null)}
                                onMenu={(key, event) =>
                                  void sharedActions(
                                    selectedShared.includes(key) ? selectedShared : [key],
                                    { x: event.clientX, y: event.clientY },
                                  )
                                }
                                onSelect={(key, event, keys) => {
                                  if (
                                    !selecting &&
                                    !event.metaKey &&
                                    !event.ctrlKey &&
                                    !event.shiftKey
                                  ) {
                                    clearSelection();
                                    return false;
                                  }
                                  const start = keys.indexOf(sharedAnchor.current ?? "");
                                  const end = keys.indexOf(key);
                                  if (event.shiftKey && start >= 0)
                                    setSelectedShared([
                                      ...new Set([
                                        ...selectedShared,
                                        ...keys.slice(
                                          Math.min(start, end),
                                          Math.max(start, end) + 1,
                                        ),
                                      ]),
                                    ]);
                                  else {
                                    sharedAnchor.current = key;
                                    setSelectedShared(
                                      selectedShared.includes(key)
                                        ? selectedShared.filter((k) => k !== key)
                                        : [...selectedShared, key],
                                    );
                                  }
                                  return true;
                                }}
                                mode={
                                  folderThreadSort[folder.group.projectKey] ??
                                  allFoldersThreadSortMode
                                }
                                key={"shared-" + folder.group.projectKey}
                                project={folder.group.id}
                                onManualReorder={() => {
                                  setFolderThreadSort((current) => ({
                                    ...current,
                                    [folder.group.projectKey]: "manual",
                                  }));
                                }}
                              />,
                            );
                          if (sharedOnly) {
                            continue;
                          }
                          if (isArchiveFolder) {
                            if (!folder.collapsed) {
                              const archiveThreadById = new Map<string, EnvironmentThreadShell>(
                                folder.allThreads.map((thread) => [thread.id, thread] as const),
                              );
                              const matchedIds = new Set<string>();
                              const pushArchiveLeafThreads = (
                                listId: string,
                                leafThreads: readonly EnvironmentThreadShell[],
                                depth: 1 | 2,
                              ) => {
                                const showAllLeaf = archiveShowAllKeys.has(listId);
                                const baseSlice = showAllLeaf
                                  ? leafThreads
                                  : leafThreads.slice(0, ARCHIVE_PREVIEW_COUNT);
                                const tailSlice = showAllLeaf
                                  ? EMPTY_THREADS
                                  : leafThreads.slice(ARCHIVE_PREVIEW_COUNT);
                                const pinnedActiveInTail = tailSlice.filter(
                                  (thread) => threadShellKey(thread) === routeRowThreadKey,
                                );
                                const visibleLeaf =
                                  pinnedActiveInTail.length > 0
                                    ? [...baseSlice, ...pinnedActiveInTail]
                                    : baseSlice;
                                const hiddenCount = leafThreads.length - visibleLeaf.length;
                                items.push(
                                  <li key={`archive-list:${listId}`} className="list-none">
                                    <ul className={depth === 2 ? "ps-5" : "ps-2.5"}>
                                      {visibleLeaf.map((thread) =>
                                        renderThreadRow(thread, "active", folderRow),
                                      )}
                                      {hiddenCount > 0 ||
                                      (showAllLeaf &&
                                        leafThreads.length > ARCHIVE_PREVIEW_COUNT) ? (
                                        <li key={`archive-more:${listId}`} className="list-none">
                                          <button
                                            type="button"
                                            onClick={() => toggleArchiveShowAll(listId)}
                                            className={REVEAL_ROW_CLASS_NAME}
                                          >
                                            <ChevronDownIcon
                                              aria-hidden
                                              className={cn(
                                                "size-4 shrink-0",
                                                hiddenCount === 0 && "rotate-180",
                                              )}
                                            />
                                            {hiddenCount > 0
                                              ? gt`${plural(
                                                  { count: hiddenCount },
                                                  {
                                                    one: part`Show ${{ count: hiddenCount }} more`,
                                                    other: part`Show ${{ count: hiddenCount }} more`,
                                                  },
                                                )}`
                                              : gt`Show less`}
                                          </button>
                                        </li>
                                      ) : null}
                                    </ul>
                                  </li>,
                                );
                              };
                              const archiveSortMode =
                                folderThreadSort[folder.group.projectKey] ?? "manual";
                              const resolveArchiveThreads = (ids: readonly string[]) => {
                                const resolved: EnvironmentThreadShell[] = [];
                                for (const id of ids) {
                                  const match = archiveThreadById.get(id);
                                  if (match) {
                                    matchedIds.add(id);
                                    resolved.push(match);
                                  }
                                }
                                return archiveSortMode === "manual"
                                  ? resolved
                                  : orderFolderThreads({
                                      threads: resolved,
                                      mode: archiveSortMode,
                                      preferredKeys: EMPTY_STRING_ARRAY,
                                      getKey: threadShellKey,
                                    });
                              };
                              for (const archiveFolder of ARCHIVE_FOLDERS) {
                                const archiveFolderExpanded =
                                  archiveExpandedById[archiveFolder.id] === true;
                                const archiveFolderLabel =
                                  folderLabelsByKey[archiveFolder.id] ?? archiveFolder.name;
                                if (archiveFolder.subfolders) {
                                  const resolvedSubfolders = archiveFolder.subfolders
                                    .map((sub) => ({
                                      ...sub,
                                      threads: resolveArchiveThreads(sub.threadIds),
                                    }))
                                    .filter((sub) => sub.threads.length > 0);
                                  const totalCount = resolvedSubfolders.reduce(
                                    (sum, sub) => sum + sub.threads.length,
                                    0,
                                  );
                                  if (totalCount === 0) continue;
                                  items.push(
                                    <SidebarArchiveFolderRow
                                      key={archiveFolder.id}
                                      id={archiveFolder.id}
                                      label={archiveFolderLabel}
                                      count={totalCount}
                                      expanded={archiveFolderExpanded}
                                      depth={1}
                                      isRenaming={renamingFolderKey === archiveFolder.id}
                                      renamingTitle={
                                        renamingFolderKey === archiveFolder.id
                                          ? renamingFolderTitle
                                          : ""
                                      }
                                      onToggle={toggleArchiveFolder}
                                      onStartRename={(id) =>
                                        startFolderRename(
                                          id,
                                          archiveFolderLabel,
                                          archiveFolder.name,
                                        )
                                      }
                                      onRenameTitleChange={setRenamingFolderTitle}
                                      onCommitRename={(id) =>
                                        commitFolderRename(id, renamingFolderTitle)
                                      }
                                      onCancelRename={cancelFolderRename}
                                    />,
                                  );
                                  if (archiveFolderExpanded) {
                                    for (const sub of resolvedSubfolders) {
                                      const subExpanded = archiveExpandedById[sub.id] === true;
                                      const subLabel = folderLabelsByKey[sub.id] ?? sub.name;
                                      items.push(
                                        <SidebarArchiveFolderRow
                                          key={sub.id}
                                          id={sub.id}
                                          label={subLabel}
                                          count={sub.threads.length}
                                          expanded={subExpanded}
                                          depth={2}
                                          isRenaming={renamingFolderKey === sub.id}
                                          renamingTitle={
                                            renamingFolderKey === sub.id ? renamingFolderTitle : ""
                                          }
                                          onToggle={toggleArchiveFolder}
                                          onStartRename={(id) =>
                                            startFolderRename(id, subLabel, sub.name)
                                          }
                                          onRenameTitleChange={setRenamingFolderTitle}
                                          onCommitRename={(id) =>
                                            commitFolderRename(id, renamingFolderTitle)
                                          }
                                          onCancelRename={cancelFolderRename}
                                        />,
                                      );
                                      if (subExpanded) {
                                        pushArchiveLeafThreads(sub.id, sub.threads, 2);
                                      }
                                    }
                                  }
                                } else if (archiveFolder.threadIds) {
                                  const resolvedThreads = resolveArchiveThreads(
                                    archiveFolder.threadIds,
                                  );
                                  if (resolvedThreads.length === 0) continue;
                                  items.push(
                                    <SidebarArchiveFolderRow
                                      key={archiveFolder.id}
                                      id={archiveFolder.id}
                                      label={archiveFolderLabel}
                                      count={resolvedThreads.length}
                                      expanded={archiveFolderExpanded}
                                      depth={1}
                                      isRenaming={renamingFolderKey === archiveFolder.id}
                                      renamingTitle={
                                        renamingFolderKey === archiveFolder.id
                                          ? renamingFolderTitle
                                          : ""
                                      }
                                      onToggle={toggleArchiveFolder}
                                      onStartRename={(id) =>
                                        startFolderRename(
                                          id,
                                          archiveFolderLabel,
                                          archiveFolder.name,
                                        )
                                      }
                                      onRenameTitleChange={setRenamingFolderTitle}
                                      onCommitRename={(id) =>
                                        commitFolderRename(id, renamingFolderTitle)
                                      }
                                      onCancelRename={cancelFolderRename}
                                    />,
                                  );
                                  if (archiveFolderExpanded) {
                                    pushArchiveLeafThreads(archiveFolder.id, resolvedThreads, 1);
                                  }
                                }
                              }
                              const leftoverThreads = folder.allThreads.filter(
                                (thread) => !matchedIds.has(thread.id),
                              );
                              if (leftoverThreads.length > 0) {
                                const otherId = "m3:archive:other";
                                const otherExpanded = archiveExpandedById[otherId] === true;
                                const otherLabel = folderLabelsByKey[otherId] ?? "Other";
                                items.push(
                                  <SidebarArchiveFolderRow
                                    key={otherId}
                                    id={otherId}
                                    label={otherLabel}
                                    count={leftoverThreads.length}
                                    expanded={otherExpanded}
                                    depth={1}
                                    isRenaming={renamingFolderKey === otherId}
                                    renamingTitle={
                                      renamingFolderKey === otherId ? renamingFolderTitle : ""
                                    }
                                    onToggle={toggleArchiveFolder}
                                    onStartRename={(id) =>
                                      startFolderRename(id, otherLabel, "Other")
                                    }
                                    onRenameTitleChange={setRenamingFolderTitle}
                                    onCommitRename={(id) =>
                                      commitFolderRename(id, renamingFolderTitle)
                                    }
                                    onCancelRename={cancelFolderRename}
                                  />,
                                );
                                if (otherExpanded) {
                                  pushArchiveLeafThreads(otherId, leftoverThreads, 1);
                                }
                              }
                            }
                            continue;
                          }
                          for (const thread of folder.threads) {
                            items.push(renderThreadRow(thread, "active", folderRow));
                          }
                          if (showMore || folder.canShowLess) {
                            items.push(
                              <li
                                key={`project-folder-more:${folder.group.projectKey}`}
                                className="list-none"
                              >
                                <button
                                  type="button"
                                  data-sidebar-row={`${folderRow}:more`}
                                  data-sidebar-parent={folderRow}
                                  onClick={() =>
                                    toggleProjectFolderShowAll(folder.group.projectKey)
                                  }
                                  className={REVEAL_ROW_CLASS_NAME}
                                >
                                  <ChevronDownIcon
                                    aria-hidden
                                    className={cn("size-4 shrink-0", !showMore && "rotate-180")}
                                  />
                                  {showMore
                                    ? gt`${plural(
                                        { count: folder.hiddenThreads.length },
                                        {
                                          one: part`Show ${{ count: folder.hiddenThreads.length }} more`,
                                          other: part`Show ${{ count: folder.hiddenThreads.length }} more`,
                                        },
                                      )}`
                                    : gt`Show less`}
                                </button>
                              </li>,
                            );
                          }
                        }
                        if (draggingFolderKey)
                          items.push(
                            <li
                              key="folder-end"
                              data-folder-end
                              aria-hidden="true"
                              className="relative h-0 list-none"
                            />,
                          );
                        if (
                          !sharedOnly &&
                          specialFolderPlacement.instant === "bottom" &&
                          instantFolderItems
                        ) {
                          items.push(...instantFolderItems);
                        }
                        continue;
                      }
                      switch (item.marker) {
                        case "pinned-header":
                          items.push(
                            <SidebarDragBoundary
                              key="pinned-header"
                              marker="pinned-header"
                              label={gt({ context: "sidebar section" })`Pinned`}
                              visible={from !== null}
                              isDropTarget={dragTargetSection === "pinned"}
                            />,
                          );
                          break;
                        case "pinned-divider":
                          items.push(
                            <SidebarDragBoundary
                              key="pinned-divider"
                              marker="pinned-divider"
                              label={gt({ context: "sidebar section" })`Active`}
                              visible={from !== null}
                              isDropTarget={dragTargetSection === "active"}
                            />,
                          );
                          break;
                        case "active-placeholder":
                          items.push(
                            <SidebarSectionPlaceholder
                              key="active-placeholder"
                              marker="active-placeholder"
                              label={gt({ context: "sidebar section" })`Active`}
                              showHint={
                                from !== null &&
                                (activeThreads.length === 0 ||
                                  (from === "active" &&
                                    activeThreads.length === 1 &&
                                    dragTargetSection !== null &&
                                    dragTargetSection !== "active"))
                              }
                              isDropTarget={dragTargetSection === "active"}
                            />,
                          );
                          break;
                        case "working-header":
                          items.push(
                            <SidebarSectionHeader
                              key="working-shelf-header"
                              marker="working-header"
                              className="mt-auto"
                              label={gt({ context: "sidebar section" })`Working`}
                              count={workingThreads.length}
                              toggle={{
                                expanded: workingShelfExpanded,
                                onToggle: toggleWorkingShelf,
                              }}
                            />,
                          );
                          break;
                        case "snoozed-header":
                          items.push(
                            <SidebarSectionHeader
                              key="snoozed-shelf-header"
                              marker="snoozed-header"
                              className={cn(workingThreads.length === 0 && "mt-auto")}
                              label={gt({ context: "sidebar section" })`Snoozed`}
                              count={snoozedThreads.length}
                              toggle={{
                                expanded: snoozedShelfExpanded,
                                onToggle: toggleSnoozedShelf,
                              }}
                            />,
                          );
                          break;
                        case "settled-header":
                          items.push(
                            <SidebarSectionHeader
                              key="settled-shelf-header"
                              marker="settled-header"
                              className={cn(
                                workingThreads.length + snoozedThreads.length === 0 && "mt-auto",
                              )}
                              label={gt({ context: "sidebar section" })`Settled`}
                              count={settledCount}
                              dragging={from !== null}
                              isDropTarget={dragTargetSection === "settled"}
                              toggle={{
                                expanded: settledShelfExpanded,
                                onToggle: toggleSettledShelf,
                              }}
                            />,
                          );
                          break;
                        case "settled-placeholder":
                          items.push(
                            <SidebarSectionPlaceholder
                              key="settled-placeholder"
                              marker="settled-placeholder"
                              label={gt({ context: "sidebar section" })`Settled`}
                              showHint={
                                from !== null &&
                                (renderedSettledThreads.length === 0 ||
                                  (from === "settled" &&
                                    renderedSettledThreads.length === 1 &&
                                    dragTargetSection !== null &&
                                    dragTargetSection !== "settled"))
                              }
                              isDropTarget={dragTargetSection === "settled"}
                            />,
                          );
                          break;
                      }
                    }
                    return items;
                  })()}
                  {settledShelfExpanded && hiddenSettledCount > 0 ? (
                    <li className="list-none">
                      <button
                        type="button"
                        data-sidebar-row="settled:more"
                        data-sidebar-parent="shelf:settled"
                        aria-disabled={olderSettledShelf.loading}
                        onClick={() => {
                          if (olderSettledShelf.loading) return;
                          olderSettledShelf.retry();
                          // A failed page was already counted when it was first asked for.
                          if (!olderSettledShelf.failed) showMoreSettled();
                        }}
                        className={REVEAL_ROW_CLASS_NAME}
                      >
                        {/* Plus means "add", so revealing more uses a chevron. */}
                        <ChevronDownIcon aria-hidden className="size-4 shrink-0" />
                        {olderSettledShelf.loading
                          ? gt`Loading`
                          : olderSettledShelf.failed
                            ? gt`Could not load older threads. Retry`
                            : gt`${plural(
                                {
                                  count: Math.min(
                                    hiddenSettledCount,
                                    THREAD_LIST_SETTLED_PAGE_COUNT,
                                  ),
                                },
                                {
                                  one: part`Show ${{ count: Math.min(hiddenSettledCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more`,
                                  other: part`Show ${{ count: Math.min(hiddenSettledCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more`,
                                },
                              )}`}
                      </button>
                    </li>
                  ) : null}
                </ul>
              </SidebarSortableContext>
            </DndContext>
          ) : null}
          {!isSearchingThreads && !sharedOnly && !scopedProjectGroups.length ? (
            <button
              type="button"
              className="mt-1.5 flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-sm text-sidebar-muted-foreground hover:bg-sidebar-row-hover"
              onClick={() => void router.navigate({ to: "/settings/archived" })}
            >
              <ArchiveIcon className="size-3.5" />
              {gt`Archived`}
            </button>
          ) : null}
        </SidebarGroup>
      </SidebarContent>
      <SidebarRecentlyDeletedShelf />
      <SidebarChromeFooter />
      <ProjectIconPickerDialog
        open={instantIconPickerOpen}
        onOpenChange={setInstantIconPickerOpen}
        current={instantFolderIcon}
        projectName={instantLabel}
        onSelect={(icon) => setInstantFolderIcon(icon)}
      />
    </SidebarFolderDrop>
  );
}
