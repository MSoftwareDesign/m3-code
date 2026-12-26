import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";

import { applyLocalPrivacyHardening, inspectLocalPrivacySecurity } from "./securityAudit.ts";

describe("Local Security Audit & Privacy Hardening", () => {
  it("detects plaintext LM Studio logging, world-readable permissions, and auto-hardens cleanly", async () => {
    const fakeHome = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "m3-sec-audit-"));
    try {
      const lmDir = NodePath.join(fakeHome, ".lmstudio");
      const internalDir = NodePath.join(lmDir, ".internal");
      const logsDir = NodePath.join(lmDir, "server-logs", "2026-12");
      const modelsDir = NodePath.join(lmDir, "models", "safe-model");
      await NodeFSP.mkdir(internalDir, { recursive: true });
      await NodeFSP.mkdir(logsDir, { recursive: true });
      await NodeFSP.mkdir(modelsDir, { recursive: true });

      const m3UserdataDir = NodePath.join(fakeHome, ".m3-code", "userdata");
      const m3SecretsDir = NodePath.join(m3UserdataDir, "secrets");
      await NodeFSP.mkdir(m3SecretsDir, { recursive: true });
      await NodeFSP.chmod(m3UserdataDir, 0o755);
      await NodeFSP.writeFile(
        NodePath.join(m3UserdataDir, "desktop-settings.json"),
        JSON.stringify({ serverExposureMode: "network-accessible" }),
      );

      // Simulate insecure defaults
      await NodeFSP.chmod(lmDir, 0o755);
      await NodeFSP.writeFile(
        NodePath.join(internalDir, "http-server-config.json"),
        JSON.stringify({
          logSensitiveData: true,
          verbose: true,
          serveOnLocalNetwork: true,
          cors: true,
        }),
      );
      await NodeFSP.writeFile(
        NodePath.join(lmDir, "settings.json"),
        JSON.stringify({ allowDevelopmentPlugins: true }),
      );
      await NodeFSP.writeFile(NodePath.join(logsDir, "2026-12-24.log"), "sensitive finance prompt");
      await NodeFSP.writeFile(NodePath.join(modelsDir, "weights.safetensors"), "safe-tensors");

      const before = await inspectLocalPrivacySecurity(fakeHome);
      assert.equal(before.totalCount, 13);
      assert.equal(before.readyForPrivacyMode, false);
      const logCheckBefore = before.checks.find((c) => c.id === "lmstudio-logging");
      const loopbackCheckBefore = before.checks.find((c) => c.id === "lmstudio-loopback-only");
      const permsCheckBefore = before.checks.find((c) => c.id === "lmstudio-permissions");
      const m3PermsBefore = before.checks.find((c) => c.id === "m3-userdata-permissions");
      const m3ExposureBefore = before.checks.find((c) => c.id === "m3-server-exposure");
      assert.equal(logCheckBefore?.status, "fail");
      assert.equal(loopbackCheckBefore?.status, "fail");
      assert.equal(permsCheckBefore?.status, "fail");
      assert.equal(m3PermsBefore?.status, "fail");
      assert.equal(m3ExposureBefore?.status, "warn");

      // Run 1-click Auto-Harden
      const hardened = await applyLocalPrivacyHardening(fakeHome);
      assert.isAtLeast(hardened.appliedSteps.length, 4);
      assert.equal(hardened.remainingIssues.length, 0);
      assert.equal(hardened.report.readyForPrivacyMode, true);
      assert.equal(hardened.report.checks.find((c) => c.id === "lmstudio-logging")?.status, "pass");
      assert.equal(
        hardened.report.checks.find((c) => c.id === "lmstudio-loopback-only")?.status,
        "pass",
      );
      assert.equal(
        hardened.report.checks.find((c) => c.id === "lmstudio-permissions")?.status,
        "pass",
      );
      assert.equal(
        hardened.report.checks.find((c) => c.id === "lmstudio-dev-plugins")?.status,
        "pass",
      );
      assert.equal(
        hardened.report.checks.find((c) => c.id === "model-weights-safe")?.status,
        "pass",
      );
      assert.equal(
        hardened.report.checks.find((c) => c.id === "m3-userdata-permissions")?.status,
        "pass",
      );
      assert.equal(
        hardened.report.checks.find((c) => c.id === "m3-ephemeral-storage")?.status,
        "pass",
      );
    } finally {
      await NodeFSP.rm(fakeHome, { recursive: true, force: true });
    }
  });

  it("passes when LM Studio server-logs only contain redacted diagnostic metadata", async () => {
    const fakeHome = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "m3-sec-audit-meta-"));
    try {
      const lmDir = NodePath.join(fakeHome, ".lmstudio");
      const internalDir = NodePath.join(lmDir, ".internal");
      const logsDir = NodePath.join(lmDir, "server-logs", "2026-12");
      await NodeFSP.mkdir(internalDir, { recursive: true });
      await NodeFSP.mkdir(logsDir, { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(internalDir, "http-server-config.json"),
        JSON.stringify({ logSensitiveData: false, verbose: false }),
      );
      await NodeFSP.writeFile(
        NodePath.join(logsDir, "2026-12-26.1.log"),
        "[2026-12-26 12:52:56][DEBUG] Received request: POST to /api/v1/models/unload with body [Sensitive]\n",
      );

      const report = await inspectLocalPrivacySecurity(fakeHome);
      const logCheck = report.checks.find((c) => c.id === "lmstudio-logging");
      assert.equal(logCheck?.status, "pass");
      assert.include(logCheck?.summary ?? "", "redacted metadata");

      // Adding unredacted prompt content should trigger fail
      await NodeFSP.writeFile(
        NodePath.join(logsDir, "2026-12-26.2.log"),
        '{"messages":[{"role":"user","content":"secret"}]}',
      );
      const afterLeak = await inspectLocalPrivacySecurity(fakeHome);
      assert.equal(afterLeak.checks.find((c) => c.id === "lmstudio-logging")?.status, "fail");
    } finally {
      await NodeFSP.rm(fakeHome, { recursive: true, force: true });
    }
  });
});
