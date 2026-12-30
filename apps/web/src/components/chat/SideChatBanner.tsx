import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ExternalLinkIcon,
  PanelRightCloseIcon,
  PencilIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "../../textDirection";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSideChatAccent } from "./sideChatAccent";
import type { PendingSideChatContextRefresh, SideChatSyncStatus } from "./sideChatSync.logic";

const ACTION_BUTTON_CLASS =
  "h-7 gap-1.5 rounded-md border border-border/60 bg-background/40 px-2.5 text-xs font-medium text-foreground/85 shadow-none hover:border-border hover:bg-foreground/[0.06] hover:text-foreground";

const ACTION_ICON_BUTTON_CLASS =
  "size-7 rounded-md border border-border/60 bg-background/40 text-foreground/80 shadow-none hover:border-border hover:bg-foreground/[0.06] hover:text-foreground";

export function SideChatBanner(props: {
  readonly title: string;
  readonly parentTitle: string;
  readonly parentRef: ScopedThreadRef;
  readonly sync: SideChatSyncStatus;
  readonly pendingContext: PendingSideChatContextRefresh | null;
  readonly canRename: boolean;
  readonly embedded: boolean;
  readonly poppedOut: boolean;
  readonly onOpenParent: () => void;
  readonly onRename: (nextTitle: string) => Promise<void>;
  readonly onRefreshContext: () => void;
  readonly onPopOut: () => void;
  readonly onDockBack: () => void;
}) {
  const gt = useGT();
  const accent = useSideChatAccent();
  const { title, parentTitle, sync, pendingContext, canRename, embedded, poppedOut } = props;
  const parentUpdated = sync.status === "parent-updated";

  const [editingTitle, setEditingTitle] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const committedRef = useRef(false);

  const startRename = () => {
    if (!canRename || saving) return;
    committedRef.current = false;
    setEditingTitle(title);
  };

  const commitRename = (raw: string) => {
    if (committedRef.current) return;
    committedRef.current = true;
    const trimmed = raw.trim();
    setEditingTitle(null);
    if (!trimmed || trimmed === title) return;
    setSaving(true);
    void props.onRename(trimmed).finally(() => setSaving(false));
  };

  const cancelRename = () => {
    committedRef.current = true;
    setEditingTitle(null);
  };

  return (
    <div className={cn("border-b px-3 py-1.5", accent.banner)}>
      {!embedded ? (
        <div className="mb-1 flex min-w-0 items-center gap-1.5 text-[11px]">
          <button
            type="button"
            className={cn("truncate font-medium hover:underline", accent.text)}
            onClick={props.onOpenParent}
          >
            {gt`From`} {parentTitle}
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs">
          {editingTitle !== null ? (
            <form
              className="flex min-w-0 flex-1 items-center gap-1"
              onSubmit={(event) => {
                event.preventDefault();
                commitRename(editingTitle);
              }}
            >
              <input
                autoFocus
                dir="auto"
                aria-label={gt`Side chat title`}
                value={editingTitle}
                onChange={(event) => setEditingTitle(event.currentTarget.value)}
                onFocus={(event) => event.currentTarget.select()}
                onBlur={(event) => commitRename(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    cancelRename();
                  }
                }}
                className={cn(
                  "h-6 min-w-0 flex-1 rounded-sm bg-background/80 px-1.5 text-xs font-semibold outline-none ring-1 ring-inset",
                  accent.input,
                )}
              />
              <Button
                type="submit"
                variant="ghost"
                size="icon-xs"
                aria-label={gt`Save side chat name`}
                onMouseDown={(event) => event.preventDefault()}
              >
                <CheckIcon className="size-3" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={gt`Cancel renaming side chat`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={cancelRename}
              >
                <XIcon className="size-3" />
              </Button>
            </form>
          ) : (
            <>
              {canRename ? (
                <button
                  type="button"
                  disabled={saving}
                  dir={textDirection(title)}
                  onClick={startRename}
                  aria-label={gt`Rename ${title}`}
                  title={gt`Click to rename side chat`}
                  className={cn(
                    "group inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-sm px-1 -mx-1 py-0.5 text-left font-semibold transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                    accent.text,
                    accent.renameHover,
                  )}
                >
                  <span className="truncate">{title}</span>
                  <PencilIcon
                    aria-hidden
                    className="size-2.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-75 group-focus-visible:opacity-75"
                  />
                </button>
              ) : (
                <span
                  dir={textDirection(title)}
                  className={cn("truncate font-semibold", accent.text)}
                >
                  {title}
                </span>
              )}
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium",
                  parentUpdated
                    ? "bg-sky-500/15 text-sky-400"
                    : "bg-emerald-500/15 text-emerald-500",
                )}
              >
                {parentUpdated
                  ? gt`Parent updated`
                  : pendingContext !== null
                    ? gt`Synced · queued`
                    : gt`Synced`}
              </span>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className={ACTION_BUTTON_CLASS}
            title={
              pendingContext !== null
                ? gt`Latest parent context is queued silently for your next message — click to update again without touching your draft`
                : gt`Queue the latest updates from the parent chat silently for your next message`
            }
            onClick={props.onRefreshContext}
          >
            <RefreshCwIcon aria-hidden className="size-3 text-muted-foreground" />
            <span>{gt`Refresh context`}</span>
            {parentUpdated ? (
              <span
                aria-hidden
                className="ms-0.5 size-1.5 rotate-45 rounded-[1.5px] bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.65)] ring-2 ring-sky-400/20"
              />
            ) : pendingContext !== null ? (
              <span
                aria-hidden
                className="ms-0.5 size-1.5 rotate-45 rounded-[1px] border border-sky-400/80 bg-sky-400/25"
              />
            ) : null}
          </Button>
          {embedded ? (
            <SharedTooltipTrigger
              render={
                <Button
                  variant="outline"
                  size="icon-sm"
                  className={ACTION_ICON_BUTTON_CLASS}
                  aria-label={gt`Open in new window`}
                  onClick={props.onPopOut}
                >
                  <ExternalLinkIcon aria-hidden className="size-3.5" />
                </Button>
              }
              label={gt`Open in new window`}
              side="bottom"
            />
          ) : poppedOut ? (
            <SharedTooltipTrigger
              render={
                <Button
                  variant="outline"
                  size="icon-sm"
                  className={ACTION_ICON_BUTTON_CLASS}
                  aria-label={gt`Dock back`}
                  onClick={props.onDockBack}
                >
                  <PanelRightCloseIcon aria-hidden className="size-3.5" />
                </Button>
              }
              label={gt`Dock back into parent window`}
              side="bottom"
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
