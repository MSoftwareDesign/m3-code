import { turnItemOutputImages } from "@t3tools/client-runtime/work-log/item-detail";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { dynamicToolSurface } from "@t3tools/shared/toolActivity";

const PEEKABOO_CLI_ACTION_PATTERN =
  /(?:^|[\s/"';&|])(?:peekaboo|\$PEEKABOO)["']?\s+(?:see|click|type|scroll|drag|press|hotkey|move|window|app|capture|inspect_ui|menu|select_text|set_value|dialog|dock|space)\b/i;

export function isPeekabooCommand(command: string | null | undefined): boolean {
  if (typeof command !== "string" || command.length === 0) return false;
  return PEEKABOO_CLI_ACTION_PATTERN.test(command);
}

export function isComputerObservationItem(item: ThreadStructureVisibleTurnItem["item"]): boolean {
  if (item.type === "dynamic_tool") {
    if (
      item.toolSurface === "computer" ||
      item.toolSource?.kind === "computer" ||
      dynamicToolSurface(item.toolName, item.input) === "computer"
    ) {
      return true;
    }
    const name = item.toolName ?? "";
    const sourceKey = item.toolSource?.key ?? "";
    const sourceName = item.toolSource?.name ?? "";
    return /peekaboo/i.test(name) || /peekaboo/i.test(sourceKey) || /peekaboo/i.test(sourceName);
  }
  if (item.type === "command_execution") {
    const rawInput: unknown = item.input;
    const command =
      typeof rawInput === "string"
        ? rawInput
        : rawInput !== null &&
            typeof rawInput === "object" &&
            "command" in rawInput &&
            typeof (rawInput as { command?: unknown }).command === "string"
          ? (rawInput as { command: string }).command
          : undefined;
    return isPeekabooCommand(command);
  }
  return false;
}

const GENERIC_OBSERVATION_SOURCE_NAMES = new Set([
  "computer use",
  "computer",
  "peekaboo",
  "live screen",
  "screen",
]);

const GENERIC_BUNDLE_SEGMENTS = new Set(["browser", "app", "desktop", "client", "mac", "macos"]);

function humanizeAppToken(raw: string): string {
  const cleaned = raw.trim().replace(/[_-]+/g, " ");
  if (!cleaned) return "";
  const withSpaces = cleaned.includes(" ")
    ? cleaned
    : cleaned.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  return withSpaces
    .split(/\s+/)
    .filter(Boolean)
    .map((word) =>
      /[A-Z]/.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
    )
    .join(" ");
}

function labelFromLiveTarget(target: string | undefined): string | undefined {
  if (!target || target === "__frontmost__") return undefined;
  if (target.startsWith("name:")) {
    const label = humanizeAppToken(target.slice(5));
    return label.length > 0 ? label : undefined;
  }
  const parts = target.split(".").filter(Boolean);
  if (parts.length >= 2) {
    const last = parts.at(-1) ?? "";
    const chosen =
      GENERIC_BUNDLE_SEGMENTS.has(last.toLowerCase()) && parts.length >= 3
        ? (parts.at(-2) ?? last)
        : last;
    const label = humanizeAppToken(chosen);
    return label.length > 0 ? label : undefined;
  }
  const label = humanizeAppToken(target);
  return label.length > 0 ? label : undefined;
}

export function computerObservationLabel(
  item: ThreadStructureVisibleTurnItem["item"],
  fallback: string,
): string {
  if (item.type === "dynamic_tool") {
    const sourceName = item.toolSource?.name?.trim();
    if (sourceName && !GENERIC_OBSERVATION_SOURCE_NAMES.has(sourceName.toLowerCase())) {
      return sourceName;
    }
  }
  const targetLabel = labelFromLiveTarget(observedLiveTarget(item));
  if (targetLabel) return targetLabel;
  if (item.type === "dynamic_tool") {
    const sourceName = item.toolSource?.name;
    if (sourceName) return sourceName;
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Peekaboo is a proper product name.
    if (item.toolName && /peekaboo/i.test(item.toolName)) return "Peekaboo";
  }
  if (item.type === "command_execution") {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Peekaboo is a proper product name.
    return "Peekaboo";
  }
  return fallback;
}

export interface ObservedWindowEntry {
  /** Stable deduplication key across providers (e.g. "app:bambustudio" or "__frontmost__"). */
  readonly key: string;
  /** Live-capture and focus target passed to `desktopBridge.computerWindow`. */
  readonly target: string;
  /** Human-readable app/window label (e.g. "Bambu Studio", "Finder", "Brave"). */
  readonly label: string;
  /** True for whichever window the agent most recently observed. */
  readonly isActive: boolean;
  /** Most recent turn item for this window. */
  readonly item: ThreadStructureVisibleTurnItem;
}

function compactWindowKey(label: string, target: string): string {
  if (target === "__frontmost__") return "__frontmost__";
  const compact = label.toLowerCase().replace(/[^a-z0-9]/g, "");
  return compact.length > 0 ? `app:${compact}` : target.toLowerCase();
}

/**
 * Derive a deterministic, deduplicated list of every window/app the agent has observed
 * during the current turn—identical across Codex Computer Use, Peekaboo MCP, Peekaboo CLI,
 * and any other computer-surface tool.
 *
 * Preserves first-seen order so clickable window pills never jump around as the agent
 * switches back and forth, while `isActive` always marks the window most recently touched.
 */
export function observedWindowEntries(
  observations: readonly ThreadStructureVisibleTurnItem[],
  fallbackLabel: string,
): readonly ObservedWindowEntry[] {
  const hasExplicitApp = observations.some(({ item }) => {
    const target = observedLiveTarget(item);
    return target !== undefined && target !== "__frontmost__";
  });

  const orderedKeys: string[] = [];
  const entriesByKey = new Map<
    string,
    {
      key: string;
      target: string;
      label: string;
      item: ThreadStructureVisibleTurnItem;
    }
  >();
  let activeKey: string | undefined;

  for (const obs of observations) {
    const target = observedLiveTarget(obs.item);
    if (!target) continue;
    // Skip generic follow-up actions (e.g. click/type without --app) once a real app is known
    // so we don't add a spurious "Peekaboo" / "Live Screen" pill alongside actual app windows.
    if (hasExplicitApp && target === "__frontmost__") continue;

    const label = computerObservationLabel(obs.item, fallbackLabel);
    const key = compactWindowKey(label, target);
    activeKey = key;

    const existing = entriesByKey.get(key);
    if (!existing) {
      orderedKeys.push(key);
      entriesByKey.set(key, { key, target, label, item: obs });
    } else {
      // Prefer a bundle ID target over a `name:` target when both refer to the same app.
      const nextTarget =
        !target.startsWith("name:") && target !== "__frontmost__" ? target : existing.target;
      entriesByKey.set(key, {
        key,
        target: nextTarget,
        label:
          GENERIC_OBSERVATION_SOURCE_NAMES.has(existing.label.toLowerCase()) &&
          !GENERIC_OBSERVATION_SOURCE_NAMES.has(label.toLowerCase())
            ? label
            : existing.label,
        item: obs,
      });
    }
  }

  return orderedKeys
    .map((key) => entriesByKey.get(key))
    .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
    .map((entry) => ({
      ...entry,
      isActive: entry.key === activeKey,
    }));
}

export function screenshotCandidates(
  observations: readonly ThreadStructureVisibleTurnItem[],
): readonly ThreadStructureVisibleTurnItem[] {
  return observations
    .filter(
      ({ item }) =>
        item.type === "dynamic_tool" &&
        (item.outputOmitted === true || turnItemOutputImages(item).length > 0),
    )
    .reverse();
}

/** Use a provider-reported bundle ID. Never guess from a tool command or a window title. */
export function observedAppId(item: ThreadStructureVisibleTurnItem["item"]): string | undefined {
  if (item.type !== "dynamic_tool") return undefined;
  for (const icon of [item.toolIcon, item.toolSource?.icon]) {
    if (icon?._tag !== "native-app" || icon.app._tag !== "app-id") continue;
    if (icon.app.appId === "com.msoftwaredesign.m3code" || icon.app.appId === "com.t3tools.t3code")
      continue;
    return icon.app.appId;
  }
  return undefined;
}

const PEEKABOO_CLI_APP_FLAG_PATTERN = /--app(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9._-]+))/i;
const SAFE_APP_NAME_PATTERN = /^[A-Za-z0-9._ -]{1,120}$/u;

function normalizeObservedAppName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_APP_NAME_PATTERN.test(trimmed)) return undefined;
  const lower = trimmed.toLowerCase();
  if (
    lower === "m3 code" ||
    lower === "t3 code" ||
    lower === "com.msoftwaredesign.m3code" ||
    lower === "com.t3tools.t3code"
  ) {
    return undefined;
  }
  if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9._-]+$/u.test(trimmed)) {
    return trimmed;
  }
  return `name:${trimmed}`;
}

/**
 * Resolve a live-capture window target for both Codex Computer Use and Peekaboo
 * (bundle ID, named app via `name:<App>`, or `__frontmost__` for active GUI sessions).
 */
export function observedLiveTarget(
  item: ThreadStructureVisibleTurnItem["item"],
): string | undefined {
  const bundleId = observedAppId(item);
  if (bundleId) return bundleId;

  if (item.type === "dynamic_tool" && item.input && typeof item.input === "object") {
    const record = item.input as Record<string, unknown>;
    const rawAppTarget =
      typeof record.app_target === "string"
        ? record.app_target.trim()
        : typeof record.appTarget === "string"
          ? record.appTarget.trim()
          : undefined;
    const normalizedAppTarget =
      rawAppTarget && !/^(?:screen:\d+|frontmost|pid:\d+)$/i.test(rawAppTarget)
        ? normalizeObservedAppName(rawAppTarget.replace(/^app:/i, ""))
        : undefined;
    const explicit =
      normalizeObservedAppName(record.bundle_id) ??
      normalizeObservedAppName(record.bundleId) ??
      normalizeObservedAppName(record.app) ??
      normalizeObservedAppName(record.app_name) ??
      normalizeObservedAppName(record.appName) ??
      normalizedAppTarget;
    if (explicit) return explicit;
  }

  if (item.type === "command_execution") {
    const rawInput: unknown = item.input;
    const command =
      typeof rawInput === "string"
        ? rawInput
        : rawInput !== null &&
            typeof rawInput === "object" &&
            "command" in rawInput &&
            typeof (rawInput as { command?: unknown }).command === "string"
          ? (rawInput as { command: string }).command
          : undefined;
    if (command) {
      const match = PEEKABOO_CLI_APP_FLAG_PATTERN.exec(command);
      const appName = match?.[1] ?? match?.[2] ?? match?.[3];
      const normalized = normalizeObservedAppName(appName);
      if (normalized) return normalized;
    }
  }

  return isComputerObservationItem(item) ? "__frontmost__" : undefined;
}
