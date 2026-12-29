import {
  bindRoom,
  createEntry,
  findSharedRouteForThread,
  roomRequest,
  useRooms,
} from "../rooms/rooms";
import { randomUUID } from "~/lib/utils";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { ProjectSharePanel } from "./ProjectSharePanel";
import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type ChatAttachment,
  type GuestMessageId,
  type ScopedThreadRef,
  type ThreadGuestShare,
} from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { msg, T, useGT, plural, part } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Code2Icon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileTextIcon,
  GlobeIcon,
  Link2Icon,
  LockIcon,
  SettingsIcon,
  Share2Icon,
  SlidersHorizontalIcon,
  UploadIcon,
  UserIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { useProjects, useQuietThreadProjection } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { useIsThreadPrivate } from "~/privateThreadsStore";
import { DialogWindow } from "../DialogWindow";
import { requestRevealOrReopenSettingsPopout } from "../SettingsPopoutWindow";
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
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { useAssetUrls } from "~/assets/assetUrls";
import { type ChatFileAttachment, isImageAttachment } from "../../types";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "./ExpandedImagePreview";
import { GuestMessageAttachments } from "./GuestMessageAttachments";
import { GuestMessageName, guestBubbleClassName } from "./guestMessageStyle";
import { canShareWithGuestAtom } from "./guestShareAvailability";
import { guestShareDialog, openGuestShareDialog } from "./guestShareDialogState";
import {
  buildSharedThreadBundle,
  buildShareHandoffPrompt,
  buildShareMarkdown,
  encodeShareHandoffCode,
  parseSharedThreadInput,
  safeShareFilename,
  updateSharePreferences,
  useSharePreferences,
  type ShareDialogTab,
  type ShareMessageLimit,
} from "./threadShare.logic";

function useThreadGuestShare(threadRef: ScopedThreadRef | null): ThreadGuestShare | null {
  return useQuietThreadProjection(threadRef)?.projection.thread.guestShare ?? null;
}

/** Compact top-right header Share button placed beside Private Mode & Side Chat. */
export function ShareChatHeaderButton({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const activeShare = useThreadGuestShare(threadRef);
  const expired = useDeadlinePassed(activeShare ? Date.parse(activeShare.expiresAt) : null);
  const hasLiveShare = activeShare !== null && !expired;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          variant="ghost"
          size="icon"
          data-testid="chat-header-share-btn"
          className="relative size-[var(--workspace-titlebar-control-size)] shrink-0"
          aria-label={hasLiveShare ? gt`Share chat (live guest link active)` : gt`Share chat`}
          onClick={() => openGuestShareDialog(threadRef)}
        />
      }
      label={hasLiveShare ? gt`Share chat (live link active)` : gt`Share chat`}
    >
      <Share2Icon aria-hidden className="size-4" />
      {hasLiveShare ? (
        <span
          aria-hidden
          data-testid="chat-header-share-active-dot"
          className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-success ring-1 ring-background"
        />
      ) : null}
    </SharedTooltipTrigger>
  );
}

export function GuestShareDialogHost() {
  const request = useAtomValue(guestShareDialog.atom);
  if (request === null) return null;
  const close = () => guestShareDialog.close(request);
  return (
    <DialogWindow key={request.id} onWindowClosed={close}>
      <GuestShareDialog threadRef={request.threadRef} onClose={close} />
    </DialogWindow>
  );
}

type CreateState =
  | { readonly status: "idle" }
  | { readonly status: "creating" }
  | { readonly status: "created"; readonly url: string }
  | { readonly status: "failed"; readonly message: string };

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function GuestShareDialog({
  threadRef,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const router = useRouter();
  const projects = useProjects();
  const localEnvironment = usePrimaryEnvironmentId();
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const activeShare = projection?.thread.guestShare ?? null;
  const isPrivateThread = useIsThreadPrivate(threadRef.threadId);
  const prefs = useSharePreferences();
  const canShareWithGuest = useAtomValue(canShareWithGuestAtom(threadRef.environmentId));
  const canCreate = useAtomValue(
    serverEnvironment.createGuestShare.permissionAtom(threadRef.environmentId),
  );
  const createGuestShare = useAtomCommand(serverEnvironment.createGuestShare, {
    reportFailure: false,
  });
  const closeGuestShare = useOrchestrationCommand(threadEnvironment.closeGuestShare, {
    label: "stop guest share",
  });
  const { handleNewThread, defaultProjectRef } = useHandleNewThread();

  const { copyToClipboard: copyLink, isCopied: linkCopied } = useCopyToClipboard({
    target: {
      target: "guest link",
      unavailableMessage: msg("Clipboard API is unavailable while copying guest link."),
      failureMessage: msg("Failed to copy guest link to the clipboard."),
    },
  });

  const [activeTab, setActiveTab] = useState<ShareDialogTab>(() => {
    if (prefs.defaultTab === "live" && !canShareWithGuest && activeShare === null) {
      return "handoff";
    }
    return prefs.defaultTab;
  });
  const [state, setState] = useState<CreateState>({ status: "idle" });
  const [projectBusy, setProjectBusy] = useState(false);
  const [projectMode, setProjectMode] = useState(false);
  const [closingShare, setClosingShare] = useState(false);
  const [privateConfirmed, setPrivateConfirmed] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [copiedAction, setCopiedAction] = useState<"prompt" | "code" | "markdown" | null>(null);
  const [importInput, setImportInput] = useState("");
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const threadTitle = projection?.thread.title ?? gt`Shared Chat`;
  const threadProject = projection?.thread.projectId
    ? projects.find(
        (candidate) =>
          candidate.environmentId === threadRef.environmentId &&
          candidate.id === projection.thread.projectId,
      )
    : undefined;
  const rawMessages = (projection?.messages ?? []).map((entry) => ({
    role: entry.role,
    text: entry.text,
    createdAt: String(entry.createdAt),
  }));
  const shareBlockedByPrivacy = isPrivateThread && !privateConfirmed;

  // Google Drive direct sharing state (Google Docs–style email + link sharing)
  const roomsState = useRooms();
  const hasDesktopDriveSharing =
    Boolean(window.desktopBridge?.sharedRooms) &&
    threadRef.environmentId === localEnvironment &&
    Boolean(threadProject);
  const existingSharedRoute = hasDesktopDriveSharing
    ? findSharedRouteForThread(threadRef.threadId)
    : null;
  const [activeRoomId, setActiveRoomId] = useState<string | null>(
    () => existingSharedRoute?.room ?? null,
  );
  const [activeRoomChatId, setActiveRoomChatId] = useState<string | null>(
    () => existingSharedRoute?.chat ?? null,
  );
  const [shareEmailInput, setShareEmailInput] = useState("");
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [drivePermissions, setDrivePermissions] = useState<
    ReadonlyArray<{
      readonly id?: string | undefined;
      readonly label: string;
      readonly email?: string | undefined;
      readonly role: string;
    }>
  >([]);
  const [anyoneWithLink, setAnyoneWithLink] = useState(false);
  const [sharedLinkCopied, setSharedLinkCopied] = useState(false);
  const [showMoreOptions, setShowMoreOptions] = useState(() => !hasDesktopDriveSharing);

  const sharedRoomId = activeRoomId ?? existingSharedRoute?.room ?? null;
  const sharedChatId = activeRoomChatId ?? existingSharedRoute?.chat ?? sharedRoomId;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch live Drive collaborator list when Share dialog opens for an already-shared chat
  useEffect(() => {
    if (!hasDesktopDriveSharing || !roomsState.driveEmail || !sharedRoomId) return;
    let cancelled = false;
    void roomRequest({ action: "access", room: sharedRoomId })
      .then((res) => {
        if (cancelled) return;
        if (res.permissions) setDrivePermissions(res.permissions);
        if (typeof res.anyoneWithLink === "boolean") setAnyoneWithLink(res.anyoneWithLink);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [hasDesktopDriveSharing, roomsState.driveEmail, sharedRoomId]);

  const ensureDriveSharedRoom = async (): Promise<{ room: string; chat: string }> => {
    if (sharedRoomId && sharedChatId) return { room: sharedRoomId, chat: sharedChatId };
    if (!threadProject) throw new Error("Project unavailable");
    const room = randomUUID();
    const chat = randomUUID();
    const fullHistory = rawMessages
      .map((entry) => `${entry.role === "assistant" ? "assistant" : "user"}: ${entry.text}`)
      .join("\n\n")
      .slice(0, 1_900_000);
    await roomRequest({
      action: "write",
      entry: {
        ...createEntry(room, chat, "invite", threadTitle.slice(0, 200) || "Shared chat", ""),
        id: room,
        chats: [
          { id: chat, title: threadTitle.slice(0, 200) || "Shared chat", history: fullHistory },
        ],
      },
    });
    bindRoom(room, {
      project: threadProject.id,
      threads: {},
      sources: { [chat]: threadRef.threadId },
    });
    setActiveRoomId(room);
    setActiveRoomChatId(chat);
    return { room, chat };
  };

  const handleConnectDrive = async () => {
    if (driveBusy) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      await roomRequest({ action: "drive" });
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not connect Google Drive.`);
    } finally {
      setDriveBusy(false);
    }
  };

  const handleShareByEmail = async () => {
    const email = shareEmailInput.trim();
    if (!email || driveBusy || shareBlockedByPrivacy) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const target = await ensureDriveSharedRoom();
      const res = await roomRequest({
        action: "shareEmail",
        room: target.room,
        email,
        role: "writer",
      });
      if (res.permissions) setDrivePermissions(res.permissions);
      if (typeof res.anyoneWithLink === "boolean") setAnyoneWithLink(res.anyoneWithLink);
      setShareEmailInput("");
      toastManager.add({
        type: "success",
        title: gt`Shared with ${email}`,
        description: gt`They can now open this full chat in M3 Code.`,
      });
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not share with that email.`);
    } finally {
      setDriveBusy(false);
    }
  };

  const handleRemoveCollaborator = async (permissionId: string) => {
    if (!sharedRoomId || driveBusy) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const res = await roomRequest({
        action: "removeAccess",
        room: sharedRoomId,
        permissionId,
      });
      if (res.permissions) setDrivePermissions(res.permissions);
      if (typeof res.anyoneWithLink === "boolean") setAnyoneWithLink(res.anyoneWithLink);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not update access.`);
    } finally {
      setDriveBusy(false);
    }
  };

  const handleToggleAnyoneWithLink = async (nextAnyone: boolean) => {
    if (driveBusy || shareBlockedByPrivacy) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const target = await ensureDriveSharedRoom();
      const res = await roomRequest({
        action: "setLinkAccess",
        room: target.room,
        anyone: nextAnyone,
      });
      if (res.permissions) setDrivePermissions(res.permissions);
      if (typeof res.anyoneWithLink === "boolean") setAnyoneWithLink(res.anyoneWithLink);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not update link access.`);
    } finally {
      setDriveBusy(false);
    }
  };

  const handleCopySharedChatLink = async () => {
    if (driveBusy || shareBlockedByPrivacy) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const target = await ensureDriveSharedRoom();
      const deepLink = `t3code://app/#/shared/${target.room}/${target.chat}`;
      copyLink(deepLink);
      setSharedLinkCopied(true);
      window.setTimeout(() => setSharedLinkCopied(false), 2000);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not create share link.`);
    } finally {
      setDriveBusy(false);
    }
  };

  const bundle = buildSharedThreadBundle(
    {
      title: threadTitle,
      projectTitle: threadProject?.isScratch ? null : threadProject?.title,
      branch: projection?.thread.branch ?? null,
      messages: rawMessages,
    },
    prefs,
  );
  const handoffPrompt = buildShareHandoffPrompt(bundle, prefs);
  const handoffCode = encodeShareHandoffCode(bundle);
  const markdownText = buildShareMarkdown(bundle, prefs);
  const jsonText = JSON.stringify(bundle, null, 2);

  const parsedImport = importInput.trim().length > 0 ? parseSharedThreadInput(importInput) : null;

  const selectTab = (tab: ShareDialogTab) => {
    setActiveTab(tab);
    setCopiedAction(null);
    if (tab === "live" || tab === "handoff" || tab === "export") {
      updateSharePreferences({ defaultTab: tab });
    }
  };

  const copyPayload = async (kind: "prompt" | "code" | "markdown", text: string) => {
    if (shareBlockedByPrivacy) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAction(kind);
    } catch {
      toastManager.add({
        type: "error",
        title: gt`Could not copy to clipboard`,
      });
    }
  };

  const createLiveLink = async () => {
    if (shareBlockedByPrivacy) return;
    setState({ status: "creating" });
    const result = await createGuestShare({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    });
    if (result._tag === "Success") {
      setState({ status: "created", url: result.value.url });
      return;
    }
    if (isAtomCommandInterrupted(result)) {
      setState({ status: "idle" });
      return;
    }
    const error = squashAtomCommandFailure(result);
    setState({
      status: "failed",
      message: error instanceof Error ? error.message : gt`Could not create a guest link.`,
    });
  };

  const stopLiveLink = async () => {
    setClosingShare(true);
    await closeGuestShare({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    });
    setClosingShare(false);
    setState({ status: "idle" });
  };

  const openSettings = (to: "/settings/access" | "/settings/connections" | "/settings/labs") => {
    requestRevealOrReopenSettingsPopout();
    void router.navigate({ to });
    onClose();
  };

  const handleImportFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImportInput(reader.result);
      }
    };
    reader.readAsText(file);
    event.target.value = "";
  };

  const handleContinueImported = async () => {
    if (!parsedImport || importing) return;
    const targetProject =
      threadProject !== undefined
        ? scopeProjectRef(threadProject.environmentId, threadProject.id)
        : defaultProjectRef;
    if (!targetProject) {
      toastManager.add({
        type: "warning",
        title: gt`Add or select a project first to continue this shared chat.`,
      });
      return;
    }
    setImporting(true);
    try {
      const prompt = buildShareHandoffPrompt(parsedImport, prefs);
      await handleNewThread(targetProject, { prompt });
      onClose();
    } catch {
      toastManager.add({ type: "error", title: gt`Could not open the shared chat. Try again.` });
    }
    setImporting(false);
  };

  const formatCharCount = (count: number) =>
    count >= 1000 ? `${(count / 1000).toFixed(1)}k chars` : `${count} chars`;

  const tabButtonClass = (tab: ShareDialogTab) =>
    cn(
      "inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
      activeTab === tab
        ? "bg-background text-foreground shadow-xs ring-1 ring-border/70"
        : "text-muted-foreground hover:text-foreground",
    );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !projectBusy && state.status !== "creating") onClose();
      }}
    >
      <DialogPopup className="max-w-xl" data-testid="share-chat-dialog">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <Share2Icon className="size-4 text-primary" aria-hidden />
              <T>Share chat</T>
            </span>
          </DialogTitle>
          <DialogDescription>
            <span className="block truncate">{threadTitle}</span>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="space-y-3">
            {/* Private Mode safeguard */}
            {isPrivateThread ? (
              <div
                data-testid="share-private-warning"
                className="space-y-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2.5 text-xs"
              >
                <div className="flex items-center gap-1.5 font-medium text-primary">
                  <LockIcon className="size-3.5 shrink-0" aria-hidden />
                  {gt`Private Mode is on for this chat`}
                </div>
                <p className="text-muted-foreground">
                  {gt`Sharing or exporting will copy content outside this private session.`}
                </p>
                <label className="inline-flex cursor-pointer items-center gap-2 text-foreground">
                  <input
                    type="checkbox"
                    checked={privateConfirmed}
                    onChange={(event) => setPrivateConfirmed(event.target.checked)}
                    data-testid="share-private-confirm-checkbox"
                    className="size-3.5 accent-primary"
                  />
                  <span>{gt`I want to share this private chat`}</span>
                </label>
              </div>
            ) : null}

            {/* Primary Google Docs–style Share section (email + link synced via Google Drive) */}
            {hasDesktopDriveSharing ? (
              <div className="space-y-3 rounded-xl border border-border/80 bg-muted/15 p-3.5 text-xs">
                {!roomsState.driveEmail ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="font-medium text-foreground">
                        {gt`Share directly by email or link`}
                      </div>
                      <p className="text-muted-foreground">
                        {gt`Connect Google Drive once — M3 syncs the full chat automatically behind the scenes.`}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      disabled={driveBusy || shareBlockedByPrivacy}
                      onClick={() => void handleConnectDrive()}
                    >
                      {driveBusy ? gt`Connecting…` : gt`Connect Google Drive`}
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <Input
                        type="email"
                        aria-label={gt`Add people by email`}
                        placeholder={gt`Add people by email (e.g. name@gmail.com)`}
                        value={shareEmailInput}
                        disabled={driveBusy || shareBlockedByPrivacy}
                        data-testid="share-email-input"
                        onChange={(event) => setShareEmailInput(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && shareEmailInput.trim()) {
                            event.preventDefault();
                            void handleShareByEmail();
                          }
                        }}
                      />
                      <Button
                        size="sm"
                        disabled={driveBusy || shareBlockedByPrivacy || !shareEmailInput.trim()}
                        data-testid="share-email-submit-btn"
                        onClick={() => void handleShareByEmail()}
                      >
                        {driveBusy ? gt`Sharing…` : gt`Share`}
                      </Button>
                    </div>

                    {drivePermissions.length > 0 ? (
                      <div className="space-y-1.5">
                        <div className="text-2xs font-medium text-muted-foreground">
                          {gt`People with access`}
                        </div>
                        <ul className="divide-y rounded-lg border bg-background/60">
                          {drivePermissions.map((person) => {
                            const isOwner = person.role === "owner";
                            return (
                              <li
                                key={person.id ?? `${person.label}:${person.role}`}
                                className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-medium text-foreground">
                                    {person.label}
                                  </div>
                                  {person.email && person.email !== person.label ? (
                                    <div className="truncate text-2xs text-muted-foreground">
                                      {person.email}
                                    </div>
                                  ) : null}
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <span className="rounded-full border bg-muted/40 px-2 py-0.5 text-2xs capitalize text-muted-foreground">
                                    {person.role === "writer" ? gt`Editor` : person.role}
                                  </span>
                                  {!isOwner && person.id ? (
                                    <button
                                      type="button"
                                      aria-label={gt`Remove ${person.label}`}
                                      disabled={driveBusy}
                                      onClick={() => void handleRemoveCollaborator(person.id!)}
                                      className="cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                                    >
                                      <XIcon className="size-3" />
                                    </button>
                                  ) : null}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ) : null}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                      <button
                        type="button"
                        disabled={driveBusy || shareBlockedByPrivacy}
                        onClick={() => void handleToggleAnyoneWithLink(!anyoneWithLink)}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-muted/50"
                      >
                        {anyoneWithLink ? (
                          <GlobeIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                        ) : (
                          <LockIcon
                            className="size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden
                          />
                        )}
                        <span>
                          <span className="block font-medium text-foreground">
                            {anyoneWithLink ? gt`Anyone with the link` : gt`Restricted`}
                          </span>
                          <span className="block text-2xs text-muted-foreground">
                            {anyoneWithLink
                              ? gt`Anyone with the link can open & continue in M3`
                              : gt`Only people added above can open`}
                          </span>
                        </span>
                      </button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={driveBusy || shareBlockedByPrivacy}
                        data-testid="share-copy-m3-link-btn"
                        onClick={() => void handleCopySharedChatLink()}
                      >
                        {sharedLinkCopied ? (
                          <CheckIcon className="mr-1.5 size-3.5" aria-hidden />
                        ) : (
                          <Link2Icon className="mr-1.5 size-3.5" aria-hidden />
                        )}
                        {sharedLinkCopied ? gt`Link copied` : gt`Copy link`}
                      </Button>
                    </div>
                  </>
                )}

                {driveError ? (
                  <p role="alert" className="text-2xs text-destructive">
                    {driveError}
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Collapsible secondary sharing/export tools (keeps the main Share dialog clean & focused) */}
            {hasDesktopDriveSharing ? (
              <button
                type="button"
                onClick={() => setShowMoreOptions((prev) => !prev)}
                className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
              >
                <span>{gt`More ways to share (Export, Handoff, Live browser link)`}</span>
                {showMoreOptions ? (
                  <ChevronDownIcon className="size-3.5" aria-hidden />
                ) : (
                  <ChevronRightIcon className="size-3.5" aria-hidden />
                )}
              </button>
            ) : null}

            {showMoreOptions ? (
              <>
                <fieldset
                  disabled={projectBusy || state.status === "creating"}
                  className="space-y-2"
                >
                  <div
                    role="tablist"
                    aria-label={gt`Share mode`}
                    className="flex gap-1 rounded-lg border bg-muted/40 p-1"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "live"}
                      className={tabButtonClass("live")}
                      data-testid="share-tab-live"
                      onClick={() => selectTab("live")}
                    >
                      <Link2Icon className="size-3.5" />
                      {gt`Live link`}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "machines"}
                      className={tabButtonClass("machines")}
                      data-testid="share-tab-machines"
                      onClick={() => selectTab("machines")}
                    >
                      <UsersIcon className="size-3.5" />
                      {gt`Link Macs`}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab !== "live" && activeTab !== "machines"}
                      className={tabButtonClass(
                        activeTab === "export" || activeTab === "import" ? activeTab : "handoff",
                      )}
                      data-testid="share-tab-handoff"
                      onClick={() => selectTab("handoff")}
                    >
                      <FileTextIcon className="size-3.5" />
                      {gt`Hand off`}
                    </button>
                  </div>
                  {activeTab === "machines" ? (
                    <div className="space-y-3 rounded-lg border bg-muted/20 p-4 text-xs leading-relaxed">
                      <p>{gt`Link machines only when someone needs to run work on another Mac. This can grant access beyond one chat or project. Live links never grant machine access.`}</p>
                      <p>{gt`On the Mac providing access, review permissions in Access. On the other Mac, open Connections to connect. Set up the reverse direction separately.`}</p>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={() => openSettings("/settings/access")}
                        >{gt`Manage access`}</Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openSettings("/settings/connections")}
                        >{gt`Connections`}</Button>
                      </div>
                    </div>
                  ) : null}
                  {activeTab !== "machines" && activeTab !== "live" ? (
                    <div role="tablist" aria-label={gt`Independent copy`} className="flex gap-2">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "handoff"}
                        className={tabButtonClass("handoff")}
                        onClick={() => selectTab("handoff")}
                      >{gt`Copy chat`}</button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "export"}
                        data-testid="share-tab-export"
                        className={tabButtonClass("export")}
                        onClick={() => selectTab("export")}
                      >
                        <FileTextIcon className="size-3.5 shrink-0" aria-hidden />
                        <span>{gt`Export`}</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === "import"}
                        data-testid="share-tab-import"
                        className={tabButtonClass("import")}
                        onClick={() => selectTab("import")}
                      >
                        <UploadIcon className="size-3.5 shrink-0" aria-hidden />
                        <span>{gt`Import`}</span>
                      </button>
                    </div>
                  ) : null}
                  {activeTab === "live" && threadProject && !threadProject.isScratch ? (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant={!projectMode ? "secondary" : "ghost"}
                        aria-pressed={!projectMode}
                        onClick={() => setProjectMode(false)}
                      >{gt`This chat`}</Button>
                      <Button
                        size="sm"
                        className="min-w-0"
                        variant={projectMode ? "secondary" : "ghost"}
                        aria-pressed={projectMode}
                        onClick={() => setProjectMode(true)}
                      >
                        <span className="truncate">{gt`Project · ${{ title: threadProject.title }}`}</span>
                      </Button>
                    </div>
                  ) : null}
                </fieldset>
                {activeTab === "live" &&
                projectMode &&
                threadProject &&
                !threadProject.isScratch &&
                canShareWithGuest ? (
                  <ProjectSharePanel
                    key={threadProject.id}
                    threadRef={threadRef}
                    projectId={threadProject.id}
                    busy={projectBusy}
                    setBusy={setProjectBusy}
                    copied={linkCopied}
                    copy={copyLink}
                    create={async (id) => {
                      const result = await createGuestShare({
                        environmentId: threadRef.environmentId,
                        input: { threadId: id, projectId: threadProject.id },
                      });
                      return result._tag === "Success" &&
                        result.value.share.projectId === threadProject.id
                        ? result.value.url
                        : null;
                    }}
                    stop={async (id) =>
                      (
                        await closeGuestShare({
                          environmentId: threadRef.environmentId,
                          input: { threadId: id },
                        })
                      )._tag === "Success"
                    }
                  />
                ) : activeTab === "live" ? (
                  <div className="space-y-3 rounded-lg border border-border/70 bg-muted/20 p-3.5 text-xs">
                    <div className="space-y-1">
                      <div className="font-medium text-foreground">
                        {gt`Live collaborative browser link`}
                      </div>
                      <p className="leading-relaxed text-muted-foreground">
                        {gt`Your collaborator watches this thread live in a browser and sends messages you approve. Uses your live M3 session via T3 Connect.`}
                      </p>
                    </div>

                    {activeShare !== null ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-success/30 bg-success/10 px-2.5 py-2">
                        <span className="inline-flex items-center gap-1.5 font-medium text-success">
                          <UserIcon className="size-3.5" aria-hidden />
                          <GuestShareStatus share={activeShare} />
                        </span>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={closingShare}
                          onClick={() => void stopLiveLink()}
                        >
                          {closingShare ? gt`Stopping…` : gt`Stop sharing`}
                        </Button>
                      </div>
                    ) : null}

                    {canShareWithGuest ? (
                      state.status === "created" ? (
                        <div className="flex items-center gap-2">
                          <Input
                            readOnly
                            aria-label={gt`Guest link`}
                            value={state.url}
                            onFocus={(event) => event.currentTarget.select()}
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={shareBlockedByPrivacy}
                            onClick={() => copyLink(state.url)}
                          >
                            {linkCopied ? (
                              <CheckIcon className="size-3.5" aria-hidden />
                            ) : (
                              <CopyIcon className="size-3.5" aria-hidden />
                            )}
                            {linkCopied ? gt`Copied` : gt({ context: "verb, copy the link" })`Copy`}
                          </Button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-muted-foreground">
                            {activeShare !== null
                              ? gt`Creating a new link ends the current one.`
                              : gt`Single-use invite link · expires in 24 hours.`}
                          </span>
                          <Button
                            size="sm"
                            data-testid="share-create-live-link-btn"
                            onClick={() => void createLiveLink()}
                            disabled={
                              shareBlockedByPrivacy || !canCreate || state.status === "creating"
                            }
                          >
                            <Link2Icon className="mr-1.5 size-3.5" aria-hidden />
                            {state.status === "creating" ? gt`Creating…` : gt`Create live link`}
                          </Button>
                        </div>
                      )
                    ) : (
                      <div className="space-y-2.5 rounded-md border border-border/60 bg-background/60 p-3">
                        <p className="leading-relaxed text-muted-foreground">
                          {gt`For a live chat or project, enable Guest links in Settings → Labs and connect through T3 Connect. To send an independent copy, choose Hand off.`}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => openSettings("/settings/labs")}
                          >
                            <SettingsIcon className="mr-1.5 size-3.5" aria-hidden />
                            {gt`Open Labs & Sharing Settings`}
                          </Button>
                          <Button size="xs" variant="default" onClick={() => selectTab("handoff")}>
                            <UsersIcon className="mr-1.5 size-3.5" aria-hidden />
                            {gt`Switch to Hand Off`}
                          </Button>
                        </div>
                      </div>
                    )}

                    {state.status === "failed" ? (
                      <p role="alert" className="text-destructive text-xs">
                        {state.message}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {/* Tab 2: Hand Off (collaborate on separate subscriptions) */}
                {activeTab === "handoff" ? (
                  <div className="space-y-3 rounded-lg border border-border/70 bg-muted/20 p-3.5 text-xs">
                    <div className="space-y-1">
                      <div className="font-medium text-foreground">
                        {gt`Co-work using separate AI subscriptions`}
                      </div>
                      <p className="leading-relaxed text-muted-foreground">
                        {gt`Send this thread's context so someone else can continue right where you left off on their own machine and their own subscription.`}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="default"
                        disabled={shareBlockedByPrivacy}
                        data-testid="share-copy-handoff-prompt-btn"
                        onClick={() => void copyPayload("prompt", handoffPrompt)}
                      >
                        {copiedAction === "prompt" ? (
                          <CheckIcon className="mr-1.5 size-3.5" aria-hidden />
                        ) : (
                          <CopyIcon className="mr-1.5 size-3.5" aria-hidden />
                        )}
                        {copiedAction === "prompt"
                          ? gt`Handoff Prompt Copied`
                          : gt`Copy AI Handoff Prompt`}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={shareBlockedByPrivacy}
                        data-testid="share-copy-handoff-code-btn"
                        onClick={() => void copyPayload("code", handoffCode)}
                      >
                        {copiedAction === "code" ? (
                          <CheckIcon className="mr-1.5 size-3.5" aria-hidden />
                        ) : (
                          <Code2Icon className="mr-1.5 size-3.5" aria-hidden />
                        )}
                        {copiedAction === "code"
                          ? gt`Handoff Code Copied`
                          : gt`Copy M3 Handoff Code`}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={shareBlockedByPrivacy}
                        data-testid="share-download-bundle-btn"
                        onClick={() =>
                          downloadTextFile(
                            safeShareFilename(bundle.title, "m3chat.json"),
                            jsonText,
                            "application/json",
                          )
                        }
                      >
                        <DownloadIcon className="mr-1.5 size-3.5" aria-hidden />
                        {gt`.m3chat.json`}
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground">
                      <span data-testid="share-summary-stats">
                        {gt`${bundle.messages.length} of ${bundle.totalMessageCount} messages · ${formatCharCount(handoffPrompt.length)}`}
                        {prefs.redactLocalPaths ? ` · ${gt`paths redacted`}` : ""}
                      </span>
                      <Button
                        size="xs"
                        variant="ghost"
                        data-testid="share-preview-toggle-btn"
                        onClick={() => setShowPreview((v) => !v)}
                      >
                        <EyeIcon className="mr-1 size-3.5" aria-hidden />
                        {showPreview ? gt`Hide preview` : gt`Preview`}
                      </Button>
                    </div>

                    {showPreview ? (
                      <pre
                        data-testid="share-preview-box"
                        className="max-h-44 overflow-auto whitespace-pre-wrap rounded-md border border-border/60 bg-background/80 p-2.5 font-mono text-2xs leading-relaxed text-foreground"
                      >
                        {handoffPrompt}
                      </pre>
                    ) : null}
                  </div>
                ) : null}

                {/* Tab 3: Export Markdown / File */}
                {activeTab === "export" ? (
                  <div className="space-y-3 rounded-lg border border-border/70 bg-muted/20 p-3.5 text-xs">
                    <div className="space-y-1">
                      <div className="font-medium text-foreground">
                        {gt`Formatted transcript & portable archive`}
                      </div>
                      <p className="leading-relaxed text-muted-foreground">
                        {gt`Copy clean Markdown for Slack, Docs, Notion, or GitHub, or download a portable snapshot file.`}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="default"
                        disabled={shareBlockedByPrivacy}
                        data-testid="share-copy-markdown-btn"
                        onClick={() => void copyPayload("markdown", markdownText)}
                      >
                        {copiedAction === "markdown" ? (
                          <CheckIcon className="mr-1.5 size-3.5" aria-hidden />
                        ) : (
                          <CopyIcon className="mr-1.5 size-3.5" aria-hidden />
                        )}
                        {copiedAction === "markdown" ? gt`Markdown Copied` : gt`Copy Markdown`}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={shareBlockedByPrivacy}
                        onClick={() =>
                          downloadTextFile(
                            safeShareFilename(bundle.title, "md"),
                            markdownText,
                            "text/markdown;charset=utf-8",
                          )
                        }
                      >
                        <DownloadIcon className="mr-1.5 size-3.5" aria-hidden />
                        {gt`Download .md`}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={shareBlockedByPrivacy}
                        onClick={() =>
                          downloadTextFile(
                            safeShareFilename(bundle.title, "m3chat.json"),
                            jsonText,
                            "application/json",
                          )
                        }
                      >
                        <DownloadIcon className="mr-1.5 size-3.5" aria-hidden />
                        {gt`Download .m3chat.json`}
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground">
                      <span>
                        {gt`${bundle.messages.length} messages · ${formatCharCount(markdownText.length)}`}
                      </span>
                      <Button size="xs" variant="ghost" onClick={() => setShowPreview((v) => !v)}>
                        <EyeIcon className="mr-1 size-3.5" aria-hidden />
                        {showPreview ? gt`Hide preview` : gt`Preview`}
                      </Button>
                    </div>

                    {showPreview ? (
                      <pre
                        data-testid="share-preview-box"
                        className="max-h-44 overflow-auto whitespace-pre-wrap rounded-md border border-border/60 bg-background/80 p-2.5 font-mono text-2xs leading-relaxed text-foreground"
                      >
                        {markdownText}
                      </pre>
                    ) : null}
                  </div>
                ) : null}

                {/* Tab 4: Import a Shared Chat Handoff */}
                {activeTab === "import" ? (
                  <div className="space-y-3 rounded-lg border border-border/70 bg-muted/20 p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="font-medium text-foreground">
                          {gt`Continue someone else's shared chat`}
                        </div>
                        <p className="text-muted-foreground">
                          {gt`Paste an M3 Handoff Code (m3chat:v1:…) or open a .m3chat.json file to continue on your own subscription.`}
                        </p>
                      </div>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".json,.m3chat.json,application/json"
                        className="hidden"
                        onChange={handleImportFileChange}
                      />
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <UploadIcon className="mr-1.5 size-3.5" aria-hidden />
                        {gt`Choose .m3chat.json`}
                      </Button>
                    </div>

                    <textarea
                      rows={3}
                      value={importInput}
                      onChange={(event) => setImportInput(event.target.value)}
                      data-testid="share-import-textarea"
                      placeholder={gt`Paste m3chat:v1:… handoff code or JSON bundle here`}
                      className="w-full rounded-md border border-input bg-background px-2.5 py-2 font-mono text-2xs text-foreground outline-none focus:ring-2 focus:ring-inset focus:ring-ring"
                    />

                    {importInput.trim().length > 0 && parsedImport === null ? (
                      <p role="alert" className="text-destructive text-2xs">
                        {gt`That doesn't look like a valid M3 Handoff Code or .m3chat.json bundle.`}
                      </p>
                    ) : null}

                    {parsedImport !== null ? (
                      <div
                        data-testid="share-import-preview"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/8 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">
                            {parsedImport.title}
                          </div>
                          <div className="text-2xs text-muted-foreground">
                            {gt`${parsedImport.messages.length} messages ready`}
                            {parsedImport.branch ? ` · ${parsedImport.branch}` : ""}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="default"
                          disabled={importing}
                          data-testid="share-import-continue-btn"
                          onClick={() => void handleContinueImported()}
                        >
                          <CopyIcon className="mr-1.5 size-3.5" aria-hidden />
                          {importing ? gt`Opening…` : gt`Continue in New Chat`}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Persistent Share Preferences */}
                {activeTab === "handoff" || activeTab === "export" ? (
                  <div className="rounded-lg border border-border/60 bg-background/50 text-xs">
                    <button
                      type="button"
                      data-testid="share-preferences-toggle"
                      onClick={() => setShowPrefs((v) => !v)}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left font-medium text-foreground hover:bg-muted/30"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <SlidersHorizontalIcon
                          className="size-3.5 text-muted-foreground"
                          aria-hidden
                        />
                        <span>{gt`Share preferences`}</span>
                      </span>
                      {showPrefs ? (
                        <ChevronDownIcon className="size-3.5 text-muted-foreground" aria-hidden />
                      ) : (
                        <ChevronRightIcon className="size-3.5 text-muted-foreground" aria-hidden />
                      )}
                    </button>
                    {showPrefs ? (
                      <div
                        data-testid="share-preferences-panel"
                        className="space-y-2.5 border-t border-border/50 px-3 py-2.5"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <div className="font-medium text-foreground">
                              {gt`Redact local paths & usernames`}
                            </div>
                            <div className="text-2xs text-muted-foreground">
                              {gt`Replaces /Users/<name>/ with ~/ automatically.`}
                            </div>
                          </div>
                          <Switch
                            checked={prefs.redactLocalPaths}
                            aria-label={gt`Redact local paths & usernames`}
                            onCheckedChange={(checked) =>
                              updateSharePreferences({ redactLocalPaths: Boolean(checked) })
                            }
                          />
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <div className="font-medium text-foreground">
                              {gt`Include project & branch info`}
                            </div>
                            <div className="text-2xs text-muted-foreground">
                              {gt`Adds workspace title and git branch at the top.`}
                            </div>
                          </div>
                          <Switch
                            checked={prefs.includeMetadata}
                            aria-label={gt`Include project & branch info`}
                            onCheckedChange={(checked) =>
                              updateSharePreferences({ includeMetadata: Boolean(checked) })
                            }
                          />
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <div className="font-medium text-foreground">{gt`Include timestamps`}</div>
                            <div className="text-2xs text-muted-foreground">
                              {gt`Shows UTC time next to each message.`}
                            </div>
                          </div>
                          <Switch
                            checked={prefs.includeTimestamps}
                            aria-label={gt`Include timestamps`}
                            onCheckedChange={(checked) =>
                              updateSharePreferences({ includeTimestamps: Boolean(checked) })
                            }
                          />
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <div className="font-medium text-foreground">{gt`Messages to include`}</div>
                          <div className="inline-flex items-center gap-1">
                            {(
                              [
                                ["all", gt`All`],
                                ["20", gt`Last 20`],
                                ["10", gt`Last 10`],
                              ] as readonly [ShareMessageLimit, string][]
                            ).map(([limit, label]) => (
                              <Button
                                key={limit}
                                size="xs"
                                variant={prefs.messageLimit === limit ? "secondary" : "ghost"}
                                onClick={() => updateSharePreferences({ messageLimit: limit })}
                              >
                                {label}
                              </Button>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </DialogPanel>

        <DialogFooter>
          <Button
            size="sm"
            variant="outline"
            disabled={projectBusy || state.status === "creating"}
            onClick={onClose}
          >
            <T context="button that closes the dialog">Done</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Header status for a shared thread, with the way to end the share. */
export function GuestShareIndicator({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const share = useThreadGuestShare(threadRef);
  const closeGuestShare = useOrchestrationCommand(threadEnvironment.closeGuestShare, {
    label: "stop guest share",
  });
  const [closing, setClosing] = useState(false);
  if (share === null) return null;
  return (
    <div className="flex shrink-0 items-center gap-1 text-muted-foreground text-xs">
      <UserIcon aria-hidden className="size-3.5" />
      <GuestShareStatus share={share} />
      <Button
        size="xs"
        variant="ghost-muted"
        disabled={closing}
        onClick={async () => {
          setClosing(true);
          await closeGuestShare({
            environmentId: threadRef.environmentId,
            input: { threadId: threadRef.threadId },
          });
          setClosing(false);
        }}
      >
        <T>Stop sharing</T>
      </Button>
    </div>
  );
}

function GuestShareStatus({ share }: { readonly share: ThreadGuestShare }) {
  const gt = useGT();
  const expired = useDeadlinePassed(Date.parse(share.expiresAt));
  // The share stays on the thread after it expires, until the owner clears it.
  if (expired) {
    return (
      <span>
        <T>Guest link expired</T>
      </span>
    );
  }
  return (
    <span>
      {share.guestName !== null
        ? gt`${{ guestName: share.guestName }} is a guest`
        : gt`Guest link active`}
    </span>
  );
}

/**
 * A guest's messages wait at the end of the timeline until the owner sends or dismisses each one.
 * Sent ones then show in the timeline as normal user messages with the guest's name.
 */
export function GuestPendingMessages({
  threadRef,
  onImageExpand,
  onFileOpen,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
  readonly onFileOpen: (attachment: ChatFileAttachment) => void;
}) {
  const gt = useGT();
  const share = useThreadGuestShare(threadRef);
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const resolveGuestMessage = useOrchestrationCommand(threadEnvironment.resolveGuestMessage, {
    label: "resolve guest message",
  });
  const [busyIds, setBusyIds] = useState<ReadonlySet<GuestMessageId>>(new Set());
  const pending = share?.messages.filter((message) => message.status === "pending") ?? [];
  // The files are the thread's attachments, which the owner's environment serves like any other.
  const images = pending.flatMap((message) => message.attachments ?? []).filter(isImageAttachment);
  const imageUrls = useAssetUrls(
    threadRef.environmentId,
    images.map((image) => ({ _tag: "attachment" as const, attachmentId: image.id })),
  );
  const imageUrlById = new Map(
    images.flatMap((image, index) => {
      const url = imageUrls[index];
      return url ? [[image.id, url] as const] : [];
    }),
  );
  if (share === null || pending.length === 0) return null;
  const guestName = share.guestName ?? gt`Guest`;
  const openImage = (attachment: ChatAttachment) => {
    const preview = buildExpandedImagePreview(
      images.map((image) => ({ ...image, previewUrl: imageUrlById.get(image.id) ?? "" })),
      attachment.id,
    );
    if (preview) onImageExpand(preview);
  };

  const resolve = async (guestMessageId: GuestMessageId, decision: "send" | "dismiss") => {
    setBusyIds((ids) => new Set(ids).add(guestMessageId));
    await resolveGuestMessage({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, guestMessageId, decision },
    });
    setBusyIds((ids) => {
      const next = new Set(ids);
      next.delete(guestMessageId);
      return next;
    });
  };

  return (
    <ol
      className="chat-content-lane flex flex-col gap-4 pb-4"
      aria-label={gt`${plural(
        { count: pending.length },
        {
          one: part`${{ count: pending.length }} guest message waiting`,
          other: part`${{ count: pending.length }} guest messages waiting`,
        },
      )}`}
      aria-live="polite"
    >
      {pending.map((message) => {
        const busy = busyIds.has(message.id);
        return (
          <li key={message.id} className="flex flex-col items-end gap-1">
            <GuestMessageName name={guestName} />
            <div
              className={cn(
                "flex min-w-0 max-w-[80%] flex-col gap-2 rounded-2xl p-3 text-foreground",
                guestBubbleClassName(true),
              )}
            >
              <GuestMessageAttachments
                attachments={message.attachments ?? []}
                imageUrl={(attachment) => imageUrlById.get(attachment.id)}
                onOpenImage={openImage}
                onOpenFile={onFileOpen}
              />
              {message.text ? (
                <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {message.text}
                </p>
              ) : null}
            </div>
            {canOperate ? (
              <div className="flex items-center gap-1 pe-1">
                <Button
                  size="xs"
                  variant="ghost-muted"
                  disabled={busy}
                  aria-label={gt`Dismiss message from ${{ guestName }}`}
                  onClick={() => void resolve(message.id, "dismiss")}
                >
                  <T>Dismiss</T>
                </Button>
                <Button
                  size="xs"
                  disabled={busy}
                  aria-label={gt`Send message from ${{ guestName }}`}
                  onClick={() => void resolve(message.id, "send")}
                >
                  <T>Send</T>
                </Button>
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
