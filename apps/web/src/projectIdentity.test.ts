import { describe, expect, it } from "vite-plus/test";
import { deriveProjectIdentity, preservedProjectIconForRename } from "./projectIdentity";

describe("preservedProjectIconForRename", () => {
  it("locks the automatic monogram color when renaming an automatic project", () => {
    const oldColor = deriveProjectIdentity("Codex · K").color;
    const preserved = preservedProjectIconForRename(
      { title: "Codex · K", projectIcon: null, faviconPath: null, isScratch: false },
      "1K",
    );
    expect(preserved).toEqual({
      kind: "monogram",
      text: "1K",
      color: oldColor,
    });
  });

  it("keeps the locked color while updating monogram letters on subsequent renames", () => {
    const preserved = preservedProjectIconForRename(
      {
        title: "Codex · K",
        projectIcon: { kind: "monogram", text: "CK", color: "amber" },
        faviconPath: null,
        isScratch: false,
      },
      "1K",
    );
    expect(preserved).toEqual({
      kind: "monogram",
      text: "1K",
      color: "amber",
    });
  });

  it("leaves custom Lucide, Emoji, or custom-text monograms untouched", () => {
    expect(
      preservedProjectIconForRename(
        {
          title: "Alpha",
          projectIcon: { kind: "lucide", name: "layers", color: "gray" },
        },
        "Beta",
      ),
    ).toBeUndefined();
    expect(
      preservedProjectIconForRename(
        {
          title: "Alpha",
          projectIcon: { kind: "emoji", emoji: "🚀" },
        },
        "Beta",
      ),
    ).toBeUndefined();
    expect(
      preservedProjectIconForRename(
        {
          title: "M3 Code",
          projectIcon: { kind: "monogram", text: "XY", color: "orange" },
        },
        "My App",
      ),
    ).toBeUndefined();
  });

  it("does not overwrite scratch or favicon-based projects", () => {
    expect(
      preservedProjectIconForRename(
        { title: "No project", isScratch: true, projectIcon: null },
        "Scratch",
      ),
    ).toBeUndefined();
    expect(
      preservedProjectIconForRename(
        { title: "Repo", faviconPath: "/tmp/icon.png", projectIcon: null },
        "Renamed Repo",
      ),
    ).toBeUndefined();
  });
});
