import { Schema } from "effect";

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

export const SidebarManualSortModeSchema = Schema.Literals([
  "manual",
  "az",
  "za",
  "newest",
  "oldest",
]);
export type SidebarManualSortMode = typeof SidebarManualSortModeSchema.Type;

export const FOLDER_ORDER_STORAGE_KEY = "m3:sidebar:folder-order";
export const FOLDER_ORDER_SCHEMA = Schema.Array(Schema.String);
export const FOLDER_SORT_MODE_STORAGE_KEY = "m3:sidebar:folder-sort-mode";
export const FOLDER_THREAD_ORDER_STORAGE_KEY = "m3:sidebar:folder-thread-order";
export const FOLDER_THREAD_ORDER_SCHEMA = Schema.Record(Schema.String, Schema.Array(Schema.String));
export const FOLDER_THREAD_SORT_STORAGE_KEY = "m3:sidebar:folder-thread-sort";
export const FOLDER_THREAD_SORT_SCHEMA = Schema.Record(Schema.String, SidebarManualSortModeSchema);

export const EMPTY_STRING_ARRAY: readonly string[] = [];
export const EMPTY_STRING_RECORD: Record<string, string> = {};
export const EMPTY_THREAD_ORDER_RECORD: Readonly<Record<string, readonly string[]>> = {};
export const EMPTY_THREAD_SORT_RECORD: Readonly<Record<string, SidebarManualSortMode>> = {};

export function clearDropEdgeAttribute(element: HTMLElement | null | undefined): void {
  element?.removeAttribute("data-sidebar-drop-edge");
}

export function startFolderPointerDrag(input: {
  readonly projectKey: string;
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly distance: number;
  readonly getFolderKeys: () => readonly string[];
  readonly onDraggingChange: (draggingKey: string | null) => void;
  readonly onReorder: (nextKeys: readonly string[]) => void;
}): void {
  let dragging = false;
  let dropTarget: { element: HTMLElement; targetKey: string; edge: "before" | "after" } | null =
    null;

  const clearTarget = () => {
    if (dropTarget) {
      dropTarget.element.removeAttribute("data-sidebar-drop-edge");
      dropTarget = null;
    }
  };

  const suppressNextClick = (clickEvent: Event) => {
    clickEvent.stopPropagation();
    clickEvent.preventDefault();
    window.removeEventListener("click", suppressNextClick, true);
  };

  const cleanup = () => {
    clearTarget();
    input.onDraggingChange(null);
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    window.removeEventListener("keydown", onKeyDown, true);
  };

  const updateTarget = (clientX: number, clientY: number) => {
    let hovered = document
      .elementFromPoint(clientX, clientY)
      ?.closest<HTMLElement>("[data-project-folder]:not([data-project-scratch='true'])");
    if (!hovered) {
      // Allow dropping anywhere along the sidebar list (including over expanded threads inside a folder).
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-project-folder]:not([data-project-scratch='true'])",
        ),
      );
      let best: { el: HTMLElement; dist: number } | null = null;
      for (const el of candidates) {
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0 || rect.width <= 0) continue;
        if (clientX < rect.left - 48 || clientX > rect.right + 48) continue;
        const centerY = rect.top + rect.height / 2;
        const dist = Math.abs(clientY - centerY);
        if (!best || dist < best.dist) best = { el, dist };
      }
      if (best) hovered = best.el;
    }
    const targetKey = hovered?.dataset.projectFolder;
    if (!hovered || !targetKey || targetKey === input.projectKey) {
      clearTarget();
      return;
    }
    const rect = hovered.getBoundingClientRect();
    const edge: "before" | "after" = clientY < rect.top + rect.height / 2 ? "before" : "after";
    if (dropTarget && dropTarget.element !== hovered) {
      dropTarget.element.removeAttribute("data-sidebar-drop-edge");
    }
    hovered.setAttribute("data-sidebar-drop-edge", edge);
    dropTarget = { element: hovered, targetKey, edge };
  };

  const onMove = (moveEvent: PointerEvent) => {
    if (moveEvent.pointerId !== input.pointerId) return;
    if ((moveEvent.buttons & 1) === 0) {
      cleanup();
      return;
    }
    if (!dragging) {
      if (
        Math.hypot(moveEvent.clientX - input.startX, moveEvent.clientY - input.startY) <
        input.distance
      ) {
        return;
      }
      dragging = true;
      input.onDraggingChange(input.projectKey);
      window.getSelection()?.removeAllRanges();
    }
    if (moveEvent.cancelable) moveEvent.preventDefault();
    updateTarget(moveEvent.clientX, moveEvent.clientY);
  };

  const onUp = (upEvent: PointerEvent) => {
    if (upEvent.pointerId !== input.pointerId) return;
    if (dragging) {
      window.addEventListener("click", suppressNextClick, true);
      window.setTimeout(() => window.removeEventListener("click", suppressNextClick, true), 0);
      updateTarget(upEvent.clientX, upEvent.clientY);
      if (dropTarget) {
        const nextKeys = reorderKeysByPlacement(
          input.getFolderKeys(),
          input.projectKey,
          dropTarget.targetKey,
          dropTarget.edge,
        );
        if (nextKeys) input.onReorder(nextKeys);
      }
    }
    cleanup();
  };

  const onCancel = (cancelEvent: PointerEvent) => {
    if (cancelEvent.pointerId === input.pointerId) cleanup();
  };

  const onKeyDown = (keyEvent: KeyboardEvent) => {
    if (keyEvent.key === "Escape") {
      keyEvent.preventDefault();
      cleanup();
    }
  };

  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onCancel, true);
  window.addEventListener("keydown", onKeyDown, true);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function compareLabels(a: string, b: string): number {
  return collator.compare(a, b) || a.localeCompare(b);
}

function threadTimestampMs(
  thread: Pick<EnvironmentThreadShell, "createdAt" | "updatedAt"> & {
    readonly latestUserAuthoredMessageAt?: string | null | undefined;
  },
): number {
  const iso = thread.latestUserAuthoredMessageAt ?? thread.updatedAt ?? thread.createdAt;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function threadCreatedMs(thread: Pick<EnvironmentThreadShell, "createdAt">): number {
  const parsed = Date.parse(thread.createdAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Moves `activeKey` before or after `targetKey` inside `keys`. Returns null if no change. */
export function reorderKeysByPlacement(
  keys: readonly string[],
  activeKey: string,
  targetKey: string,
  placement: "before" | "after",
): string[] | null {
  if (activeKey === targetKey) return null;
  if (!keys.includes(activeKey) || !keys.includes(targetKey)) return null;
  const withoutActive = keys.filter((key) => key !== activeKey);
  const targetIndex = withoutActive.indexOf(targetKey);
  if (targetIndex < 0) return null;
  const insertAt = placement === "after" ? targetIndex + 1 : targetIndex;
  const next = [...withoutActive.slice(0, insertAt), activeKey, ...withoutActive.slice(insertAt)];
  return next.every((key, index) => key === keys[index]) ? null : next;
}

export type SpecialArchivePlacement = "bottom" | "top" | "sorted";
export type SpecialInstantPlacement = "top" | "bottom";

export const SPECIAL_FOLDER_PLACEMENT_STORAGE_KEY = "m3:sidebar:special-placement";
export const SPECIAL_FOLDER_PLACEMENT_SCHEMA = Schema.Struct({
  instant: Schema.Literals(["top", "bottom"]),
  archive: Schema.Literals(["bottom", "top", "sorted"]),
});
export const DEFAULT_SPECIAL_FOLDER_PLACEMENT: {
  readonly instant: SpecialInstantPlacement;
  readonly archive: SpecialArchivePlacement;
} = { instant: "top", archive: "bottom" };

const CHATGPT_ARCHIVE_PATH_PATTERN = /(?:^|[\\/])chatgpt[\s_-]*archive(?:$|[\\/])/i;

/**
 * Robustly detects a ChatGPT Archive project even after the user renames it, by matching
 * either its workspace path (standard for imported archives) or its display name.
 */
export function isChatGptArchiveProject(
  group: {
    readonly displayName: string;
    readonly workspaceRoot?: string | null | undefined;
    readonly memberProjects?: ReadonlyArray<{ readonly workspaceRoot?: string | null | undefined }>;
  },
  label?: string | null,
): boolean {
  const candidates = [
    group.workspaceRoot,
    ...(group.memberProjects?.map((member) => member.workspaceRoot) ?? []),
  ];
  for (const path of candidates) {
    if (typeof path === "string" && CHATGPT_ARCHIVE_PATH_PATTERN.test(path.trim())) {
      return true;
    }
  }
  const normalizedLabel = (label ?? group.displayName).trim().toLowerCase();
  return (
    normalizedLabel === "chatgpt archive" ||
    group.displayName.trim().toLowerCase() === "chatgpt archive"
  );
}

export function isNoProjectScratch(
  group: {
    readonly isScratch?: boolean | undefined;
    readonly displayName: string;
  },
  label?: string | null,
): boolean {
  return (
    group.isScratch === true ||
    (label ?? "").trim().toLowerCase() === "no project" ||
    group.displayName.trim().toLowerCase() === "no project"
  );
}

/**
 * Deduplicates duplicate `No project` scratch folders per environment (e.g. legacy `~/.t3/scratch`
 * alongside empty `~/.m3-code/scratch`), keeping the populated one (or first) so no list shows two.
 */
export function dedupeScratchProjectGroups<
  TGroup extends {
    readonly projectKey: string;
    readonly isScratch?: boolean | undefined;
    readonly displayName: string;
    readonly workspaceRoot?: string | null | undefined;
    readonly memberProjects?: ReadonlyArray<{
      readonly environmentId: string;
      readonly workspaceRoot?: string | null | undefined;
    }>;
  },
>(groups: readonly TGroup[], getThreadCount?: (group: TGroup) => number): TGroup[] {
  const envKeyFor = (group: TGroup) =>
    group.memberProjects
      ?.map((m) => m.environmentId)
      .slice()
      .sort()
      .join(",") || "local";

  const bestScratchByEnv = new Map<string, TGroup>();
  for (const group of groups) {
    if (!isNoProjectScratch(group)) continue;
    const envKey = envKeyFor(group);
    const existing = bestScratchByEnv.get(envKey);
    if (!existing) {
      bestScratchByEnv.set(envKey, group);
      continue;
    }
    const existingThreads = getThreadCount ? getThreadCount(existing) : 0;
    const candidateThreads = getThreadCount ? getThreadCount(group) : 0;
    if (candidateThreads > existingThreads) {
      bestScratchByEnv.set(envKey, group);
      continue;
    }
    // Without thread counts (e.g. Settings picker), prefer the legacy ~/.t3/scratch if present over empty ~/.m3-code/scratch.
    if (
      !getThreadCount &&
      existing.workspaceRoot?.includes("/.m3-code/scratch") &&
      group.workspaceRoot?.includes("/.t3/scratch")
    ) {
      bestScratchByEnv.set(envKey, group);
    }
  }

  return groups.filter((group) => {
    if (!isNoProjectScratch(group)) return true;
    return bestScratchByEnv.get(envKeyFor(group))?.projectKey === group.projectKey;
  });
}

/**
 * Orders project folders so `No project` (`isScratch`) is always first and
 * `ChatGPT Archive` honors its placement (default: pinned last right above `Settled`),
 * while remaining folders keep a persistent/sorted order that does not jump when threads update.
 */
export function orderFoldersWithPinnedScratch<
  TGroup extends {
    readonly projectKey: string;
    readonly isScratch?: boolean | undefined;
    readonly displayName: string;
    readonly workspaceRoot?: string | null | undefined;
    readonly memberProjects?: ReadonlyArray<{ readonly workspaceRoot?: string | null | undefined }>;
    readonly archived?: boolean | undefined;
  },
>(input: {
  readonly groups: readonly TGroup[];
  readonly mode: SidebarManualSortMode;
  readonly preferredOrder: readonly string[];
  readonly archivePlacement?: SpecialArchivePlacement | undefined;
  readonly getLabel: (group: TGroup) => string;
  readonly getActivityMs: (group: TGroup) => number;
}): TGroup[] {
  const archivePlacement = input.archivePlacement ?? "bottom";
  const isPinnedNoProject = (group: TGroup) => isNoProjectScratch(group, input.getLabel(group));
  const isArchive = (group: TGroup) =>
    !isPinnedNoProject(group) && isChatGptArchiveProject(group, input.getLabel(group));

  const scratch = input.groups.filter(isPinnedNoProject);
  const topArchive = archivePlacement === "top" ? input.groups.filter(isArchive) : ([] as TGroup[]);
  const bottomArchive =
    archivePlacement === "bottom" ? input.groups.filter(isArchive) : ([] as TGroup[]);
  const regular = input.groups.filter(
    (group) => !isPinnedNoProject(group) && (archivePlacement === "sorted" || !isArchive(group)),
  );

  if (input.mode === "az" || input.mode === "za") {
    const dir = input.mode === "az" ? 1 : -1;
    regular.sort(
      (left, right) =>
        dir * compareLabels(input.getLabel(left), input.getLabel(right)) ||
        left.projectKey.localeCompare(right.projectKey),
    );
    return [...scratch, ...topArchive, ...regular, ...bottomArchive];
  }

  if (input.mode === "newest" || input.mode === "oldest") {
    const dir = input.mode === "newest" ? -1 : 1;
    regular.sort(
      (left, right) =>
        dir * (input.getActivityMs(left) - input.getActivityMs(right)) ||
        compareLabels(input.getLabel(left), input.getLabel(right)) ||
        left.projectKey.localeCompare(right.projectKey),
    );
    return [...scratch, ...topArchive, ...regular, ...bottomArchive];
  }

  // Manual / persistent order: known keys keep their exact saved positions; newly added folders
  // sit deterministically above or below without re-sorting when messages arrive.
  const indexByKey = new Map(input.preferredOrder.map((key, index) => [key, index] as const));
  const known: TGroup[] = [];
  const unseen: TGroup[] = [];
  for (const group of regular) {
    if (indexByKey.has(group.projectKey)) known.push(group);
    else unseen.push(group);
  }
  known.sort((left, right) => indexByKey.get(left.projectKey)! - indexByKey.get(right.projectKey)!);
  unseen.sort(
    (left, right) =>
      compareLabels(input.getLabel(left), input.getLabel(right)) ||
      left.projectKey.localeCompare(right.projectKey),
  );
  return [...scratch, ...topArchive, ...unseen, ...known, ...bottomArchive];
}

/**
 * Orders threads inside a folder persistently.
 * In `manual` mode, already-ordered threads keep their exact relative order even when messages
 * arrive or threads enter a Working state; unseen threads appear cleanly at the top by creation time.
 */
export function orderFolderThreads<
  TThread extends Pick<
    EnvironmentThreadShell,
    "id" | "environmentId" | "title" | "createdAt" | "updatedAt"
  > & {
    readonly latestUserAuthoredMessageAt?: string | null | undefined;
  },
>(input: {
  readonly threads: readonly TThread[];
  readonly mode: SidebarManualSortMode;
  readonly preferredKeys: readonly string[];
  readonly getKey: (thread: TThread) => string;
}): TThread[] {
  const { threads, mode, preferredKeys, getKey } = input;
  if (threads.length <= 1) return [...threads];

  if (mode === "az" || mode === "za") {
    const dir = mode === "az" ? 1 : -1;
    return [...threads].sort(
      (left, right) =>
        dir * compareLabels(left.title.trim() || "Untitled", right.title.trim() || "Untitled") ||
        left.id.localeCompare(right.id),
    );
  }

  if (mode === "newest" || mode === "oldest") {
    const dir = mode === "newest" ? -1 : 1;
    return [...threads].sort(
      (left, right) =>
        dir * (threadTimestampMs(left) - threadTimestampMs(right)) ||
        dir * (threadCreatedMs(left) - threadCreatedMs(right)) ||
        left.id.localeCompare(right.id),
    );
  }

  const indexByKey = new Map(preferredKeys.map((key, index) => [key, index] as const));
  const known: TThread[] = [];
  const unseen: TThread[] = [];
  for (const thread of threads) {
    if (indexByKey.has(getKey(thread))) known.push(thread);
    else unseen.push(thread);
  }
  known.sort((left, right) => indexByKey.get(getKey(left))! - indexByKey.get(getKey(right))!);
  // Unseen threads sort by immutable creation time so existing or newly created items never jump on reply.
  unseen.sort(
    (left, right) =>
      threadCreatedMs(right) - threadCreatedMs(left) || left.id.localeCompare(right.id),
  );
  return [...unseen, ...known];
}
