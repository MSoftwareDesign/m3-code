import { useState } from "react";
import { useGT } from "gt-react";
import { CloudIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { resolveDisplayName, roomRequest, saveRooms, useRooms } from "./rooms";

export function DriveSettings() {
  const gt = useGT();
  const email = useRooms((s) => s.driveEmail);
  const name = useRooms((s) => s.name);
  const issue = useRooms((s) => (s.issue ? s.detail : ""));
  const [draftName, setDraftName] = useState(name);
  const [busy, setBusy] = useState<"signIn" | "disconnect" | null>(null);
  const [confirm, setConfirm] = useState(false);
  if (!window.desktopBridge?.sharedRooms) return null;
  const effectiveName = resolveDisplayName(name, email);
  async function change(reconnect = false) {
    if (!reconnect && email && !confirm) {
      setConfirm(true);
      return;
    }
    setBusy(email && !reconnect ? "disconnect" : "signIn");
    try {
      await roomRequest({ action: email && !reconnect ? "disconnect" : "drive" });
    } catch {
    } finally {
      setBusy(null);
      setConfirm(false);
    }
  }
  return (
    <section className="space-y-3 rounded-xl border bg-muted/30 p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium">
          <CloudIcon className="size-4 text-primary" />
          {gt`Sharing · Google Drive`}
        </div>
        {email ? (
          <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-2xs font-medium text-primary">
            {gt`Connected`}
          </span>
        ) : null}
      </div>
      {email ? <p className="break-all text-xs text-muted-foreground">{email}</p> : null}
      {!email ? (
        <ol className="grid grid-cols-1 gap-1.5 rounded-lg border bg-background/60 p-2.5 text-xs text-muted-foreground sm:grid-cols-3">
          <li>
            <span className="font-medium text-foreground">1.</span> {gt`Sign in with Google`}
          </li>
          <li>
            <span className="font-medium text-foreground">2.</span> {gt`Share a project or chat`}
          </li>
          <li>
            <span className="font-medium text-foreground">3.</span> {gt`Add people in Drive`}
          </li>
        </ol>
      ) : null}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {confirm
          ? gt`Revoke M3’s Google Drive access? Shared copies and collaborators stay in Drive. Your previous Finder folder will be restored.`
          : email
            ? gt`Google Drive stores shared chats and files behind the scenes. Each person uses their own Mac and AI model. Only copies you choose to share are uploaded.`
            : gt`Sign in through your browser. M3 can only access folders it creates or you open with it. No Google Drive desktop app needed.`}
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
          {gt`Shown next to your messages and your agent’s replies in shared chats.`}
        </p>
      </div>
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
          {busy
            ? busy === "disconnect"
              ? gt`Disconnecting…`
              : gt`Waiting for Google…`
            : confirm
              ? gt`Revoke and disconnect`
              : email
                ? gt`Disconnect Drive`
                : gt`Connect Google Drive`}
        </Button>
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
