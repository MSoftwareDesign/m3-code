import { useEffect, useState } from "react";
import { useGT } from "gt-react";
import { CloudIcon, PlusIcon, XIcon } from "lucide-react";
import { PRIVACY_POLICY_URL } from "~/legalLinks";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { resolveDisplayName, roomRequest, saveRooms, useRooms } from "./rooms";

export function DriveSettings() {
  const gt = useGT();
  const email = useRooms((s) => s.driveEmail);
  const driveAccounts = useRooms((s) => s.driveAccounts);
  const defaultDriveFolder = useRooms((s) => s.defaultDriveFolder);
  const name = useRooms((s) => s.name);

  const issue = useRooms((s) => (s.issue ? s.detail : ""));
  const [draftName, setDraftName] = useState(name);
  const [draftFolder, setDraftFolder] = useState(defaultDriveFolder);
  const [busy, setBusy] = useState<"signIn" | "add" | "switch" | "disconnect" | "folder" | null>(
    null,
  );
  const [confirm, setConfirm] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep default Drive folder input synced when switching accounts
  useEffect(() => {
    setDraftFolder(defaultDriveFolder);
  }, [defaultDriveFolder, email]);

  if (!window.desktopBridge?.sharedRooms) return null;
  const effectiveName = resolveDisplayName(name, email);

  async function change(reconnect = false) {
    if (!reconnect && email && !confirm) {
      setConfirm(true);
      return;
    }
    setBusy(email && !reconnect ? "disconnect" : "signIn");
    await roomRequest({ action: email && !reconnect ? "disconnect" : "drive" }).catch(
      () => undefined,
    );
    setBusy(null);
    setConfirm(false);
  }

  async function handleAddAccount() {
    if (busy) return;
    setBusy("add");
    try {
      await roomRequest({ action: "addDriveAccount" });
    } finally {
      setBusy(null);
    }
  }

  async function handleSwitchAccount(accountId: string) {
    if (busy) return;
    setBusy("switch");
    try {
      await roomRequest({ action: "switchDriveAccount", account: accountId });
    } finally {
      setBusy(null);
    }
  }

  async function handleRemoveAccount(accountId: string) {
    if (busy) return;
    setBusy("disconnect");
    try {
      await roomRequest({ action: "removeDriveAccount", account: accountId });
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveDefaultFolder() {
    if (busy) return;
    setBusy("folder");
    try {
      await roomRequest({
        action: "setDefaultDriveFolder",
        defaultFolder: draftFolder.trim(),
      });
      toastManager.add({
        type: "success",
        title: draftFolder.trim()
          ? gt`Default Drive folder saved`
          : gt`New shares will use Drive root`,
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border bg-muted/30 p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 font-medium">
          <CloudIcon className="size-4 shrink-0 text-primary" />
          <span className="truncate">{gt`Sharing · Google Drive`}</span>
        </div>
        {email ? (
          <span className="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-2xs font-medium text-primary">
            {gt`Connected`}
          </span>
        ) : null}
      </div>

      {driveAccounts.length > 0 ? (
        <ul className="divide-y rounded-lg border bg-background/50 text-xs">
          {driveAccounts.map((acct) => (
            <li key={acct.account} className="flex items-center justify-between gap-2 px-2.5 py-2">
              <span className="min-w-0 truncate font-medium text-foreground">{acct.email}</span>
              <div className="flex shrink-0 items-center gap-1.5">
                {acct.active ? (
                  <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-2xs font-medium text-primary">
                    {gt`Active`}
                  </span>
                ) : (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!!busy}
                    onClick={() => void handleSwitchAccount(acct.account)}
                  >
                    {gt`Use`}
                  </Button>
                )}
                {driveAccounts.length > 1 ? (
                  <button
                    type="button"
                    aria-label={gt`Remove ${acct.email}`}
                    disabled={!!busy}
                    onClick={() => void handleRemoveAccount(acct.account)}
                    className="cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : email ? (
        <p className="truncate text-xs text-muted-foreground">{email}</p>
      ) : null}

      <p className="text-xs leading-relaxed text-muted-foreground">
        {confirm
          ? gt`Revoke M3's Google Drive access? Shared copies and collaborators stay in Drive.`
          : email
            ? gt`Google Drive syncs shared messages and dropped files behind the scenes. Each person uses their own Mac and AI model. Only chats and files inside shared projects are uploaded.`
            : gt`Sign in once in your browser with the Google account you want to share from. M3 only reads and writes M3 shared folders and files. No Google Drive desktop app needed.`}{" "}
        {!confirm && (
          <a
            className="underline underline-offset-2 hover:text-foreground"
            href={PRIVACY_POLICY_URL}
            target="_blank"
            rel="noreferrer noopener"
          >{gt`Privacy policy`}</a>
        )}
      </p>

      <div className="space-y-1">
        <label className="block text-xs font-medium text-foreground">{gt`On-screen display name`}</label>
        <div className="flex gap-2">
          <Input
            aria-label={gt`On-screen display name`}
            placeholder={effectiveName || gt`Your name (defaults to your Google account)`}
            value={draftName}
            maxLength={40}
            onChange={(e) => setDraftName(e.target.value)}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={draftName.trim() === name.trim()}
            onClick={() => saveRooms({ name: draftName.trim() })}
          >
            {gt`Save`}
          </Button>
        </div>
        <p className="text-2xs text-muted-foreground">
          {gt`Shown next to your messages and your agent's replies in shared chats.`}
        </p>
      </div>

      {email ? (
        <div className="space-y-1">
          <label className="block text-xs font-medium text-foreground">
            {gt`Default Drive folder (optional)`}
          </label>
          <div className="flex gap-2">
            <Input
              aria-label={gt`Default Drive folder`}
              placeholder={gt`e.g. M3 Shared, Work/AI, or paste a Drive folder link`}
              value={draftFolder}
              maxLength={500}
              onChange={(e) => setDraftFolder(e.target.value)}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={busy === "folder" || draftFolder.trim() === defaultDriveFolder.trim()}
              onClick={() => void handleSaveDefaultFolder()}
            >
              {gt`Save`}
            </Button>
          </div>
          <p className="text-2xs text-muted-foreground">
            {gt`Leave blank to create new shared folders at your Drive root. Moving folders in Drive anytime keeps syncing automatically.`}
          </p>
        </div>
      ) : null}

      {issue ? (
        <p role="alert" className="text-xs text-destructive">
          {issue}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!!busy}
          variant={email ? "outline" : "default"}
          onClick={() => void change()}
        >
          {busy === "disconnect"
            ? gt`Disconnecting...`
            : busy === "signIn"
              ? gt`Waiting for Google...`
              : confirm
                ? gt`Revoke and disconnect`
                : email
                  ? gt`Disconnect Drive`
                  : gt`Connect Google Drive`}
        </Button>
        {email && !confirm ? (
          <Button
            size="sm"
            variant="outline"
            disabled={!!busy}
            onClick={() => void handleAddAccount()}
          >
            <PlusIcon className="mr-1 size-3.5" aria-hidden />
            {busy === "add" ? gt`Waiting for Google...` : gt`Add Google account`}
          </Button>
        ) : null}
        {email && issue && !confirm && !busy ? (
          <Button size="sm" onClick={() => void change(true)}>{gt`Reconnect Google Drive`}</Button>
        ) : null}
        {confirm ? (
          <Button
            size="sm"
            disabled={!!busy}
            variant="ghost"
            onClick={() => setConfirm(false)}
          >{gt`Cancel`}</Button>
        ) : null}
      </div>
    </section>
  );
}
