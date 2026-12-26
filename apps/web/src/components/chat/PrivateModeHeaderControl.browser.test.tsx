import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { PrivateModeHeaderControl } from "./PrivateModeHeaderControl";

describe("PrivateModeHeaderControl", () => {
  it("opens confirmation popover to lock an unlocked chat to Private Mode", async () => {
    const onTogglePrivate = vi.fn();
    await using screen = await render(
      <PrivateModeHeaderControl isPrivate={false} onTogglePrivate={onTogglePrivate} />,
    );

    const trigger = screen.getByTestId("private-mode-header-trigger");
    await expect.element(trigger).toHaveAttribute("data-private-mode-active", "false");
    await trigger.click();

    await expect.element(screen.getByText("Lock this chat to Private Mode?")).toBeVisible();
    await expect.element(screen.getByText(/Local LM Studio models only/)).toBeVisible();

    await screen.getByTestId("private-mode-confirm-lock").click();
    expect(onTogglePrivate).toHaveBeenCalledWith(true);
  });

  it("supports unlocking and 2-step permanent deletion when Private Mode is locked", async () => {
    const onTogglePrivate = vi.fn();
    const onPermanentDelete = vi.fn();
    await using screen = await render(
      <PrivateModeHeaderControl
        isPrivate={true}
        onTogglePrivate={onTogglePrivate}
        onPermanentDelete={onPermanentDelete}
      />,
    );

    const trigger = screen.getByTestId("private-mode-header-trigger");
    await expect.element(trigger).toHaveAttribute("data-private-mode-active", "true");
    await trigger.click();

    await expect.element(screen.getByText("Private Mode is On")).toBeVisible();
    await screen.getByTestId("private-mode-purge-trigger").click();
    await expect
      .element(screen.getByText(/Permanently wipe this private chat and its attachments/))
      .toBeVisible();

    await screen.getByTestId("private-mode-confirm-purge").click();
    expect(onPermanentDelete).toHaveBeenCalledTimes(1);
    expect(onTogglePrivate).not.toHaveBeenCalled();
  });
});
