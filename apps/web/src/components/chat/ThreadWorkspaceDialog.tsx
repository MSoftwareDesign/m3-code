import { useNowMinute } from "~/hooks/useNowMinute";
import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { foldSearchText } from "@t3tools/shared/path";
import { T, useGT } from "gt-react";
import { FolderXIcon, SearchIcon } from "lucide-react";
import { useRef, useState } from "react";
import { textDirection } from "~/textDirection";

import { m } from "../../i18n/messages";
import {
  useProject,
  useProjects,
  useThreadShellsForProjectRefs,
  useThreadShell,
} from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import {
  closeThreadWorkspaceDialog,
  openThreadWorkspaceDialog,
  threadWorkspaceDialogAtom,
  type ThreadWorkspaceDialogRequest,
} from "../../state/threadWorkspace";
import { useAtomCommand } from "../../state/use-atom-command";
import { DialogWindow } from "../DialogWindow";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Radio, RadioGroup } from "../ui/radio-group";
import {
  FOLDER_ORDER_STORAGE_KEY,
  isChatGptArchiveProject,
  isNoProjectScratch,
} from "../sidebar/sidebarFolderOrder";
import { toastManager } from "../ui/toast";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";

export function MissingWorkspaceWarning({
  thread,
  path,
  changeProject,
  canMove,
  checking,
  onCheck,
}: {
  readonly thread: ScopedThreadRef;
  readonly path: string;
  readonly changeProject: boolean;
  readonly canMove: boolean;
  readonly checking: boolean;
  readonly onCheck: () => void;
}) {
  const gt = useGT();
  return (
    <div className="chat-content-lane py-3">
      <Alert variant="warning" size="compact" controlAlignment="first-line">
        <FolderXIcon />
        <AlertTitle>
          <T>Workspace folder missing</T>
        </AlertTitle>
        <AlertDescription>
          <code className="break-all">{path}</code>
          <div className="flex flex-wrap gap-1.5">
            {canMove ? (
              <>
                <Button
                  size="xs"
                  onClick={() =>
                    openThreadWorkspaceDialog(
                      thread,
                      changeProject ? "project-directory" : "directory",
                    )
                  }
                >
                  {changeProject ? <T>Change project folder</T> : <T>Choose folder</T>}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => openThreadWorkspaceDialog(thread, "scratch")}
                >
                  <T>Continue without project</T>
                </Button>
              </>
            ) : null}
            <Button size="xs" variant="ghost" disabled={checking} onClick={onCheck}>
              {checking ? gt`Checking…` : gt`Check again`}
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    </div>
  );
}

export function ThreadWorkspaceDialogHost() {
  const request = useAtomValue(threadWorkspaceDialogAtom);
  return request === null ? null : (
    // The key is on the window wrapper: a request that replaces another opens in its own window.
    <DialogWindow key={request.id} onWindowClosed={() => closeThreadWorkspaceDialog(request)}>
      <ThreadWorkspaceDialog request={request} />
    </DialogWindow>
  );
}

function ThreadWorkspaceDialog({ request }: { readonly request: ThreadWorkspaceDialogRequest }) {
  const { thread, mode } = request;
  const gt = useGT();
  const shell = useThreadShell(thread);
  const current = useProject(shell ? scopeProjectRef(thread.environmentId, shell.projectId) : null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const query = foldSearchText(search.trim());
  const savedOrder = (() => {
    try {
      const raw = window.localStorage.getItem(FOLDER_ORDER_STORAGE_KEY);
      if (!raw) return [] as string[];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === "string")
        : [];
    } catch {
      return [] as string[];
    }
  })();
  const orderRank = new Map(savedOrder.map((key, idx) => [key, idx] as const));
  const projects = useProjects()
    .filter(
      (project) =>
        project.environmentId === thread.environmentId &&
        !project.archivedAt &&
        !isNoProjectScratch({ isScratch: project.isScratch, displayName: project.title }) &&
        (project.id !== shell?.projectId || shell.worktreePath !== null) &&
        (query === "" ||
          foldSearchText(project.title).includes(query) ||
          foldSearchText(project.workspaceRoot).includes(query)),
    )
    .toSorted((a, b) => {
      const aArchive = isChatGptArchiveProject({
        displayName: a.title,
        workspaceRoot: a.workspaceRoot,
      });
      const bArchive = isChatGptArchiveProject({
        displayName: b.title,
        workspaceRoot: b.workspaceRoot,
      });
      if (aArchive !== bArchive) return aArchive ? 1 : -1;
      const aRank =
        orderRank.get(`${a.environmentId}:${a.id}`) ??
        orderRank.get(a.id) ??
        Number.MAX_SAFE_INTEGER;
      const bRank =
        orderRank.get(`${b.environmentId}:${b.id}`) ??
        orderRank.get(b.id) ??
        Number.MAX_SAFE_INTEGER;
      if (aRank !== bRank) return aRank - bRank;
      return a.title.localeCompare(b.title, undefined, { numeric: true });
    });
  const move = useAtomCommand(projectEnvironment.moveThreadWorkspace, { reportFailure: false });
  const [selection, setSelection] = useState<ProjectId | "scratch" | null>(
    request.projectId ?? null,
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const source = shell?.worktreePath ?? current?.workspaceRoot;
  const showScratch =
    query === "" &&
    !isNoProjectScratch({ isScratch: current?.isScratch, displayName: current?.title ?? "" });
  const selectedProject = projects.find((project) => project.id === selection);
  const changesProject = selection !== shell?.projectId;
  const destination = useThreadShellsForProjectRefs(
    selectedProject && changesProject
      ? [scopeProjectRef(thread.environmentId, selectedProject.id)]
      : [],
  );
  const now = Date.parse(useNowMinute() + "Z");
  const enteringShared = destination.some(
    (row) => row.guestAccess?.scope === "project" && Date.parse(row.guestAccess.expiresAt) > now,
  );
  const currentAccess =
    changesProject && shell?.guestAccess && Date.parse(shell.guestAccess.expiresAt) > now
      ? shell.guestAccess.scope
      : null;
  const target =
    mode === "scratch" || (showScratch && selection === "scratch")
      ? ({ type: "scratch" } as const)
      : selectedProject
        ? ({ type: "project", projectId: selectedProject.id } as const)
        : null;
  const searchLabel = gt`Search projects`;
  const close = () => closeThreadWorkspaceDialog(request);
  const submit = async () => {
    if (!target || pending) return;
    setPending(true);
    setError(null);
    const result = await move({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, target },
    });
    setPending(false);
    if (result._tag === "Failure") {
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result), m) ??
          gt`Could not change the workspace.`,
      );
      return;
    }
    toastManager.add({
      type: "success",
      title: gt`Thread workspace updated`,
    });
    close();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogPopup
        className="max-h-[min(36rem,80dvh)]"
        initialFocus={(openType) =>
          openType === "touch" ? true : (searchInputRef.current ?? true)
        }
        showCloseButton={!pending}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {mode === "scratch" ? <T>Continue without project</T> : <T>Move thread to project</T>}
          </DialogTitle>
          <DialogDescription>
            {mode === "scratch" ? (
              <T>This thread will continue in an empty folder. Its conversation stays here.</T>
            ) : (
              <T>The conversation stays with the thread. Files stay in their current folder.</T>
            )}
          </DialogDescription>
          {mode === "project" ? (
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              {/* Native search inputs clear on Escape even during IME composition. */}
              <InputGroupInput
                ref={searchInputRef}
                type="text"
                role="searchbox"
                enterKeyHint="search"
                aria-label={searchLabel}
                placeholder={searchLabel}
                value={search}
                onValueChange={setSearch}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || event.defaultPrevented) return;
                  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                  const composing = event.nativeEvent.isComposing || event.keyCode === 229;
                  if (!composing && !search && !event.repeat) return;
                  event.stopPropagation();
                  if (composing) return;
                  event.preventDefault();
                  setSearch("");
                }}
                disabled={pending}
              />
            </InputGroup>
          ) : null}
        </DialogHeader>
        <DialogPanel>
          <form
            id="thread-workspace-form"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
            className="space-y-4"
          >
            {mode === "project" && source ? (
              <div className="space-y-1 text-sm">
                <div className="font-medium">
                  <T>Current folder</T>
                </div>
                <code className="block break-all text-xs text-muted-foreground">{source}</code>
              </div>
            ) : null}
            {mode === "project" && (projects.length > 0 || showScratch) ? (
              <RadioGroup
                aria-label={gt`Destination project`}
                value={target ? selection : ""}
                onValueChange={(value) => setSelection(value as ProjectId | "scratch")}
                disabled={pending}
              >
                {showScratch ? (
                  <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-border p-3">
                    <Radio value="scratch" />
                    <span className="text-sm font-medium">
                      <T>No project</T>
                    </span>
                  </label>
                ) : null}
                {projects.map((project) => (
                  <label
                    key={project.id}
                    className="flex cursor-pointer items-center gap-3 rounded-lg border border-border p-3"
                  >
                    <Radio value={project.id} />
                    <span className="min-w-0">
                      <span
                        className="block text-sm font-medium"
                        dir={textDirection(project.title)}
                      >
                        {project.title}
                      </span>
                      <span className="block break-all font-mono text-xs text-muted-foreground">
                        {project.workspaceRoot}
                      </span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
            ) : null}
            {mode === "project" && projects.length === 0 && !showScratch ? (
              <p role="status" className="text-sm text-muted-foreground">
                <T>No matching projects.</T>
              </p>
            ) : null}
            {target && (currentAccess || enteringShared) ? (
              <div
                role="status"
                className="space-y-1 rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs"
              >
                {currentAccess === "project" ? (
                  <p>{gt`Moving this chat out ends project guest access immediately. Moving it back requires a new invitation.`}</p>
                ) : currentAccess === "thread" ? (
                  <p>{gt`The individual live link stays active after this move. Stop sharing first to remove access.`}</p>
                ) : null}
                {enteringShared ? (
                  <p>{gt`This project has shared chats. Guests won’t see this chat automatically. Use Share after moving to invite them.`}</p>
                ) : null}
              </div>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter className="shrink-0">
          <Button variant="outline" onClick={close} disabled={pending}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form="thread-workspace-form" disabled={pending || target === null}>
            {pending ? (
              <T>Saving…</T>
            ) : currentAccess === "project" ? (
              <T>Move and stop sharing</T>
            ) : mode === "scratch" ? (
              <T>Continue</T>
            ) : (
              <T>Move thread</T>
            )}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
