import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import {
  closePrivacyIncognito,
  openPrivacyIncognito,
  PrivacyIncognitoHost,
} from "./PrivacyIncognitoHost";

describe("PrivacyIncognitoHost", () => {
  it("renders ultra-dark incognito modal, displays security audit, auto-hardens, and wipes on close", async () => {
    const initialReport = {
      checkedAt: new Date().toISOString(),
      passedCount: 6,
      totalCount: 8,
      readyForPrivacyMode: false,
      checks: [
        {
          id: "lmstudio-logging",
          title: "Zero LM Studio prompt logging",
          status: "fail" as const,
          summary: "LM Studio is logging prompts in plaintext.",
          remediation: 'Click "Auto-harden LM Studio"',
          autoFixable: true,
        },
        {
          id: "macos-filevault",
          title: "macOS FileVault disk encryption",
          status: "pass" as const,
          summary: "FileVault is On.",
          autoFixable: false,
        },
      ],
    };
    const hardenedReport = {
      ...initialReport,
      passedCount: 8,
      readyForPrivacyMode: true,
      checks: initialReport.checks.map((c) => ({ ...c, status: "pass" as const })),
    };

    const prevBridge = window.desktopBridge;
    window.desktopBridge = {
      ...(prevBridge ?? ({} as never)),
      runLocalSecurityAudit: vi.fn(async () => initialReport),
      hardenLocalPrivacy: vi.fn(async () => ({
        appliedSteps: ["Disabled plaintext prompt logging."],
        remainingIssues: [],
        report: hardenedReport,
      })),
    };

    try {
      openPrivacyIncognito("chat");
      await using screen = await render(<PrivacyIncognitoHost />);
      await expect.element(screen.getByText("Private Incognito Mode")).toBeVisible();
      await expect.element(screen.getByText("Local-Only · Zero Disk Logging")).toBeVisible();
      await expect.element(screen.getByText("6/8 Passing")).toBeVisible();

      await screen.getByRole("button", { name: "Auto-Harden Now" }).click();
      await expect.element(screen.getByText("8/8 Passing")).toBeVisible();

      await screen.getByRole("button", { name: "Security Audit" }).click();
      await expect.element(screen.getByText("Zero LM Studio prompt logging")).toBeVisible();
      await expect.element(screen.getByText("Local AI Runtime (LM Studio)")).toBeVisible();
      await expect.element(screen.getByText("macOS System Hardening")).toBeVisible();

      await screen.getByRole("button", { name: "Wipe and close Private Mode" }).click();
      expect(document.querySelector('[data-testid="privacy-incognito-modal"]')).toBeNull();
    } finally {
      closePrivacyIncognito();
      if (prevBridge === undefined) delete (window as { desktopBridge?: unknown }).desktopBridge; else window.desktopBridge = prevBridge;
    }
  });
});
