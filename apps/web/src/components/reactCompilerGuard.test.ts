import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";

const WEB_COMPONENTS_DIR = path.resolve(import.meta.dirname);

/**
 * Checks that critical React Compiler–compiled components do not contain
 * inline dynamic `import(...)` expressions inside component bodies, which
 * cause `babel-plugin-react-compiler@1.0.0` to silently bail out of the
 * component and can turn reference-identity checks in hooks into React #301.
 */
function findInlineDynamicImports(source: string): Array<{ line: number; text: string }> {
  const lines = source.split("\n");
  const hits: Array<{ line: number; text: string }> = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    // Skip comments and TypeScript `import(...)` type annotations.
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
    if (!/\bimport\s*\(/.test(line)) continue;
    if (/typeof\s+import\s*\(/.test(line) || /:\s*import\s*\(/.test(line)) continue;
    // Module-level lazy loaders (column 0) are supported; indented dynamic imports inside
    // component/hook bodies are what trigger React Compiler bailouts.
    if (/^\s+/.test(line) && !/^(?:const|let|var|export)\s+/.test(trimmed)) {
      hits.push({ line: index + 1, text: trimmed });
    }
  }
  return hits;
}

describe("React Compiler safety guardrails", () => {
  it.each([
    "ChatView.tsx",
    "AppSidebarLayout.tsx",
    "RightPanelTabs.tsx",
    "chat/ChatHeader.tsx",
    "chat/ComposerControlsBar.tsx",
    "chat/ComposerKeepAwakeControl.tsx",
    "chat/useSideChat.ts",
    "chat/SideThreadPane.tsx",
    "chat/ThreadRelationshipsControl.tsx",
    "onboarding/M3SetupTutorial.tsx",
    "settings/SettingsPanels.tsx",
  ])("%s has no inline dynamic import() inside component bodies", (relativePath) => {
    const source = fs.readFileSync(path.join(WEB_COMPONENTS_DIR, relativePath), "utf8");
    expect(findInlineDynamicImports(source)).toEqual([]);
  });

  it("useWorktreeSetup keys heldFor by scopedThreadKey instead of object identity", () => {
    const source = fs.readFileSync(
      path.join(WEB_COMPONENTS_DIR, "chat/useWorktreeSetup.ts"),
      "utf8",
    );
    expect(source).toContain("scopedThreadKey(routeThreadRef)");
    expect(source).not.toMatch(/heldFor\.routeThreadRef\s*!==\s*routeThreadRef/);
  });

  it("ChatView preserves side-chat context banner and pop-out split-pane behavior", () => {
    const source = fs.readFileSync(path.join(WEB_COMPONENTS_DIR, "ChatView.tsx"), "utf8");
    expect(source).toContain("isSideChat={activeThread?.lineage.sideChat === true}");
    expect(source).toContain("<SideChatBanner");
    expect(source).toContain("popOutThread(activeThreadRef)");
    expect(source).toContain("closeThreadPopout(activeThreadRef)");
    expect(source).not.toMatch(/const rightPanelState = poppedOut\s*\?/);
  });
});
