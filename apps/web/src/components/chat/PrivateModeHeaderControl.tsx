import { useGT } from "gt-react";
import {
  CpuIcon,
  EyeOffIcon,
  LockIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UnlockIcon,
} from "lucide-react";
import { memo, useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface PrivateModeHeaderControlProps {
  readonly isPrivate: boolean;
  readonly busy?: boolean;
  readonly onTogglePrivate: (nextPrivate: boolean) => Promise<void> | void;
  readonly onPermanentDelete?: () => Promise<void> | void;
}

/**
 * Subtle top-right chat header lock control (placed next to New side chat).
 * - Unlocked: discreet open-lock icon button so regular chats stay uncluttered.
 * - Locked: closed `#D25E28` lock + subtle `Private · Local-only` badge.
 * - Clicking opens an inline confirmation popover to lock/unlock Private Mode
 *   or permanently wipe a locked private chat from SQLite (bypassing Trash).
 */
export const PrivateModeHeaderControl = memo(function PrivateModeHeaderControl({
  isPrivate,
  busy = false,
  onTogglePrivate,
  onPermanentDelete,
}: PrivateModeHeaderControlProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [confirmingPurge, setConfirmingPurge] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const isDisabled = busy || submitting;

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) setConfirmingPurge(false);
  };

  const handleConfirmToggle = async (nextPrivate: boolean) => {
    if (isDisabled) return;
    setSubmitting(true);
    try {
      await onTogglePrivate(nextPrivate);
      setOpen(false);
      setConfirmingPurge(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmPurge = async () => {
    if (isDisabled || !onPermanentDelete) return;
    setSubmitting(true);
    try {
      await onPermanentDelete();
      setOpen(false);
      setConfirmingPurge(false);
    } finally {
      setSubmitting(false);
    }
  };

  const triggerButton = isPrivate ? (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      disabled={isDisabled}
      data-testid="private-mode-header-trigger"
      data-private-mode-active="true"
      aria-label={gt`Private Mode is On`}
      className={cn(
        "no-drag h-7 shrink-0 gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors",
        "border-[#D25E28]/45 bg-[#D25E28]/14 text-[#f7c9b1] hover:bg-[#D25E28]/22",
      )}
    >
      <LockIcon aria-hidden className="size-3.5 shrink-0 text-[#D25E28]" />
      <span className="hidden sm:inline">{gt`Private · Local-only`}</span>
      <span className="sm:hidden">{gt`Private`}</span>
    </Button>
  ) : (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      disabled={isDisabled}
      data-testid="private-mode-header-trigger"
      data-private-mode-active="false"
      aria-label={gt`Lock chat to Private Mode`}
      className="no-drag size-[var(--workspace-titlebar-control-size)] shrink-0 text-muted-foreground hover:text-foreground"
    >
      <UnlockIcon aria-hidden className="size-4" />
    </Button>
  );

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <SharedTooltipTrigger
        render={<PopoverTrigger render={triggerButton} />}
        label={isPrivate ? gt`Private Mode · Local-only` : gt`Private Mode (Off)`}
      />
      <PopoverPopup
        align="end"
        side="bottom"
        sideOffset={8}
        className="w-80 rounded-2xl border border-border/80 bg-popover/95 p-4 shadow-xl backdrop-blur-xl"
      >
        {!isPrivate ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-xl border border-[#D25E28]/35 bg-[#D25E28]/14 text-[#D25E28]">
                <LockIcon aria-hidden className="size-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-foreground">
                  {gt`Lock this chat to Private Mode?`}
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {gt`Enforced on the local M3 server for this conversation.`}
                </p>
              </div>
            </div>

            <ul className="space-y-2 rounded-xl border border-border/60 bg-background/50 p-2.5 text-xs text-muted-foreground">
              <li className="flex items-start gap-2">
                <CpuIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-[#D25E28]" />
                <span>
                  <strong className="font-medium text-foreground">
                    {gt`Local LM Studio models only.`}
                  </strong>{" "}
                  {gt`Cloud models are hard-blocked before any prompt leaves your Mac.`}
                </span>
              </li>
              <li className="flex items-start gap-2">
                <EyeOffIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-[#D25E28]" />
                <span>
                  <strong className="font-medium text-foreground">
                    {gt`Isolated from cloud agents.`}
                  </strong>{" "}
                  {gt`Hidden from cross-chat reads, thread listings, and remote handoffs.`}
                </span>
              </li>
            </ul>

            <div className="flex items-center justify-end gap-2 pt-0.5">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={isDisabled}
                onClick={() => handleOpenChange(false)}
              >
                {gt`Cancel`}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="default"
                disabled={isDisabled}
                data-testid="private-mode-confirm-lock"
                onClick={() => void handleConfirmToggle(true)}
                className="rounded-full bg-[#D25E28] px-3 text-white hover:bg-[#b8501f]"
              >
                <LockIcon aria-hidden className="size-3" />
                {gt`Lock to Private Mode`}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-xl border border-[#D25E28]/40 bg-[#D25E28]/16 text-[#D25E28]">
                <ShieldCheckIcon aria-hidden className="size-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-foreground">{gt`Private Mode is On`}</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {gt`Only local LM Studio models can run here. Cloud agents and remote handoffs are blocked.`}
                </p>
              </div>
            </div>

            {confirmingPurge ? (
              <div className="space-y-2.5 rounded-xl border border-destructive/40 bg-destructive/10 p-3">
                <p className="text-xs leading-snug text-foreground">
                  {gt`Permanently wipe this private chat and its attachments from disk? This bypasses Recently Deleted and cannot be undone.`}
                </p>
                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={isDisabled}
                    onClick={() => setConfirmingPurge(false)}
                  >
                    {gt`Cancel`}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="destructive"
                    disabled={isDisabled}
                    data-testid="private-mode-confirm-purge"
                    onClick={() => void handleConfirmPurge()}
                  >
                    <Trash2Icon aria-hidden className="size-3" />
                    {gt`Wipe Permanently`}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                {onPermanentDelete ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={isDisabled}
                    data-testid="private-mode-purge-trigger"
                    onClick={() => setConfirmingPurge(true)}
                    className="text-destructive hover:bg-destructive/12 hover:text-destructive"
                  >
                    <Trash2Icon aria-hidden className="size-3" />
                    {gt`Delete Permanently…`}
                  </Button>
                ) : (
                  <span />
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={isDisabled}
                  data-testid="private-mode-confirm-unlock"
                  onClick={() => void handleConfirmToggle(false)}
                >
                  <UnlockIcon aria-hidden className="size-3" />
                  {gt`Unlock`}
                </Button>
              </div>
            )}
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
});
