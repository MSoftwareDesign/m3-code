import { useGT } from "gt-react";
import {
  CheckIcon,
  CopyIcon,
  CpuIcon,
  EyeOffIcon,
  FingerprintIcon,
  KeyRoundIcon,
  LockIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UnlockIcon,
} from "lucide-react";
import { memo, useState } from "react";

import { cn } from "~/lib/utils";
import { usePrivateThreadsStore } from "../../privateThreadsStore";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

const PASSPHRASE_WORDS = [
  "amber",
  "cedar",
  "cobalt",
  "ember",
  "falcon",
  "glacier",
  "harbor",
  "indigo",
  "jasper",
  "lumen",
  "marble",
  "nebula",
  "obsidian",
  "orbit",
  "prism",
  "quartz",
  "river",
  "saffron",
  "solstice",
  "summit",
  "timber",
  "velvet",
  "zephyr",
] as const;

function generateStrongPassphrase(): string {
  const bytes = new Uint32Array(4);
  crypto.getRandomValues(bytes);
  const w1 = PASSPHRASE_WORDS[bytes[0]! % PASSPHRASE_WORDS.length]!;
  const w2 = PASSPHRASE_WORDS[bytes[1]! % PASSPHRASE_WORDS.length]!;
  const w3 = PASSPHRASE_WORDS[bytes[2]! % PASSPHRASE_WORDS.length]!;
  const num = 100 + (bytes[3]! % 900);
  return `${w1}-${w2}-${num}-${w3}`;
}

interface PrivateModeHeaderControlProps {
  readonly threadId?: string | null | undefined;
  readonly isPrivate: boolean;
  readonly busy?: boolean;
  readonly onTogglePrivate: (nextPrivate: boolean) => Promise<void> | void;
  readonly onPermanentDelete?: () => Promise<void> | void;
  readonly onVaultStateChanged?: () => void;
}

/**
 * Subtle top-right chat header lock control (placed next to New side chat).
 * - Unlocked: discreet open-lock icon button so regular chats stay uncluttered.
 * - Locked: closed `#D25E28` lock + subtle `Private · Local-only` badge.
 * - Clicking opens an inline confirmation popover to lock/unlock Private Mode
 *   or permanently wipe a locked private chat from SQLite (bypassing Trash).
 */
export const PrivateModeHeaderControl = memo(function PrivateModeHeaderControl({
  threadId,
  isPrivate,
  busy = false,
  onTogglePrivate,
  onPermanentDelete,
  onVaultStateChanged,
}: PrivateModeHeaderControlProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [confirmingPurge, setConfirmingPurge] = useState(false);
  const [confirmingLeavePrivate, setConfirmingLeavePrivate] = useState(false);
  const [configuringVault, setConfiguringVault] = useState(false);
  const [vaultPassword, setVaultPassword] = useState("");
  const [vaultMaskTitle, setVaultMaskTitle] = useState(true);
  const [vaultEnableTouchId, setVaultEnableTouchId] = useState(true);
  const [vaultCopied, setVaultCopied] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isVaultLocked = usePrivateThreadsStore((s) =>
    threadId ? s.lockedThreadIds.has(threadId) : false,
  );
  const isVaultUnlocked = usePrivateThreadsStore((s) =>
    threadId ? s.unlockedVaultThreadIds.has(threadId) : false,
  );
  const touchIdSupported = usePrivateThreadsStore((s) => s.touchIdSupported);
  const lockThreadVault = usePrivateThreadsStore((s) => s.lockThreadVault);
  const removeThreadVault = usePrivateThreadsStore((s) => s.removeThreadVault);
  const openApplePasswords = usePrivateThreadsStore((s) => s.openApplePasswords);

  const isDisabled = busy || submitting;

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setConfirmingPurge(false);
      setConfirmingLeavePrivate(false);
      setConfiguringVault(false);
      setVaultPassword("");
      setVaultError(null);
    }
  };

  const handleLockWithPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!threadId || isDisabled) return;
    if (vaultPassword.length < 4) {
      setVaultError(gt`Password must be at least 4 characters.`);
      return;
    }
    setSubmitting(true);
    setVaultError(null);
    const res = await lockThreadVault(threadId, {
      password: vaultPassword,
      maskTitle: vaultMaskTitle,
      saveTouchId: touchIdSupported && vaultEnableTouchId,
    });
    setSubmitting(false);
    if (!res.ok) {
      setVaultError(res.error ?? gt`Could not encrypt chat.`);
      return;
    }
    setVaultPassword("");
    setConfiguringVault(false);
    setOpen(false);
    toastManager.add({
      type: "success",
      title: gt`Chat encrypted & locked`,
    });
    onVaultStateChanged?.();
  };

  const handleRelockNow = async () => {
    if (!threadId || isDisabled) return;
    setSubmitting(true);
    const res = await lockThreadVault(threadId);
    setSubmitting(false);
    if (!res.ok) {
      toastManager.add({ type: "error", title: res.error ?? gt`Could not lock chat.` });
      return;
    }
    setOpen(false);
    onVaultStateChanged?.();
  };

  const handleRemoveVault = async () => {
    if (!threadId || isDisabled) return;
    setSubmitting(true);
    const res = await removeThreadVault(threadId);
    setSubmitting(false);
    if (!res.ok) {
      toastManager.add({ type: "error", title: res.error ?? gt`Could not remove password.` });
      return;
    }
    toastManager.add({ type: "success", title: gt`Password encryption removed` });
    onVaultStateChanged?.();
  };

  const handleConfirmToggle = async (nextPrivate: boolean) => {
    if (isDisabled) return;
    setSubmitting(true);
    try {
      await onTogglePrivate(nextPrivate);
      setOpen(false);
      setConfirmingPurge(false);
      setConfirmingLeavePrivate(false);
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

  const handleEnablePrivateAndConfigureVault = async () => {
    if (isDisabled) return;
    setSubmitting(true);
    try {
      await onTogglePrivate(true);
      setConfiguringVault(true);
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
      aria-label={isVaultUnlocked ? gt`Private · Locked` : gt`Private Mode is On`}
      className={cn(
        "no-drag h-7 shrink-0 gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors",
        "border-primary/45 bg-primary/14 text-foreground hover:bg-primary/22",
      )}
    >
      <LockIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
      <span className="hidden sm:inline">
        {isVaultUnlocked ? gt`Private · Vault` : gt`Private · Local-only`}
      </span>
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
      aria-label={gt`Private Chat`}
      className="no-drag size-[var(--workspace-titlebar-control-size)] shrink-0 text-muted-foreground hover:text-foreground"
    >
      <UnlockIcon aria-hidden className="size-4" />
    </Button>
  );

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <SharedTooltipTrigger
        render={<PopoverTrigger render={triggerButton} />}
        label={
          isPrivate
            ? isVaultUnlocked
              ? gt`Private Chat · Password / Touch ID enabled`
              : gt`Private Chat · Local-only`
            : gt`Private Chat (Off)`
        }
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
              <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-xl border border-primary/35 bg-primary/14 text-primary">
                <ShieldCheckIcon aria-hidden className="size-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-foreground">{gt`Private Chat`}</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {gt`Keep this conversation strictly on your Mac, with optional Password / Touch ID encryption.`}
                </p>
              </div>
            </div>

            <ul className="space-y-2 rounded-xl border border-border/60 bg-background/50 p-2.5 text-xs text-muted-foreground">
              <li className="flex items-start gap-2">
                <CpuIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary" />
                <span>
                  <strong className="font-medium text-foreground">
                    {gt`Local LM Studio models only.`}
                  </strong>{" "}
                  {gt`Cloud models are blocked before any prompt leaves your Mac.`}
                </span>
              </li>
              <li className="flex items-start gap-2">
                <EyeOffIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary" />
                <span>
                  <strong className="font-medium text-foreground">
                    {gt`Isolated from cloud agents.`}
                  </strong>{" "}
                  {gt`Hidden from cross-chat reads, thread listings, and remote handoffs.`}
                </span>
              </li>
            </ul>

            <div className="flex flex-col gap-1.5 pt-0.5">
              <Button
                type="button"
                size="xs"
                variant="default"
                disabled={isDisabled}
                data-testid="private-mode-confirm-lock"
                onClick={() => void handleConfirmToggle(true)}
                className="w-full justify-center gap-1.5 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90"
              >
                <ShieldCheckIcon aria-hidden className="size-3.5" />
                {gt`Turn On Private Mode`}
              </Button>
              {threadId ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={isDisabled}
                  data-testid="private-mode-confirm-lock-vault"
                  onClick={() => void handleEnablePrivateAndConfigureVault()}
                  className="w-full justify-center gap-1.5 rounded-xl"
                >
                  <KeyRoundIcon aria-hidden className="size-3.5 text-primary" />
                  {gt`Turn On + Add Password / Touch ID…`}
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-xl border border-primary/40 bg-primary/16 text-primary">
                <ShieldCheckIcon aria-hidden className="size-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-foreground">{gt`Private Mode is On`}</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {gt`Local LM Studio models only. Cloud agents and remote handoffs are blocked.`}
                </p>
              </div>
            </div>

            {threadId && !confirmingPurge && !confirmingLeavePrivate ? (
              isVaultUnlocked ? (
                <div className="space-y-2 rounded-xl border border-primary/35 bg-primary/10 p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                      <KeyRoundIcon aria-hidden className="size-3.5 text-primary" />
                      {gt`Password / Touch ID Lock`}
                    </span>
                    <Button
                      type="button"
                      size="xs"
                      disabled={isDisabled}
                      data-testid="vault-relock-now-btn"
                      onClick={() => void handleRelockNow()}
                      className="rounded-full bg-primary px-2.5 text-primary-foreground hover:bg-primary/90"
                    >
                      <LockIcon aria-hidden className="size-3" />
                      {gt`Lock Now`}
                    </Button>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                    <span>{gt`Auto-locks when you quit M3.`}</span>
                    <button
                      type="button"
                      disabled={isDisabled}
                      onClick={() => void handleRemoveVault()}
                      className="shrink-0 cursor-pointer underline underline-offset-2 hover:text-foreground"
                    >
                      {gt`Remove password`}
                    </button>
                  </div>
                </div>
              ) : !isVaultLocked ? (
                configuringVault ? (
                  <form
                    onSubmit={(e) => void handleLockWithPassword(e)}
                    autoComplete="on"
                    className="space-y-2 rounded-xl border border-border/80 bg-muted/30 p-2.5 text-xs"
                  >
                    <input
                      type="text"
                      name="username"
                      autoComplete="username"
                      readOnly
                      value={`M3 Code Vault (${threadId.slice(0, 8)})`}
                      className="sr-only"
                      tabIndex={-1}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">
                        {gt`Encrypt at rest (AES-256-GCM)`}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setVaultPassword(generateStrongPassphrase());
                          setVaultError(null);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 text-2xs text-primary hover:underline"
                      >
                        <RefreshCwIcon aria-hidden className="size-3" />
                        {gt`Generate`}
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="text"
                        name="password"
                        autoComplete="new-password"
                        autoFocus
                        placeholder={gt`Choose a password (min 4 chars)`}
                        value={vaultPassword}
                        disabled={isDisabled}
                        data-testid="vault-setup-password-input"
                        onChange={(e) => {
                          setVaultPassword(e.target.value);
                          if (vaultError) setVaultError(null);
                        }}
                      />
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="outline"
                        disabled={!vaultPassword}
                        aria-label={gt`Copy password`}
                        onClick={() => {
                          void navigator.clipboard.writeText(vaultPassword).then(() => {
                            setVaultCopied(true);
                            window.setTimeout(() => setVaultCopied(false), 1800);
                          });
                        }}
                      >
                        {vaultCopied ? (
                          <CheckIcon aria-hidden className="size-3" />
                        ) : (
                          <CopyIcon aria-hidden className="size-3" />
                        )}
                      </Button>
                    </div>
                    {touchIdSupported ? (
                      <label className="flex cursor-pointer items-center gap-2 text-2xs text-foreground">
                        <input
                          type="checkbox"
                          checked={vaultEnableTouchId}
                          onChange={(e) => setVaultEnableTouchId(e.target.checked)}
                        />
                        <FingerprintIcon aria-hidden className="size-3 text-primary" />
                        <span>{gt`Enable Touch ID unlock (macOS Keychain)`}</span>
                      </label>
                    ) : null}
                    <label className="flex cursor-pointer items-center gap-2 text-2xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={vaultMaskTitle}
                        onChange={(e) => setVaultMaskTitle(e.target.checked)}
                      />
                      <span>{gt`Hide chat title while locked`}</span>
                    </label>
                    <p className="text-2xs leading-snug text-muted-foreground/85">
                      {gt`No password reset exists: if forgotten, this chat cannot be recovered. Save it in Apple Passwords or Touch ID Keychain.`}
                    </p>
                    {vaultError ? (
                      <p role="alert" className="text-2xs text-destructive">
                        {vaultError}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (vaultPassword) void navigator.clipboard.writeText(vaultPassword);
                          void openApplePasswords();
                        }}
                        className="cursor-pointer text-2xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                      >
                        {gt`Open Apple Passwords ↗`}
                      </button>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={isDisabled}
                          onClick={() => setConfiguringVault(false)}
                        >
                          {gt`Cancel`}
                        </Button>
                        <Button
                          type="submit"
                          size="xs"
                          disabled={isDisabled || vaultPassword.length < 4}
                          data-testid="vault-setup-confirm-btn"
                          className="rounded-full bg-primary px-2.5 text-primary-foreground hover:bg-primary/90"
                        >
                          <LockIcon aria-hidden className="size-3" />
                          {gt`Encrypt & Lock`}
                        </Button>
                      </div>
                    </div>
                  </form>
                ) : (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={isDisabled}
                    data-testid="vault-setup-trigger-btn"
                    onClick={() => setConfiguringVault(true)}
                    className="w-full justify-start gap-1.5 rounded-xl"
                  >
                    <KeyRoundIcon aria-hidden className="size-3.5 text-primary" />
                    {gt`Add Password / Touch ID Lock…`}
                  </Button>
                )
              ) : null
            ) : null}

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
            ) : confirmingLeavePrivate ? (
              <div className="space-y-2.5 rounded-xl border border-border/80 bg-muted/35 p-3">
                <p className="text-xs leading-snug text-foreground">
                  {gt`Return this chat to standard mode? Cloud models and cross-chat agents will be allowed in this conversation again.`}
                </p>
                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={isDisabled}
                    onClick={() => setConfirmingLeavePrivate(false)}
                  >
                    {gt`Cancel`}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={isDisabled}
                    data-testid="private-mode-confirm-unlock"
                    onClick={() => void handleConfirmToggle(false)}
                  >
                    <UnlockIcon aria-hidden className="size-3" />
                    {gt`Turn Off Private Mode`}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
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
                  variant="ghost"
                  disabled={isDisabled}
                  data-testid="private-mode-leave-trigger"
                  onClick={() => setConfirmingLeavePrivate(true)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  {gt`Turn Off Private Mode…`}
                </Button>
              </div>
            )}
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
});
