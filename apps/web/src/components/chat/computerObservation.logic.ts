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

export function computerObservationLabel(
  item: ThreadStructureVisibleTurnItem["item"],
  fallback: string,
): string {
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
