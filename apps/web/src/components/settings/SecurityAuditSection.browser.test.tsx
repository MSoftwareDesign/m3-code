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

    const prevBridge = window.desktopBridge;
    window.desktopBridge = {
      ...(prevBridge ?? ({} as never)),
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
      await expect.element(screen.getByText("Zero LM Studio prompt logging")).toBeVisible();
      await expect.element(screen.getByText("Protected")).toBeVisible();

      // Failing row auto-expands with Why this matters guidance.
      await expect.element(screen.getByText(/Why this matters:/)).toBeVisible();

      // Passing row is also clickable to expand its Guide drawer.
      await screen.getByText("macOS FileVault disk encryption").click();
      await expect.element(screen.getByText("Open FileVault Settings")).toBeVisible();

      // 1-click Fix Automatically upgrades posture to Strong Security.
      await screen.getByRole("button", { name: "Fix Automatically (1)" }).click();
      await expect.element(screen.getByText("Strong Security")).toBeVisible();
    } finally {
      if (prevBridge === undefined) {
        delete (window as { desktopBridge?: unknown }).desktopBridge;
      } else {
        window.desktopBridge = prevBridge;
      }
    }
  });
});
