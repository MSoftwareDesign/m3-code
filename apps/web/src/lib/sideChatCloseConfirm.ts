import { msg, plural, part } from "gt-react";

import { requestConfirmDialog } from "~/confirmDialog";
import { ensureClientSettingsHydrated, getClientSettings } from "~/hooks/useSettings";
import { m } from "~/i18n/messages";

export interface SideChatCloseTarget {
  readonly title: string;
  readonly isUnused: boolean;
}

export async function confirmSideChatClose(
  targets: readonly [SideChatCloseTarget, ...SideChatCloseTarget[]],
  view: Window,
): Promise<boolean> {
  try {
    let shouldConfirm = true;
    try {
      await ensureClientSettingsHydrated();
      shouldConfirm = getClientSettings().confirmSideChatClose;
    } catch {
      // Keep confirmation enabled if saved settings cannot be read.
    }
    if (view.closed) return false;
    if (!shouldConfirm) return true;
    const message =
      targets.length === 1
        ? [
            m(msg`Close side chat "${{ title: targets[0].title }}"?`),
            targets[0].isUnused
              ? m(msg("This side chat has no messages yet, so closing it will delete it."))
              : m(msg("You can reopen it later from the parent thread's Side chats list.")),
          ].join("\n")
        : [
            m(
              msg`Close ${plural(
                { count: targets.length },
                {
                  one: part`${{ count: targets.length }} side chat`,
                  other: part`${{ count: targets.length }} side chats`,
                },
              )}?`,
            ),
            targets.some((target) => target.isUnused)
              ? m(msg("Empty side chats will be deleted; active ones stay in the parent thread's Side chats list."))
              : m(msg("You can reopen them later from the parent thread's Side chats list.")),
          ].join("\n");
    return (
      (await requestConfirmDialog(
        message,
        { variant: targets.some((target) => target.isUnused) ? "destructive" : "default" },
        view,
      )) ?? false
    );
  } catch {
    return false;
  }
}
