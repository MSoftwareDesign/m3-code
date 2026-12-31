import { FingerprintIcon, KeyRoundIcon, LockIcon, ShieldCheckIcon } from "lucide-react";
import { useState } from "react";
import { useGT } from "gt-react";

import { usePrivateThreadsStore } from "../../privateThreadsStore";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";

export function LockedThreadVaultScreen({
  threadId,
  onUnlocked,
}: {
  readonly threadId: string;
  readonly onUnlocked?: () => void;
}) {
  const gt = useGT();
  const touchIdSupported = usePrivateThreadsStore((s) => s.touchIdSupported);
  const hasTouchIdSaved = usePrivateThreadsStore((s) => s.touchIdSavedThreadIds.has(threadId));
  const unlockThreadVault = usePrivateThreadsStore((s) => s.unlockThreadVault);
  const unlockThreadVaultWithTouchId = usePrivateThreadsStore(
    (s) => s.unlockThreadVaultWithTouchId,
  );
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"password" | "touchid" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handlePasswordUnlock = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password || busy) return;
    setBusy("password");
    setError(null);
    const res = await unlockThreadVault(threadId, password);
    setBusy(null);
    if (!res.ok) {
      setError(res.error ?? gt`Incorrect password.`);
      return;
    }
    setPassword("");
    onUnlocked?.();
  };

  const handleTouchIdUnlock = async () => {
    if (busy) return;
    setBusy("touchid");
    setError(null);
    const res = await unlockThreadVaultWithTouchId(threadId);
    setBusy(null);
    if (!res.ok) {
      setError(res.error ?? gt`Touch ID unlock cancelled.`);
      return;
    }
    onUnlocked?.();
  };

  return (
    <div
      data-testid="locked-thread-vault-screen"
      className="flex min-h-0 flex-1 items-center justify-center p-6"
    >
      <div className="w-full max-w-sm space-y-5 rounded-2xl border border-border/80 bg-card/70 p-6 shadow-lg backdrop-blur-md">
        <div className="flex flex-col items-center space-y-2 text-center">
          <span className="inline-flex size-12 items-center justify-center rounded-2xl border border-[#D25E28]/40 bg-[#D25E28]/15 text-[#D25E28] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]">
            <LockIcon aria-hidden className="size-5" />
          </span>
          <h2 className="text-base font-semibold text-foreground">{gt`Encrypted Private Chat`}</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {gt`Messages are sealed on disk with AES-256-GCM — unreadable from shell, SQLite, or cloud agents until unlocked.`}
          </p>
        </div>

        {touchIdSupported && hasTouchIdSaved ? (
          <Button
            type="button"
            className="w-full gap-2 rounded-xl"
            disabled={busy !== null}
            data-testid="vault-touchid-unlock-btn"
            onClick={() => void handleTouchIdUnlock()}
          >
            {busy === "touchid" ? (
              <Spinner size="xs" />
            ) : (
              <FingerprintIcon aria-hidden className="size-4" />
            )}
            {busy === "touchid" ? gt`Waiting for Touch ID…` : gt`Unlock with Touch ID`}
          </Button>
        ) : null}

        <form
          onSubmit={(e) => void handlePasswordUnlock(e)}
          autoComplete="on"
          className="space-y-2.5"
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
          <Input
            type="password"
            name="password"
            autoComplete="current-password"
            autoFocus={!(touchIdSupported && hasTouchIdSaved)}
            placeholder={gt`Enter chat password`}
            aria-label={gt`Chat password`}
            value={password}
            disabled={busy !== null}
            data-testid="vault-password-input"
            onChange={(e) => {
              setPassword(e.target.value);
              if (error) setError(null);
            }}
          />
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
          <Button
            type="submit"
            variant={touchIdSupported && hasTouchIdSaved ? "outline" : "default"}
            className="w-full gap-1.5 rounded-xl"
            disabled={!password || busy !== null}
            data-testid="vault-password-unlock-btn"
          >
            {busy === "password" ? (
              <Spinner size="xs" />
            ) : (
              <KeyRoundIcon aria-hidden className="size-3.5" />
            )}
            {busy === "password" ? gt`Decrypting…` : gt`Unlock with password`}
          </Button>
        </form>

        <div className="flex items-center justify-center gap-1.5 text-2xs text-muted-foreground/80">
          <ShieldCheckIcon aria-hidden className="size-3 text-[#D25E28]" />
          <span>{gt`Key stays in memory only and auto-locks when you quit M3.`}</span>
        </div>
      </div>
    </div>
  );
}
