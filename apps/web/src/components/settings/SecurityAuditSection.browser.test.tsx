import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { SecurityAuditSection } from "./SecurityAuditSection";

describe("SecurityAuditSection", () => {
  it("renders standalone security audit with equal-width status pills, expandable Guide drawers, and 1-click Fix Automatically", async () => {
    const initialReport = {
      checkedAt: new Date().toISOString(),
      passedCount: 1,
      totalCount: 2,
      readyForPrivacyMode: false,
      checks: [
        {
          id: "lmstudio-logging",
          category: "local-ai" as const,
          title: "Zero LM Studio prompt logging",
          status: "fail" as const,
          summary: "1 old plaintext log file remains in ~/.lmstudio/server-logs.",
          remediation: "Click Fix Automatically to wipe server-logs.",
          autoFixable: true,
        },
        {
          id: "macos-filevault",
          category: "macos" as const,
          title: "macOS FileVault disk encryption",
          status: "pass" as const,
          summary: "FileVault is On.",
          autoFixable: false,
        },
      ],
    };
    const hardenedReport = {
      ...initialReport,
      passedCount: 2,
      readyForPrivacyMode: true,
      checks: initialReport.checks.map((c) => ({
        ...c,
        status: "pass" as const,
        autoFixable: false,
      })),
    };

    const openSystemSettings = vi.fn(async () => true);
    const prevBridge = window.desktopBridge;
    window.desktopBridge = {
      ...(prevBridge ?? ({} as never)),
      openSystemSettings,
      runLocalSecurityAudit: vi.fn(async () => initialReport),
      hardenLocalPrivacy: vi.fn(async () => ({
        appliedSteps: ["Wiped previous plaintext LM Studio server logs."],
        remainingIssues: [],
        report: hardenedReport,
      })),
    };

    try {
      await using screen = await render(<SecurityAuditSection />);
      await expect.element(screen.getByText("Mac & Local AI Security Audit")).toBeVisible();
      await expect.element(screen.getByText("Private local chat logs")).toBeVisible();
      await expect.element(screen.getByText("Protected")).toBeVisible();

      // Failing row auto-expands with Why this matters guidance.
      await expect.element(screen.getByText(/Why this matters:/)).toBeVisible();

      // Passing row is also clickable to expand its Guide drawer and open the exact macOS pane.
      await screen.getByText("Mac drive encryption (FileVault)").click();
      await screen.getByRole("button", { name: "Open FileVault Settings" }).click();
      expect(openSystemSettings).toHaveBeenCalledWith("filevault");

      // 1-click Fix Automatically clears the at-risk item.
      await screen.getByRole("button", { name: "Fix Automatically (1)" }).click();
      await expect
        .element(screen.getByText("All local AI, M3 isolation, and macOS checks are protected."))
        .toBeVisible();
    } finally {
      if (prevBridge === undefined) {
        delete (window as { desktopBridge?: unknown }).desktopBridge;
      } else {
        window.desktopBridge = prevBridge;
      }
    }
  });
});
