import { useState, useEffect } from "react";
import { useGT, msg } from "gt-react";
import { GlobeIcon, LockIcon, Link2Icon, XIcon, CheckIcon } from "lucide-react";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { readLocalApi } from "~/localApi";
import { PRIVACY_POLICY_URL } from "~/legalLinks";
import { leaveRoom, roomRequest, useRooms } from "./rooms";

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
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [drivePermissions, setDrivePermissions] = useState<
    ReadonlyArray<{
      readonly id?: string | undefined;
      readonly label: string;
      readonly email?: string | undefined;
      readonly role: string;
      readonly pendingOwner?: boolean | undefined;
    }>
  >([]);
  const [anyoneWithLink, setAnyoneWithLink] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch live Drive collaborator list when Share dialog opens for an already-shared chat
  useEffect(() => {
    if (!roomsState.driveEmail || !sharedRoomId) return;
    let cancelled = false;
    void roomRequest({ action: "access", room: sharedRoomId })
      .then((res) => {
        if (cancelled) return;
        if (res.permissions) setDrivePermissions(res.permissions);
        if (typeof res.anyoneWithLink === "boolean") setAnyoneWithLink(res.anyoneWithLink);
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
      if (res.permissions) setDrivePermissions(res.permissions);
      if (typeof res.anyoneWithLink === "boolean") setAnyoneWithLink(res.anyoneWithLink);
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
      if (res.permissions) setDrivePermissions(res.permissions);
      if (typeof res.anyoneWithLink === "boolean") setAnyoneWithLink(res.anyoneWithLink);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not update access.`);
    }
    setDriveBusy(false);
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
      if (res.permissions) setDrivePermissions(res.permissions);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not transfer ownership.`);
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
      if (res.permissions) setDrivePermissions(res.permissions);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : gt`Could not accept ownership.`);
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
          <div className="flex items-center gap-2">
            <Input
              type="email"
              aria-label={gt`Add people by email`}
              placeholder={gt`Add people by email`}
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

          {/* Authors in chat history may have left or changed names. Only Drive grants identify direct access. */}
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
                        <div className="truncate font-medium text-foreground">{person.label}</div>
                        {person.email && person.email !== person.label ? (
                          <div className="truncate text-2xs text-muted-foreground">
                            {person.email}
                          </div>
                        ) : null}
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
                            <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-2xs text-primary">
                              {gt`Pending owner`}
                            </span>
                          )
                        ) : (
                          <span
                            title={
                              isOwner
                                ? gt`Owner can delete the shared folder for everyone or transfer ownership.`
                                : undefined
                            }
                            className="rounded-full border bg-muted/40 px-2 py-0.5 text-2xs capitalize text-muted-foreground"
                          >
                            {person.role === "writer" ? gt`Editor` : person.role}
                          </span>
                        )}
                        {owner &&
                        !isOwner &&
                        !person.pendingOwner &&
                        person.id &&
                        person !== self &&
                        person.role === "writer" ? (
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={driveBusy}
                            onClick={() => void handleTransferOwnership(person.id!, person.label)}
                          >
                            {gt`Make owner`}
                          </Button>
                        ) : null}
                        {!isOwner && person.id && person !== self ? (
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
            <label className="inline-flex min-w-0 items-center gap-1.5 text-sm">
              {anyoneWithLink ? (
                <GlobeIcon className="size-4 text-primary" aria-hidden />
              ) : (
                <LockIcon className="size-4 text-muted-foreground" aria-hidden />
              )}
              <select
                className="cursor-pointer bg-transparent"
                aria-label={gt`Access`}
                disabled={driveBusy || shareBlockedByPrivacy}
                value={anyoneWithLink ? "anyone" : "restricted"}
                onChange={(e) => void handleToggleAnyoneWithLink(e.target.value === "anyone")}
              >
                <option value="restricted">{gt`Restricted`}</option>
                <option value="anyone">{gt`Anyone with the link can edit`}</option>
              </select>
            </label>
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

      {sharedRoomId && self?.id ? (
        <Button
          variant="ghost-destructive"
          size="xs"
          disabled={driveBusy}
          onClick={() => void remove()}
        >
          {owner ? gt`Delete shared folder` : gt`Leave`}
        </Button>
      ) : null}
      {driveError ? (
        <p role="alert" className="text-2xs text-destructive">
          {driveError}
        </p>
      ) : null}
    </div>
  );
}
