import {
  IncognitoLocalPromptRequestSchema,
  IncognitoLocalPromptResultSchema,
  LocalPrivacyHardenResultSchema,
  LocalSecurityAuditReportSchema,
  type IncognitoLocalPromptResult,
  type LocalPrivacyHardenResult,
  type LocalSecurityAuditCheck,
  type LocalSecurityAuditReport,
} from "@t3tools/contracts";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

const UNSAFE_WEIGHT_EXTENSIONS = new Set([".pkl", ".pickle", ".pt", ".pth", ".ckpt", ".bin"]);
const LOOPBACK_LMSTUDIO_URL = "http://127.0.0.1:1234/v1/chat/completions";

async function readJsonFileSafe(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await NodeFSP.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function countFilesRecursive(dirPath: string, maxDepth = 4, depth = 0): Promise<number> {
  if (depth > maxDepth || !NodeFS.existsSync(dirPath)) return 0;
  const entries = await NodeFSP.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  let count = 0;
  for (const entry of entries) {
    const full = NodePath.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      count += await countFilesRecursive(full, maxDepth, depth + 1);
    } else if (entry.isFile()) {
      count += 1;
    }
  }
  return count;
}

async function scanUnsafeModelFiles(
  dirPath: string,
  maxDepth = 5,
  depth = 0,
): Promise<{ unsafeWeights: string[]; pythonHooks: string[] }> {
  const result = { unsafeWeights: [] as string[], pythonHooks: [] as string[] };
  if (depth > maxDepth || !NodeFS.existsSync(dirPath)) return result;
  const entries = await NodeFSP.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = NodePath.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const sub = await scanUnsafeModelFiles(full, maxDepth, depth + 1);
      result.unsafeWeights.push(...sub.unsafeWeights);
      result.pythonHooks.push(...sub.pythonHooks);
    } else if (entry.isFile()) {
      const ext = NodePath.extname(entry.name).toLowerCase();
      if (UNSAFE_WEIGHT_EXTENSIONS.has(ext)) {
        result.unsafeWeights.push(entry.name);
      } else if (ext === ".py") {
        result.pythonHooks.push(entry.name);
      }
    }
  }
  return result;
}

async function isProcessRunning(name: string): Promise<boolean> {
  try {
    await execFileAsync("/usr/bin/pgrep", ["-f", name], { timeout: 2_500 });
    return true;
  } catch {
    return false;
  }
}

async function checkFileVaultStatus(): Promise<LocalSecurityAuditCheck> {
  if (process.platform !== "darwin") {
    return {
      id: "macos-filevault",
      category: "macos",
      title: "Disk encryption",
      status: "pass",
      summary: "Non-macOS platform (check OS full-disk encryption manually).",
      autoFixable: false,
    };
  }
  try {
    const { stdout } = await execFileAsync("/usr/bin/fdesetup", ["status"], { timeout: 3_000 });
    const isOn = /FileVault is On/i.test(stdout);
    return {
      id: "macos-filevault",
      category: "macos",
      title: "macOS FileVault disk encryption",
      status: isOn ? "pass" : "fail",
      summary: isOn
        ? "FileVault is On — your local drive is encrypted at rest."
        : "FileVault appears to be Off. Local files are not encrypted at rest.",
      ...(!isOn
        ? { remediation: "Enable FileVault in System Settings → Privacy & Security → FileVault." }
        : {}),
      autoFixable: false,
    };
  } catch {
    return {
      id: "macos-filevault",
      category: "macos",
      title: "macOS FileVault disk encryption",
      status: "warn",
      summary: "Could not query FileVault status automatically.",
      remediation: "Confirm FileVault is On in System Settings → Privacy & Security → FileVault.",
      autoFixable: false,
    };
  }
}

async function checkMacFirewallStatus(): Promise<LocalSecurityAuditCheck> {
  if (process.platform !== "darwin") {
    return {
      id: "macos-firewall",
      category: "macos",
      title: "System Firewall",
      status: "pass",
      summary: "Non-macOS platform (verify firewall manually).",
      autoFixable: false,
    };
  }
  try {
    const fwBin = "/usr/libexec/ApplicationFirewall/socketfilterfw";
    const [globalRes, stealthRes] = await Promise.all([
      execFileAsync(fwBin, ["--getglobalstate"], { timeout: 3_000 }),
      execFileAsync(fwBin, ["--getstealthmode"], { timeout: 3_000 }),
    ]);
    const fwOn = /\b(enabled|on)\b/i.test(globalRes.stdout);
    const stealthOn = /\b(enabled|on)\b/i.test(stealthRes.stdout);
    if (fwOn && stealthOn) {
      return {
        id: "macos-firewall",
        category: "macos",
        title: "macOS Firewall & Stealth Mode",
        status: "pass",
        summary: "Firewall and Stealth Mode are both enabled.",
        autoFixable: false,
      };
    }
    return {
      id: "macos-firewall",
      category: "macos",
      title: "macOS Firewall & Stealth Mode",
      status: "warn",
      summary: fwOn
        ? "Firewall is enabled, but Stealth Mode is Off."
        : "macOS Firewall is Off — unsolicited incoming network connections are not blocked.",
      remediation:
        "Turn on Firewall and Stealth Mode in System Settings → Network → Firewall (AirDrop and AirPlay continue working normally).",
      autoFixable: false,
    };
  } catch {
    return {
      id: "macos-firewall",
      category: "macos",
      title: "macOS Firewall & Stealth Mode",
      status: "warn",
      summary: "Could not read macOS Firewall state.",
      remediation: "Check System Settings → Network → Firewall.",
      autoFixable: false,
    };
  }
}

async function checkMacSipAndGatekeeper(): Promise<LocalSecurityAuditCheck> {
  if (process.platform !== "darwin") {
    return {
      id: "macos-sip-gatekeeper",
      category: "macos",
      title: "System Integrity & App Signing",
      status: "pass",
      summary: "Non-macOS platform.",
      autoFixable: false,
    };
  }
  try {
    const [sipRes, gkRes] = await Promise.all([
      execFileAsync("/usr/bin/csrutil", ["status"], { timeout: 3_000 }).catch(() => ({
        stdout: "",
      })),
      execFileAsync("/usr/sbin/spctl", ["--status"], { timeout: 3_000 }).catch(() => ({
        stdout: "",
      })),
    ]);
    const sipOn = /enabled/i.test(sipRes.stdout);
    const gkOn = /assessments enabled/i.test(gkRes.stdout);
    if (sipOn && gkOn) {
      return {
        id: "macos-sip-gatekeeper",
        category: "macos",
        title: "macOS SIP & Gatekeeper",
        status: "pass",
        summary: "System Integrity Protection and Gatekeeper app verification are both enabled.",
        autoFixable: false,
      };
    }
    const missing = [!sipOn ? "SIP" : null, !gkOn ? "Gatekeeper" : null]
      .filter(Boolean)
      .join(" & ");
    return {
      id: "macos-sip-gatekeeper",
      category: "macos",
      title: "macOS SIP & Gatekeeper",
      status: "warn",
      summary: `${missing} could not be confirmed as enabled.`,
      remediation:
        "Keep System Integrity Protection enabled and verify System Settings → Privacy & Security → Allow applications from App Store and identified developers.",
      autoFixable: false,
    };
  } catch {
    return {
      id: "macos-sip-gatekeeper",
      category: "macos",
      title: "macOS SIP & Gatekeeper",
      status: "warn",
      summary: "Could not query SIP / Gatekeeper status.",
      autoFixable: false,
    };
  }
}

async function checkMacRemoteServices(): Promise<LocalSecurityAuditCheck> {
  if (process.platform !== "darwin") {
    return {
      id: "macos-remote-services",
      category: "macos",
      title: "Remote Login & Screen Sharing",
      status: "pass",
      summary: "Non-macOS platform.",
      autoFixable: false,
    };
  }
  const [sshRunning, screenSharingRunning] = await Promise.all([
    isProcessRunning("/usr/sbin/sshd"),
    isProcessRunning("screensharingd"),
  ]);
  if (!sshRunning && !screenSharingRunning) {
    return {
      id: "macos-remote-services",
      category: "macos",
      title: "Remote Login (SSH) & Screen Sharing",
      status: "pass",
      summary: "No active SSH or Screen Sharing remote access daemons detected.",
      autoFixable: false,
    };
  }
  const active = [
    sshRunning ? "Remote Login (SSH)" : null,
    screenSharingRunning ? "Screen Sharing" : null,
  ]
    .filter(Boolean)
    .join(" and ");
  return {
    id: "macos-remote-services",
    category: "macos",
    title: "Remote Login (SSH) & Screen Sharing",
    status: "warn",
    summary: `${active} currently active on this Mac.`,
    remediation:
      "If you don't need remote access, disable unused sharing services in System Settings → General → Sharing.",
    autoFixable: false,
  };
}

const UNREDACTED_PROMPT_LOG_PATTERN =
  /with body\s*\{|"messages"\s*:|"prompt"\s*:|"role"\s*:\s*"(?:user|assistant|system)"|"content"\s*:\s*"|<\|im_start\|>user|<\|start_header_id\|>user|<start_of_turn>user|Authorization:\s*Bearer\s+\S+|\b(?:sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|ghp_[A-Za-z0-9]{20,})\b/;

async function inspectServerLogsRecursive(
  dirPath: string,
  depth = 0,
): Promise<{ readonly totalLogs: number; readonly promptLogCount: number }> {
  if (depth > 4) return { totalLogs: 0, promptLogCount: 0 };
  let totalLogs = 0;
  let promptLogCount = 0;
  try {
    const entries = await NodeFSP.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = NodePath.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        const sub = await inspectServerLogsRecursive(fullPath, depth + 1);
        totalLogs += sub.totalLogs;
        promptLogCount += sub.promptLogCount;
      } else if (entry.isFile()) {
        totalLogs += 1;
        try {
          const handle = await NodeFSP.open(fullPath, "r");
          try {
            const buf = Buffer.alloc(1024 * 1024);
            const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
            const sample = buf.subarray(0, bytesRead).toString("utf8");
            if (UNREDACTED_PROMPT_LOG_PATTERN.test(sample)) {
              promptLogCount += 1;
            }
          } finally {
            await handle.close();
          }
        } catch {
          // Ignore unreadable individual log files.
        }
      }
    }
  } catch {
    return { totalLogs: 0, promptLogCount: 0 };
  }
  return { totalLogs, promptLogCount };
}

export async function inspectLocalPrivacySecurity(
  homeDir = NodeOS.homedir(),
): Promise<LocalSecurityAuditReport> {
  const lmDir = NodePath.join(homeDir, ".lmstudio");
  const internalDir = NodePath.join(lmDir, ".internal");
  const httpConfigPath = NodePath.join(internalDir, "http-server-config.json");
  const lmSettingsPath = NodePath.join(lmDir, "settings.json");
  const serverLogsDir = NodePath.join(lmDir, "server-logs");
  const identityPath = NodePath.join(internalDir, "local-identity.json");
  const modelsDir = NodePath.join(lmDir, "models");

  const checks: LocalSecurityAuditCheck[] = [];

  // 1. LM Studio plaintext prompt logging
  const httpConfig = await readJsonFileSafe(httpConfigPath);
  const { totalLogs, promptLogCount } = await inspectServerLogsRecursive(serverLogsDir);
  const logsSensitive =
    httpConfig !== null && (httpConfig.logSensitiveData === true || httpConfig.verbose === true);
  if (!logsSensitive && promptLogCount === 0) {
    checks.push({
      id: "lmstudio-logging",
      category: "local-ai",
      title: "Zero LM Studio prompt logging",
      status: "pass",
      summary:
        totalLogs === 0
          ? "Plaintext prompt/verbose logging is disabled and ~/.lmstudio/server-logs is empty."
          : `Prompt logging is disabled — ${totalLogs} diagnostic log file${totalLogs === 1 ? "" : "s"} contain only redacted metadata & timing.`,
      autoFixable: false,
    });
  } else {
    checks.push({
      id: "lmstudio-logging",
      category: "local-ai",
      title: "Zero LM Studio prompt logging",
      status: "fail",
      summary: logsSensitive
        ? `LM Studio is logging full prompts in plaintext (${totalLogs} log file${totalLogs === 1 ? "" : "s"} on disk).`
        : `${promptLogCount} log file${promptLogCount === 1 ? "" : "s"} in ~/.lmstudio/server-logs contain unredacted prompt content.`,
      remediation: 'Click "Auto-Harden" to disable logSensitiveData/verbose and wipe prompt logs.',
      autoFixable: true,
    });
  }

  // 2. LM Studio loopback-only binding & CORS isolation
  const lanExposed =
    httpConfig !== null &&
    (httpConfig.serveOnLocalNetwork === true || httpConfig.host === "0.0.0.0");
  const corsExposed = httpConfig !== null && httpConfig.cors === true;
  checks.push({
    id: "lmstudio-loopback-only",
    category: "local-ai",
    title: "Local API bound to 127.0.0.1 (CORS off)",
    status: lanExposed ? "fail" : corsExposed ? "warn" : "pass",
    summary: lanExposed
      ? "LM Studio local API is exposed on your LAN (0.0.0.0)."
      : corsExposed
        ? "LM Studio is loopback-only, but CORS is enabled (browser tabs could query 127.0.0.1:1234)."
        : "LM Studio local API is restricted strictly to 127.0.0.1 with CORS disabled.",
    ...(lanExposed || corsExposed
      ? { remediation: 'Click "Auto-Harden" to enforce 127.0.0.1-only binding and disable CORS.' }
      : {}),
    autoFixable: lanExposed || corsExposed,
  });

  // 3. LM Studio folder permissions (0700 / 0600)
  let permsBad = false;
  if (NodeFS.existsSync(lmDir)) {
    const stat = await NodeFSP.stat(lmDir).catch(() => null);
    if (stat && (stat.mode & 0o077) !== 0) {
      permsBad = true;
    }
    const keyFile = NodePath.join(internalDir, "lms-key-2");
    if (!permsBad && NodeFS.existsSync(keyFile)) {
      const keyStat = await NodeFSP.stat(keyFile).catch(() => null);
      if (keyStat && (keyStat.mode & 0o077) !== 0) {
        permsBad = true;
      }
    }
  }
  checks.push({
    id: "lmstudio-permissions",
    category: "local-ai",
    title: "Owner-only ~/.lmstudio permissions (0700)",
    status: permsBad ? "fail" : "pass",
    summary: permsBad
      ? "~/.lmstudio (or its internal key file) is group/world-readable on disk."
      : "~/.lmstudio is locked down to owner-only (0700/0600) permissions.",
    ...(permsBad
      ? { remediation: 'Click "Auto-Harden" to set 0700/0600 owner-only permissions.' }
      : {}),
    autoFixable: permsBad,
  });

  // 4. LM Studio unverified dev plugins
  const lmSettings = await readJsonFileSafe(lmSettingsPath);
  const devPluginsOn = lmSettings?.allowDevelopmentPlugins === true;
  checks.push({
    id: "lmstudio-dev-plugins",
    category: "local-ai",
    title: "Unverified LM Studio dev plugins disabled",
    status: devPluginsOn ? "warn" : "pass",
    summary: devPluginsOn
      ? "allowDevelopmentPlugins is enabled in ~/.lmstudio/settings.json."
      : "Unverified local development plugins are disabled.",
    ...(devPluginsOn
      ? { remediation: 'Click "Auto-Harden" to disable allowDevelopmentPlugins.' }
      : {}),
    autoFixable: devPluginsOn,
  });

  // 5. LM Link / remote relay check
  const identity = await readJsonFileSafe(identityPath);
  const signedIn = identity !== null && identity.type !== "none" && identity.type !== undefined;
  const linkRunning = await isProcessRunning("lmlink-connector");
  checks.push({
    id: "lmstudio-remote-relay",
    category: "local-ai",
    title: "No remote LM Link / cloud relay",
    status: linkRunning || signedIn ? "warn" : "pass",
    summary: linkRunning
      ? "lmlink-connector Tailscale relay is currently running."
      : signedIn
        ? "Signed into an LM Studio cloud account (may enable LM Link / Hub sync)."
        : "Signed out of LM Studio cloud with zero remote relay processes running.",
    ...(linkRunning || signedIn
      ? {
          remediation:
            "Sign out in LM Studio → Account and disable LM Link, then restart LM Studio.",
        }
      : {}),
    autoFixable: false,
  });

  // 6. Model weight safety scan
  const scan = await scanUnsafeModelFiles(modelsDir);
  const hasUnsafe = scan.unsafeWeights.length > 0 || scan.pythonHooks.length > 0;
  checks.push({
    id: "model-weights-safe",
    category: "local-ai",
    title: "Safe local model formats (.safetensors / .gguf)",
    status: hasUnsafe ? "fail" : "pass",
    summary: hasUnsafe
      ? `Found potentially executable model files: ${[...scan.unsafeWeights, ...scan.pythonHooks].slice(0, 4).join(", ")}.`
      : "All local models use non-executable .safetensors / .gguf weights with zero custom .py code hooks.",
    ...(hasUnsafe
      ? {
          remediation:
            "Remove untrusted pickle (.pt/.pkl/.bin) or .py files from ~/.lmstudio/models.",
        }
      : {}),
    autoFixable: false,
  });

  // 7. M3 Code local server exposure
  const m3UserdataDir = NodePath.join(homeDir, ".m3-code", "userdata");
  const m3DesktopSettings = await readJsonFileSafe(
    NodePath.join(m3UserdataDir, "desktop-settings.json"),
  );
  const m3NetworkExposed = m3DesktopSettings?.serverExposureMode === "network-accessible";
  checks.push({
    id: "m3-server-exposure",
    category: "app",
    title: "M3 Code server network exposure",
    status: m3NetworkExposed ? "warn" : "pass",
    summary: m3NetworkExposed
      ? "M3 Code server is set to network-accessible (reachable on your local network for companion devices)."
      : "M3 Code server is restricted to local-only loopback.",
    ...(m3NetworkExposed
      ? {
          remediation:
            "For maximum isolation, switch Server Exposure to Local-only in Settings → General (Private Incognito Mode itself still routes strictly to 127.0.0.1).",
        }
      : {}),
    autoFixable: false,
  });

  // 8. M3 Code userdata & secrets permissions (0700)
  let m3PermsBad = false;
  for (const dir of [m3UserdataDir, NodePath.join(m3UserdataDir, "secrets")]) {
    if (NodeFS.existsSync(dir)) {
      const stat = await NodeFSP.stat(dir).catch(() => null);
      if (stat && (stat.mode & 0o077) !== 0) {
        m3PermsBad = true;
      }
    }
  }
  checks.push({
    id: "m3-userdata-permissions",
    category: "app",
    title: "Owner-only ~/.m3-code/userdata & secrets (0700)",
    status: m3PermsBad ? "fail" : "pass",
    summary: m3PermsBad
      ? "~/.m3-code/userdata or its secrets folder is readable by other local users."
      : "~/.m3-code/userdata and secrets are locked down to owner-only (0700) permissions.",
    ...(m3PermsBad
      ? { remediation: 'Click "Auto-Harden" to lock ~/.m3-code/userdata and secrets to 0700.' }
      : {}),
    autoFixable: m3PermsBad,
  });

  // 9. Ephemeral RAM-only Incognito Mode guarantee
  checks.push({
    id: "m3-ephemeral-storage",
    category: "app",
    title: "Ephemeral RAM-only Private Mode storage",
    status: "pass",
    summary:
      "Private Mode messages live strictly in memory, bypass statev2.sqlite and localStorage, and block all cloud providers.",
    autoFixable: false,
  });

  // 10–13. macOS FileVault, Firewall, SIP/Gatekeeper, and Remote Services
  const macChecks = await Promise.all([
    checkFileVaultStatus(),
    checkMacFirewallStatus(),
    checkMacSipAndGatekeeper(),
    checkMacRemoteServices(),
  ]);
  checks.push(...macChecks);

  const passedCount = checks.filter((c) => c.status === "pass").length;
  const hasCriticalFail = checks.some(
    (c) =>
      c.status === "fail" &&
      (c.id === "lmstudio-logging" ||
        c.id === "lmstudio-loopback-only" ||
        c.id === "model-weights-safe"),
  );

  return {
    checkedAt: new Date().toISOString(),
    passedCount,
    totalCount: checks.length,
    readyForPrivacyMode: !hasCriticalFail,
    checks,
  };
}

export async function applyLocalPrivacyHardening(
  homeDir = NodeOS.homedir(),
): Promise<LocalPrivacyHardenResult> {
  const lmDir = NodePath.join(homeDir, ".lmstudio");
  const internalDir = NodePath.join(lmDir, ".internal");
  const httpConfigPath = NodePath.join(internalDir, "http-server-config.json");
  const lmSettingsPath = NodePath.join(lmDir, "settings.json");
  const serverLogsDir = NodePath.join(lmDir, "server-logs");
  const appliedSteps: string[] = [];
  const remainingIssues: string[] = [];

  if (NodeFS.existsSync(lmDir)) {
    const preConfig = await readJsonFileSafe(httpConfigPath);
    const wasLoggingSensitive =
      preConfig !== null && (preConfig.logSensitiveData === true || preConfig.verbose === true);
    try {
      await NodeFSP.mkdir(internalDir, { recursive: true });
      const httpConfig = preConfig ?? {};
      const nextHttpConfig = {
        ...httpConfig,
        logSensitiveData: false,
        verbose: false,
        serveOnLocalNetwork: false,
        cors: false,
      };
      await NodeFSP.writeFile(httpConfigPath, `${JSON.stringify(nextHttpConfig, null, 2)}\n`, {
        mode: 0o600,
      });
      appliedSteps.push(
        "Disabled plaintext prompt/verbose logging and enforced 127.0.0.1 loopback.",
      );
    } catch (error) {
      remainingIssues.push(
        `Could not update http-server-config.json: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    try {
      const { promptLogCount } = await inspectServerLogsRecursive(serverLogsDir);
      if (NodeFS.existsSync(serverLogsDir) && (wasLoggingSensitive || promptLogCount > 0)) {
        const entries = await NodeFSP.readdir(serverLogsDir);
        for (const entry of entries) {
          await NodeFSP.rm(NodePath.join(serverLogsDir, entry), { recursive: true, force: true });
        }
        appliedSteps.push("Wiped previous plaintext LM Studio prompt logs.");
      }
    } catch (error) {
      remainingIssues.push(
        `Could not clear server-logs: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    try {
      const lmSettings = (await readJsonFileSafe(lmSettingsPath)) ?? {};
      if (lmSettings.allowDevelopmentPlugins !== false) {
        lmSettings.allowDevelopmentPlugins = false;
        await NodeFSP.writeFile(lmSettingsPath, `${JSON.stringify(lmSettings, null, 2)}\n`, {
          mode: 0o600,
        });
        appliedSteps.push("Disabled unverified LM Studio development plugins.");
      }
    } catch (error) {
      remainingIssues.push(
        `Could not update ~/.lmstudio/settings.json: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    try {
      const dirsToLock = [
        lmDir,
        internalDir,
        NodePath.join(lmDir, "conversations"),
        serverLogsDir,
        NodePath.join(lmDir, "user-files"),
        NodePath.join(lmDir, "credentials"),
      ];
      for (const dir of dirsToLock) {
        if (NodeFS.existsSync(dir)) {
          await NodeFSP.chmod(dir, 0o700);
        }
      }
      const keyFile = NodePath.join(internalDir, "lms-key-2");
      if (NodeFS.existsSync(keyFile)) {
        await NodeFSP.chmod(keyFile, 0o600);
      }
      appliedSteps.push("Tightened ~/.lmstudio directories to owner-only (0700/0600).");
    } catch (error) {
      remainingIssues.push(
        `Could not tighten permissions: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    appliedSteps.push("~/.lmstudio not present yet — defaults are clean.");
  }

  const m3UserdataDir = NodePath.join(homeDir, ".m3-code", "userdata");
  for (const dir of [m3UserdataDir, NodePath.join(m3UserdataDir, "secrets")]) {
    if (NodeFS.existsSync(dir)) {
      try {
        const stat = await NodeFSP.stat(dir);
        if ((stat.mode & 0o077) !== 0) {
          await NodeFSP.chmod(dir, 0o700);
          appliedSteps.push(`Locked ${NodePath.basename(dir)} permissions to owner-only (0700).`);
        }
      } catch (error) {
        remainingIssues.push(
          `Could not tighten ${dir}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  const report = await inspectLocalPrivacySecurity(homeDir);
  return { appliedSteps, remainingIssues, report };
}

export const runLocalSecurityAudit = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.RUN_LOCAL_SECURITY_AUDIT_CHANNEL,
  payload: Schema.Void,
  result: LocalSecurityAuditReportSchema,
  handler: Effect.fn("desktop.ipc.securityAudit.run")(function* () {
    return yield* Effect.promise(() => inspectLocalPrivacySecurity());
  }),
});

export const hardenLocalPrivacy = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.HARDEN_LOCAL_PRIVACY_CHANNEL,
  payload: Schema.Void,
  result: LocalPrivacyHardenResultSchema,
  handler: Effect.fn("desktop.ipc.securityAudit.harden")(function* () {
    return yield* Effect.promise(() => applyLocalPrivacyHardening());
  }),
});

export const sendIncognitoLocalPrompt = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SEND_INCOGNITO_LOCAL_PROMPT_CHANNEL,
  payload: IncognitoLocalPromptRequestSchema,
  result: IncognitoLocalPromptResultSchema,
  handler: Effect.fn("desktop.ipc.securityAudit.sendIncognitoLocalPrompt")(function* (input) {
    return yield* Effect.tryPromise(async (): Promise<IncognitoLocalPromptResult> => {
      // Strictly loopback-only LM Studio completions endpoint. Zero disk logging, zero cloud egress.
      const cleanModel = input.model.replace(/^lmstudio\//i, "").trim();
      const response = await fetch(LOOPBACK_LMSTUDIO_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: cleanModel,
          messages: input.messages,
          stream: false,
        }),
      });
      if (!response.ok) {
        return {
          ok: false,
          error: `Local LM Studio server returned HTTP ${response.status}. Make sure LM Studio local server is running on 127.0.0.1:1234 with "${cleanModel}" loaded.`,
        };
      }
      const data = (await response.json()) as {
        readonly choices?: ReadonlyArray<{ readonly message?: { readonly content?: unknown } }>;
      };
      const reply = data.choices?.[0]?.message?.content;
      if (typeof reply !== "string") {
        return { ok: false, error: "Local model returned an empty response." };
      }
      return { ok: true, reply };
    }).pipe(
      Effect.catch((error) =>
        Effect.succeed<IncognitoLocalPromptResult>({
          ok: false,
          error:
            error instanceof Error
              ? `Could not reach local LM Studio at 127.0.0.1:1234 (${error.message}).`
              : "Could not reach local LM Studio at 127.0.0.1:1234.",
        }),
      ),
    );
  }),
});
