import { useState, useEffect } from "react";
import { useGT, msg } from "gt-react";
import {
  GlobeIcon,
  LockIcon,
  Link2Icon,
  CheckIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
} from "lucide-react";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { readLocalApi } from "~/localApi";
import { PRIVACY_POLICY_URL } from "~/legalLinks";
import { GROUP_COLORS, leaveRoom, roomRequest, setParticipantColor, useRooms } from "./rooms";

type LinkAccessMode = "restricted" | "reader" | "writer";

type KnownCollaborator = {
  readonly email: string;
  readonly name: string;
  readonly photoLink?: string | undefined;
  readonly lastUsed: number;
};

const KNOWN_COLLABORATORS_KEY = "m3:known-collaborators:v1";

function readKnownCollaborators(): KnownCollaborator[] {
  try {
    const raw = window.localStorage.getItem(KNOWN_COLLABORATORS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is KnownCollaborator =>
          Boolean(item) &&
          typeof item.email === "string" &&
          item.email.includes("@") &&
          typeof item.name === "string",
      )
      .sort((a, b) => (b.lastUsed ?? 0) - (a.lastUsed ?? 0));
  } catch {
    return [];
  }
}

function rememberCollaborators(
  incoming: ReadonlyArray<{
    readonly email?: string | undefined;
    readonly label?: string | undefined;
    readonly photoLink?: string | undefined;
  }>,
  selfEmail?: string,
): KnownCollaborator[] {
  const selfLower = (selfEmail ?? "").trim().toLowerCase();
  const map = new Map<string, KnownCollaborator>();
  for (const existing of readKnownCollaborators()) {
    map.set(existing.email.toLowerCase(), existing);
  }
  const now = Date.now();
  for (const item of incoming) {
    const email = (item.email ?? "").trim();
    const key = email.toLowerCase();
    if (!key || !key.includes("@") || key === selfLower) continue;
    const prev = map.get(key);
    const label = (item.label ?? "").trim();
    map.set(key, {
      email,
      name: label && label.toLowerCase() !== key ? label : (prev?.name ?? email.split("@")[0]!),
      photoLink: item.photoLink ?? prev?.photoLink,
      lastUsed: now,
    });
  }
  const next = [...map.values()].sort((a, b) => b.lastUsed - a.lastUsed).slice(0, 40);
  try {
    window.localStorage.setItem(KNOWN_COLLABORATORS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors.
  }
  return next;
}

export function DriveAccess({
  sharedRoomId,
  ensureDriveSharedRoom,
  shareBlockedByPrivacy = false,
}: {
  sharedRoomId: string | null;
  ensureDriveSharedRoom: () => Promise<{ room: string; chat: string }>;
  shareBlockedByPrivacy?: boolean;
}) {
  const gt = useGT();
  const roomsState = useRooms();
  const { copyToClipboard: copyLink, isCopied: sharedLinkCopied } = useCopyToClipboard({
    target: {
      target: "share link",
      unavailableMessage: msg("Clipboard API is unavailable while copying guest link."),
      failureMessage: msg("Failed to copy guest link to the clipboard."),
    },
  });
  const [shareEmailInput, setShareEmailInput] = useState("");
  const [emailInputFocused, setEmailInputFocused] = useState(false);
  const [knownCollaborators, setKnownCollaborators] = useState<readonly KnownCollaborator[]>(() =>
    readKnownCollaborators(),
  );
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [drivePermissions, setDrivePermissions] = useState<
    ReadonlyArray<{
      readonly id?: string | undefined;
      readonly label: string;
      readonly email?: string | undefined;
      readonly role: string;
      readonly pendingOwner?: boolean | undefined;
      readonly photoLink?: string | undefined;
    }>
  >([]);
  const [anyoneWithLink, setAnyoneWithLink] = useState(false);
  const [linkRole, setLinkRole] = useState<"writer" | "reader">("writer");

  const applyAccessResponse = (res: {
    readonly permissions?: typeof drivePermissions | undefined;
    readonly anyoneWithLink?: boolean | undefined;
    readonly linkRole?: "writer" | "reader" | undefined;
  }) => {
    if (res.permissions) {
      setDrivePermissions(res.permissions);
      setKnownCollaborators(rememberCollaborators(res.permissions, roomsState.driveEmail));
    }
    if (typeof res.anyoneWithLink === "boolean") setAnyoneWithLink(res.anyoneWithLink);
    if (res.linkRole) setLinkRole(res.linkRole);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch live Drive collaborator list when Share dialog opens for an already-shared chat
  useEffect(() => {
    if (!roomsState.driveEmail || !sharedRoomId) return;
    let cancelled = false;
    void roomRequest({ action: "access", room: sharedRoomId })
      .then((res) => {
        if (cancelled) return;
        applyAccessResponse(res);
      })
      .catch((error: Error) => {
        if (!cancelled) setDriveError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [roomsState.driveEmail, sharedRoomId]);

  const handleConnectDrive = async () => {
    if (driveBusy) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      await roomRequest({ action: "drive" });
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not connect Google Drive.`);
    }
    setDriveBusy(false);
  };

  const handleShareByEmail = async () => {
    const email = shareEmailInput.trim();
    if (!email || driveBusy || shareBlockedByPrivacy) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setDriveError(gt`Could not share with that email.`);
      return;
    }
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
      applyAccessResponse(res);
      setKnownCollaborators(rememberCollaborators([{ email }], roomsState.driveEmail));
      setShareEmailInput("");
      toastManager.add({
        type: "success",
        title: gt`Shared with ${email}`,
      });
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not share with that email.`);
    }
    setDriveBusy(false);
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
      applyAccessResponse(res);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not update access.`);
    }
    setDriveBusy(false);
  };

  const handleUpdateRole = async (permissionId: string, role: "writer" | "reader") => {
    if (!sharedRoomId || driveBusy) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const res = await roomRequest({
        action: "updateRole",
        room: sharedRoomId,
        permissionId,
        role,
      });
      applyAccessResponse(res);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not update access.`);
    }
    setDriveBusy(false);
  };

  const handleSetLinkAccess = async (mode: LinkAccessMode) => {
    if (driveBusy || shareBlockedByPrivacy) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const target = await ensureDriveSharedRoom();
      const res = await roomRequest({
        action: "setLinkAccess",
        room: target.room,
        anyone: mode !== "restricted",
        ...(mode !== "restricted" ? { role: mode } : {}),
      });
      applyAccessResponse(res);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not update link access.`);
    }
    setDriveBusy(false);
  };

  const handleCopySharedChatLink = async () => {
    if (driveBusy || shareBlockedByPrivacy) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const target = await ensureDriveSharedRoom();
      const { driveFolderId } = await roomRequest({ action: "access", room: target.room });
      if (!driveFolderId) {
        setDriveError(gt`Could not create share link.`);
      } else {
        const deepLink = `t3code://app/#/shared/${target.room}/${target.chat}?folder=${driveFolderId}`;
        await copyLink(deepLink);
      }
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not create share link.`);
    }
    setDriveBusy(false);
  };

  const self = drivePermissions.find(
    (p) => p.email?.toLowerCase() === roomsState.driveEmail.toLowerCase(),
  );
  const owner = self?.role === "owner";
  const otherCollaborators = drivePermissions.filter(
    (p) => p.role !== "owner" && Boolean(p.id) && p !== self,
  );
  const selfColorOverride = sharedRoomId
    ? roomsState.colors[sharedRoomId]?.[roomsState.participantId]
    : undefined;

  const handleLeaveAndTransfer = async (target: (typeof otherCollaborators)[number]) => {
    if (!sharedRoomId || !target.id || driveBusy) return;
    const confirmed = await readLocalApi()?.dialogs.confirm(
      gt`Offer ownership to ${target.label} and remove this shared folder from your app?`,
    );
    if (!confirmed) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      await roomRequest({
        action: "transferOwnership",
        room: sharedRoomId,
        permissionId: target.id,
      });
      leaveRoom(sharedRoomId);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not transfer ownership.`);
    }
    setDriveBusy(false);
  };

  const remove = async () => {
    if (!sharedRoomId || !self?.id || driveBusy) return;
    const confirmed = await readLocalApi()?.dialogs.confirm(
      owner
        ? gt`Move the shared folder to Drive trash for everyone? Local originals will remain.`
        : gt`Leave this share and remove your access?`,
      { variant: "destructive" },
    );
    if (!confirmed) return;
    setDriveBusy(true);
    try {
      if (owner) await roomRequest({ action: "deleteRoom", room: sharedRoomId });
      else await roomRequest({ action: "removeAccess", room: sharedRoomId, permissionId: self.id });
      leaveRoom(sharedRoomId);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not update access.`);
    }
    setDriveBusy(false);
  };

  const handleTransferOwnership = async (permissionId: string, label: string) => {
    if (!sharedRoomId || driveBusy) return;
    const confirmed = await readLocalApi()?.dialogs.confirm(
      gt`Offer ownership of this shared folder to ${label}? Once they accept, they will become the owner and you will become an editor.`,
    );
    if (!confirmed) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const res = await roomRequest({
        action: "transferOwnership",
        room: sharedRoomId,
        permissionId,
      });
      applyAccessResponse(res);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not transfer ownership.`);
    }
    setDriveBusy(false);
  };

  const handleCancelTransfer = async (permissionId: string) => {
    if (!sharedRoomId || driveBusy) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const res = await roomRequest({
        action: "cancelOwnershipTransfer",
        room: sharedRoomId,
        permissionId,
      });
      applyAccessResponse(res);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not cancel transfer.`);
    }
    setDriveBusy(false);
  };

  const handleAcceptOwnership = async (permissionId: string) => {
    if (!sharedRoomId || driveBusy) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const res = await roomRequest({
        action: "acceptOwnership",
        room: sharedRoomId,
        permissionId,
      });
      applyAccessResponse(res);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not accept ownership.`);
    }
    setDriveBusy(false);
  };

  const currentLinkMode: LinkAccessMode = !anyoneWithLink
    ? "restricted"
    : linkRole === "reader"
      ? "reader"
      : "writer";

  const linkModeLabel =
    currentLinkMode === "restricted"
      ? gt`Restricted`
      : currentLinkMode === "reader"
        ? gt`Anyone with the link can view`
        : gt`Anyone with the link can edit`;

  const handleSwitchDriveAccount = async (accountId: string) => {
    if (driveBusy) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      await roomRequest({ action: "switchDriveAccount", account: accountId });
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not switch account.`);
    }
    setDriveBusy(false);
  };

  return (
    <div className="space-y-3 rounded-xl border border-border/80 bg-muted/15 p-3.5 text-xs">
      {!roomsState.driveEmail ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-1">
            <div className="font-medium text-foreground">{gt`Share directly by email or link`}</div>
            <a
              className="text-muted-foreground underline underline-offset-2 hover:text-foreground"
              href={PRIVACY_POLICY_URL}
              target="_blank"
              rel="noreferrer noopener"
            >{gt`Privacy policy`}</a>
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
          {roomsState.driveAccounts.length > 1 ? (
            <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
              <span>{gt`Sharing from`}</span>
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={driveBusy}
                      className="h-6 max-w-56 gap-1 px-2 text-2xs font-medium text-foreground"
                    />
                  }
                >
                  <span className="truncate">{roomsState.driveEmail}</span>
                  <ChevronDownIcon className="size-3 shrink-0 opacity-70" aria-hidden />
                </MenuTrigger>
                <MenuPopup align="end" sideOffset={6} width="content">
                  {roomsState.driveAccounts.map((acct) => (
                    <MenuItem
                      key={acct.account}
                      onClick={() => void handleSwitchDriveAccount(acct.account)}
                    >
                      <span className="flex-1 truncate">{acct.email}</span>
                      {acct.active ? (
                        <CheckIcon className="ms-2 size-3.5 text-primary" aria-hidden />
                      ) : null}
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            </div>
          ) : null}
          {(() => {
            const existingEmails = new Set(
              drivePermissions
                .map((p) => p.email?.trim().toLowerCase())
                .filter((e): e is string => Boolean(e)),
            );
            const selfLower = (roomsState.driveEmail ?? "").trim().toLowerCase();
            if (selfLower) existingEmails.add(selfLower);
            const query = shareEmailInput.trim().toLowerCase();
            const availablePeople = knownCollaborators.filter(
              (c) => !existingEmails.has(c.email.toLowerCase()),
            );
            const suggestions = query
              ? availablePeople
                  .filter(
                    (c) =>
                      c.email.toLowerCase().includes(query) || c.name.toLowerCase().includes(query),
                  )
                  .slice(0, 5)
              : availablePeople.slice(0, 5);
            const showDropdown = emailInputFocused && suggestions.length > 0;
            return (
              <div className="space-y-2">
                <div className="relative flex items-center gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Input
                      type="email"
                      aria-label={gt`Add people by email`}
                      placeholder={gt`Add people by name or email`}
                      value={shareEmailInput}
                      disabled={driveBusy || shareBlockedByPrivacy}
                      data-testid="share-email-input"
                      onFocus={() => setEmailInputFocused(true)}
                      onBlur={() => window.setTimeout(() => setEmailInputFocused(false), 120)}
                      onChange={(event) => setShareEmailInput(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && shareEmailInput.trim()) {
                          event.preventDefault();
                          void handleShareByEmail();
                        } else if (event.key === "Escape") {
                          setEmailInputFocused(false);
                        }
                      }}
                    />
                    {showDropdown ? (
                      <div
                        role="listbox"
                        aria-label={gt`Suggested people`}
                        data-testid="share-collaborator-suggestions"
                        className="absolute inset-x-0 top-full z-40 mt-1 overflow-hidden rounded-lg border border-border bg-popover p-1 shadow-lg"
                      >
                        {suggestions.map((person) => (
                          <button
                            key={person.email}
                            type="button"
                            role="option"
                            aria-selected={false}
                            onMouseDown={(event) => {
                              event.preventDefault();
                              setShareEmailInput(person.email);
                              setEmailInputFocused(false);
                            }}
                            className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent"
                          >
                            {person.photoLink ? (
                              <img
                                src={person.photoLink}
                                alt=""
                                referrerPolicy="no-referrer"
                                className="size-6 shrink-0 rounded-full object-cover"
                              />
                            ) : (
                              <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-2xs font-semibold text-primary">
                                {(person.name.charAt(0) || person.email.charAt(0)).toUpperCase()}
                              </span>
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium text-popover-foreground">
                                {person.name}
                              </span>
                              <span className="block truncate text-2xs text-muted-foreground">
                                {person.email}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <Button
                    size="sm"
                    disabled={driveBusy || shareBlockedByPrivacy || !shareEmailInput.trim()}
                    data-testid="share-email-submit-btn"
                    onClick={() => void handleShareByEmail()}
                  >
                    {driveBusy ? gt`Sharing…` : gt`Share`}
                  </Button>
                </div>
                {!emailInputFocused && !query && availablePeople.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {availablePeople.slice(0, 4).map((person) => (
                      <button
                        key={person.email}
                        type="button"
                        disabled={driveBusy || shareBlockedByPrivacy}
                        onClick={() => setShareEmailInput(person.email)}
                        className="inline-flex max-w-44 cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-background/60 py-0.5 ps-0.5 pe-2 text-2xs text-foreground transition-colors hover:border-primary/40 hover:bg-accent"
                      >
                        {person.photoLink ? (
                          <img
                            src={person.photoLink}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="size-4 shrink-0 rounded-full object-cover"
                          />
                        ) : (
                          <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-3xs font-semibold text-primary">
                            {(person.name.charAt(0) || person.email.charAt(0)).toUpperCase()}
                          </span>
                        )}
                        <span className="truncate">{person.name}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })()}

          {/* Authors in chat history may have left or changed names. Only Drive grants identify direct access. */}
          {drivePermissions.length > 0 ? (
            <div className="space-y-1.5">
              <div className="text-2xs font-medium text-muted-foreground">
                {gt`People with access`}
              </div>
              <ul className="divide-y rounded-lg border bg-background/60">
                {drivePermissions.map((person) => {
                  const isOwner = person.role === "owner";
                  const initial = (person.label.trim().charAt(0) || "?").toUpperCase();
                  const roleLabel =
                    person.role === "writer"
                      ? gt`Editor`
                      : person.role === "reader"
                        ? gt`Viewer`
                        : person.role;
                  const canManagePerson = !isOwner && Boolean(person.id) && person !== self;
                  return (
                    <li
                      key={person.id ?? `${person.label}:${person.role}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {person.photoLink ? (
                          <img
                            src={person.photoLink}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="size-6 shrink-0 rounded-full object-cover"
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-2xs font-semibold text-primary"
                          >
                            {initial}
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">{person.label}</div>
                          {person.email && person.email !== person.label ? (
                            <div className="truncate text-2xs text-muted-foreground">
                              {person.email}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {person.pendingOwner ? (
                          person === self && person.id ? (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={driveBusy}
                              onClick={() => void handleAcceptOwnership(person.id!)}
                            >
                              {gt`Accept ownership`}
                            </Button>
                          ) : (
                            <>
                              <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-2xs text-primary">
                                {gt`Pending owner`}
                              </span>
                              {owner && person.id ? (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  disabled={driveBusy}
                                  onClick={() => void handleCancelTransfer(person.id!)}
                                >
                                  {gt`Cancel`}
                                </Button>
                              ) : null}
                            </>
                          )
                        ) : canManagePerson ? (
                          <Menu>
                            <MenuTrigger
                              render={
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  disabled={driveBusy}
                                  aria-label={gt`Change role for ${person.label}`}
                                  className="h-6 gap-1 px-2 text-2xs capitalize text-muted-foreground hover:text-foreground"
                                />
                              }
                            >
                              {roleLabel}
                              <ChevronDownIcon className="size-3 opacity-70" aria-hidden />
                            </MenuTrigger>
                            <MenuPopup align="end" sideOffset={6} width="content">
                              <MenuItem onClick={() => void handleUpdateRole(person.id!, "writer")}>
                                <span className="flex-1">{gt`Editor`}</span>
                                {person.role === "writer" ? (
                                  <CheckIcon className="ms-2 size-3.5 text-primary" aria-hidden />
                                ) : null}
                              </MenuItem>
                              <MenuItem onClick={() => void handleUpdateRole(person.id!, "reader")}>
                                <span className="flex-1">{gt`Viewer`}</span>
                                {person.role === "reader" ? (
                                  <CheckIcon className="ms-2 size-3.5 text-primary" aria-hidden />
                                ) : null}
                              </MenuItem>
                              {owner ? (
                                <>
                                  <MenuSeparator />
                                  <MenuItem
                                    onClick={() =>
                                      void handleTransferOwnership(person.id!, person.label)
                                    }
                                  >
                                    {gt`Transfer ownership`}
                                  </MenuItem>
                                </>
                              ) : null}
                              <MenuSeparator />
                              <MenuItem
                                variant="destructive"
                                onClick={() => void handleRemoveCollaborator(person.id!)}
                              >
                                {gt`Remove access`}
                              </MenuItem>
                            </MenuPopup>
                          </Menu>
                        ) : (
                          <span
                            title={
                              isOwner
                                ? gt`Owner can delete the shared folder for everyone or transfer ownership.`
                                : undefined
                            }
                            className="rounded-full border bg-muted/40 px-2 py-0.5 text-2xs capitalize text-muted-foreground"
                          >
                            {roleLabel}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={driveBusy || shareBlockedByPrivacy}
                    data-testid="share-link-access-trigger"
                    aria-label={gt`General access`}
                    className="h-8 gap-1.5 px-2 text-xs font-medium text-foreground"
                  />
                }
              >
                {anyoneWithLink ? (
                  <GlobeIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                ) : (
                  <LockIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <span className="truncate">{linkModeLabel}</span>
                <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" aria-hidden />
              </MenuTrigger>
              <MenuPopup align="start" sideOffset={6} className="min-w-60">
                <MenuItem
                  data-testid="share-link-access-restricted"
                  onClick={() => void handleSetLinkAccess("restricted")}
                >
                  <LockIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium">{gt`Restricted`}</div>
                    <div className="text-2xs text-muted-foreground">
                      {gt`Only people added above can open`}
                    </div>
                  </div>
                  {currentLinkMode === "restricted" ? (
                    <CheckIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                  ) : null}
                </MenuItem>
                <MenuItem
                  data-testid="share-link-access-reader"
                  onClick={() => void handleSetLinkAccess("reader")}
                >
                  <GlobeIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium">{gt`Anyone with the link can view`}</div>
                    <div className="text-2xs text-muted-foreground">
                      {gt`Read-only access via link`}
                    </div>
                  </div>
                  {currentLinkMode === "reader" ? (
                    <CheckIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                  ) : null}
                </MenuItem>
                <MenuItem
                  data-testid="share-link-access-writer"
                  onClick={() => void handleSetLinkAccess("writer")}
                >
                  <GlobeIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium">{gt`Anyone with the link can edit`}</div>
                    <div className="text-2xs text-muted-foreground">
                      {gt`Can send messages and edit via link`}
                    </div>
                  </div>
                  {currentLinkMode === "writer" ? (
                    <CheckIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                  ) : null}
                </MenuItem>
              </MenuPopup>
            </Menu>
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

      {sharedRoomId ? (
        <div className="space-y-2 border-t border-border/60 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-2xs font-medium text-muted-foreground">{gt`Your color`}</span>
            <button
              type="button"
              aria-pressed={selfColorOverride === undefined}
              onClick={() => setParticipantColor(sharedRoomId, roomsState.participantId, null)}
              className={`m3-color-theme-pill inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-2xs font-medium transition-colors ${
                selfColorOverride === undefined
                  ? "border-primary/55 bg-primary/14 text-foreground"
                  : "border-border/70 bg-muted/30 text-muted-foreground hover:border-border hover:text-foreground"
              }`}
            >
              <span
                className="m3-color-orb size-2.5 shrink-0 rounded-full"
                style={{ ["--m3-orb-color" as string]: "var(--primary)" }}
              />
              <span>{gt`Match theme`}</span>
            </button>
          </div>
          <div
            className="grid grid-cols-6 justify-items-center gap-1.5 sm:grid-cols-12"
            role="radiogroup"
            aria-label={gt`Your color`}
          >
            {GROUP_COLORS.map((swatch) => {
              const selected = selfColorOverride === swatch.id;
              return (
                <button
                  key={swatch.id}
                  type="button"
                  title={swatch.label}
                  aria-label={swatch.label}
                  aria-checked={selected}
                  role="radio"
                  onClick={() =>
                    setParticipantColor(sharedRoomId, roomsState.participantId, swatch.id)
                  }
                  className={`flex size-6 cursor-pointer items-center justify-center rounded-full border transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                    selected
                      ? "border-foreground/70 bg-foreground/8"
                      : "border-transparent hover:border-border/70"
                  }`}
                >
                  <span
                    className="m3-color-orb size-4 rounded-full"
                    style={{ ["--m3-orb-color" as string]: swatch.hex }}
                  />
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {sharedRoomId ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {self?.id ? (
              <Button
                variant="ghost-destructive"
                size="xs"
                disabled={driveBusy}
                onClick={() => void remove()}
              >
                {owner ? gt`Delete shared folder` : gt`Remove for me`}
              </Button>
            ) : null}
            {owner && otherCollaborators.length === 1 ? (
              <Button
                variant="ghost"
                size="xs"
                disabled={driveBusy}
                onClick={() => void handleLeaveAndTransfer(otherCollaborators[0]!)}
              >
                {gt`Remove for me`}
              </Button>
            ) : owner && otherCollaborators.length > 1 ? (
              <Menu>
                <MenuTrigger
                  render={
                    <Button variant="ghost" size="xs" disabled={driveBusy}>
                      {gt`Remove for me`}
                      <ChevronDownIcon className="ms-1 size-3 opacity-70" aria-hidden />
                    </Button>
                  }
                />
                <MenuPopup align="start" sideOffset={6} width="content">
                  {otherCollaborators.map((person) => (
                    <MenuItem key={person.id} onClick={() => void handleLeaveAndTransfer(person)}>
                      {gt`Transfer to ${person.label}`}
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            ) : null}
          </div>
          <Button
            variant="ghost"
            size="xs"
            disabled={driveBusy}
            data-testid="share-open-in-drive-btn"
            onClick={() => void roomRequest({ action: "files", room: sharedRoomId })}
          >
            <ExternalLinkIcon className="mr-1 size-3" aria-hidden />
            {gt`Open in Drive`}
          </Button>
        </div>
      ) : null}
      {driveError ? (
        <p role="alert" className="text-2xs text-destructive">
          {driveError}
        </p>
      ) : null}
    </div>
  );
}
