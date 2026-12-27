import { describe, expect, it } from "vite-plus/test";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";

import {
  computerObservationLabel,
  isComputerObservationItem,
  isPeekabooCommand,
  observedAppId,
  observedLiveTarget,
  observedWindowEntries,
  screenshotCandidates,
} from "./computerObservation.logic";

function asItem(item: Record<string, unknown>): ThreadStructureVisibleTurnItem["item"] {
  return item as unknown as ThreadStructureVisibleTurnItem["item"];
}

describe("isPeekabooCommand", () => {
  it("matches real Peekaboo GUI commands", () => {
    expect(isPeekabooCommand('"$PEEKABOO" see --app "System Settings" --json')).toBe(true);
    expect(
      isPeekabooCommand("/Users/example/.local/opt/peekaboo/current/peekaboo click --at 10,20"),
    ).toBe(true);
    expect(isPeekabooCommand("peekaboo scroll --direction down")).toBe(true);
  });

  it("ignores unrelated shell commands that only mention peekaboo", () => {
    expect(isPeekabooCommand("grep -rn peekaboo apps/web/src")).toBe(false);
    expect(isPeekabooCommand("rm -f /tmp/peekaboo-siri.png")).toBe(false);
    expect(isPeekabooCommand("ls -la ~/Library/Application\\ Support/Peekaboo/")).toBe(false);
  });
});

describe("isComputerObservationItem", () => {
  it("matches Codex computer use calls", () => {
    expect(
      isComputerObservationItem(
        asItem({
          type: "dynamic_tool",
          toolName: "cua_repl.js",
          toolSurface: "computer",
        }),
      ),
    ).toBe(true);
  });

  it("matches Peekaboo MCP tools", () => {
    expect(
      isComputerObservationItem(
        asItem({
          type: "dynamic_tool",
          toolName: "mcp__peekaboo__see",
        }),
      ),
    ).toBe(true);
  });

  it("matches Peekaboo CLI command_execution items and labels them with the observed app", () => {
    const item = asItem({
      type: "command_execution",
      input: '"$PEEKABOO" click --app "Mail" --window-id 123',
    });
    expect(isComputerObservationItem(item)).toBe(true);
    expect(computerObservationLabel(item, "Computer Use")).toBe("Mail");
  });
});

describe("screenshotCandidates", () => {
  it("keeps an earlier screenshot behind newer results whose details are omitted", () => {
    const observation = (name: string, item: Record<string, unknown>) =>
      ({
        sourceItemId: name,
        item: asItem({ type: "dynamic_tool", ...item }),
      }) as ThreadStructureVisibleTurnItem;
    const screenshot = observation("screenshot", {
      output: [{ type: "image", mimeType: "image/png", data: "AA==" }],
    });
    const omittedClick = observation("click", { outputOmitted: true });
    const omittedType = observation("type", { outputOmitted: true });
    const text = observation("text", { output: [{ type: "text", text: "Done" }] });
    expect(screenshotCandidates([screenshot, omittedClick, omittedType, text])).toEqual([
      omittedType,
      omittedClick,
      screenshot,
    ]);
  });
});

describe("observedAppId", () => {
  it("uses the provider-reported bundle id and skips M3/T3 itself", () => {
    expect(
      observedAppId(
        asItem({
          type: "dynamic_tool",
          toolIcon: { _tag: "native-app", app: { _tag: "app-id", appId: "com.apple.calculator" } },
        }),
      ),
    ).toBe("com.apple.calculator");
    expect(
      observedAppId(
        asItem({
          type: "dynamic_tool",
          toolIcon: {
            _tag: "native-app",
            app: { _tag: "app-id", appId: "com.msoftwaredesign.m3code" },
          },
          toolSource: {
            icon: { _tag: "native-app", app: { _tag: "app-id", appId: "com.apple.calculator" } },
          },
        }),
      ),
    ).toBe("com.apple.calculator");
    expect(
      observedAppId(
        asItem({
          type: "dynamic_tool",
          toolIcon: { _tag: "native-app", app: { _tag: "app-id", appId: "com.t3tools.t3code" } },
        }),
      ),
    ).toBeUndefined();
  });
});

describe("observedLiveTarget", () => {
  it("resolves bundle IDs, Peekaboo MCP/CLI app names, and frontmost fallback consistently", () => {
    expect(
      observedLiveTarget(
        asItem({
          type: "dynamic_tool",
          toolName: "mcp__peekaboo__see",
          input: { app: "Calculator" },
        }),
      ),
    ).toBe("name:Calculator");
    expect(
      observedLiveTarget(
        asItem({
          type: "command_execution",
          input: '"$PEEKABOO" click --app "Brave Browser" --at 10,20',
        }),
      ),
    ).toBe("name:Brave Browser");
    expect(
      observedLiveTarget(
        asItem({
          type: "dynamic_tool",
          toolName: "mcp__peekaboo__see",
          input: {},
        }),
      ),
    ).toBe("__frontmost__");
    expect(
      observedLiveTarget(
        asItem({
          type: "dynamic_tool",
          toolName: "cua_repl.js",
          toolSurface: "computer",
          toolIcon: { _tag: "native-app", app: { _tag: "app-id", appId: "com.apple.Safari" } },
        }),
      ),
    ).toBe("com.apple.Safari");
    expect(
      observedLiveTarget(
        asItem({
          type: "dynamic_tool",
          toolName: "peekaboo.image",
          toolSource: { key: "mcp:peekaboo", name: "peekaboo", kind: "integration" },
          input: { app_target: "BambuStudio" },
        }),
      ),
    ).toBe("name:BambuStudio");
  });
});

describe("observedWindowEntries", () => {
  const wrap = (id: string, item: Record<string, unknown>): ThreadStructureVisibleTurnItem =>
    ({ sourceItemId: id, item: asItem(item) }) as ThreadStructureVisibleTurnItem;

  it("deduplicates mixed Codex and Peekaboo targets, preserves order, and marks the latest active", () => {
    const entries = observedWindowEntries(
      [
        wrap("1", {
          type: "dynamic_tool",
          toolName: "peekaboo.see",
          toolSource: { key: "mcp:peekaboo", name: "peekaboo", kind: "integration" },
          input: { app_target: "BambuStudio" },
        }),
        wrap("2", {
          type: "dynamic_tool",
          toolName: "cua_repl.js",
          toolSurface: "computer",
          toolSource: { key: "native-app:com.apple.finder", name: "Finder", kind: "computer" },
          toolIcon: { _tag: "native-app", app: { _tag: "app-id", appId: "com.apple.finder" } },
        }),
        wrap("3", {
          type: "dynamic_tool",
          toolName: "cua_repl.js",
          toolSurface: "computer",
          toolSource: {
            key: "native-app:com.brave.Browser",
            name: "Computer Use",
            kind: "computer",
          },
          toolIcon: { _tag: "native-app", app: { _tag: "app-id", appId: "com.brave.Browser" } },
        }),
        // Generic follow-up click without --app should NOT add a bogus "Peekaboo" pill.
        wrap("4", {
          type: "dynamic_tool",
          toolName: "peekaboo.click",
          toolSource: { key: "mcp:peekaboo", name: "peekaboo", kind: "integration" },
          input: { coords: [100, 200] },
        }),
        // Switching back to Bambu Studio via Codex upgrades target to bundle ID without reordering pills.
        wrap("5", {
          type: "dynamic_tool",
          toolName: "cua_repl.js",
          toolSurface: "computer",
          toolSource: {
            key: "native-app:com.bambulab.bambu-studio",
            name: "Computer Use",
            kind: "computer",
          },
          toolIcon: {
            _tag: "native-app",
            app: { _tag: "app-id", appId: "com.bambulab.bambu-studio" },
          },
        }),
      ],
      "Live Screen",
    );

    expect(
      entries.map(({ key, target, label, isActive }) => ({ key, target, label, isActive })),
    ).toEqual([
      {
        key: "app:bambustudio",
        target: "com.bambulab.bambu-studio",
        label: "Bambu Studio",
        isActive: true,
      },
      {
        key: "app:finder",
        target: "com.apple.finder",
        label: "Finder",
        isActive: false,
      },
      {
        key: "app:brave",
        target: "com.brave.Browser",
        label: "Brave",
        isActive: false,
      },
    ]);
  });

  it("keeps a single frontmost entry when no explicit app was named", () => {
    const entries = observedWindowEntries(
      [
        wrap("1", {
          type: "dynamic_tool",
          toolName: "mcp__peekaboo__see",
          input: {},
        }),
      ],
      "Live Screen",
    );

    expect(entries).toHaveLength(1);
    expect(entries[0]?.target).toBe("__frontmost__");
    expect(entries[0]?.isActive).toBe(true);
  });
});
