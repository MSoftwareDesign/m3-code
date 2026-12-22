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
    if (item.toolName && /peekaboo/i.test(item.toolName)) return "Peekaboo";
  }
  if (item.type === "command_execution") {
    return "Peekaboo";
  }
  return fallback;
}
