import { PROJECT_ICON_COLORS } from "./projectIconColors";
import type { ProjectIconColor, ProjectIconOverride } from "@t3tools/contracts";
import { projectMonogram } from "@t3tools/shared/projectMonogram";

export interface ProjectIdentity {
  readonly monogram: string;
  readonly color: ProjectIconColor;
}

function normalizeProjectName(projectName: string): string {
  return projectName.normalize("NFKC").trim();
}

function projectColor(projectName: string): ProjectIconColor {
  const seed = normalizeProjectName(projectName).toLocaleLowerCase("en-US") || "project";
  let index = 0;
  for (const glyph of seed) {
    index = (index * 31 + (glyph.codePointAt(0) ?? 0)) % PROJECT_ICON_COLORS.length;
  }
  return PROJECT_ICON_COLORS[index]?.value ?? "blue";
}

export function deriveProjectIdentity(projectName: string): ProjectIdentity {
  return {
    monogram: projectMonogram(projectName),
    color: projectColor(projectName),
  };
}

/**
 * Computes an optional `projectIcon` update when renaming a project so automatic monogram
 * projects preserve their current color instead of jumping to a new hash-derived color.
 */
export function preservedProjectIconForRename(
  member: {
    readonly title: string;
    readonly projectIcon?: ProjectIconOverride | null | undefined;
    readonly faviconPath?: string | null | undefined;
    readonly isScratch?: boolean | undefined;
  },
  nextTitle: string,
): ProjectIconOverride | undefined {
  if (member.isScratch || member.faviconPath) return undefined;
  const previousIdentity = deriveProjectIdentity(member.title);
  const nextMonogram = projectMonogram(nextTitle);
  if (!member.projectIcon) {
    return {
      kind: "monogram",
      text: nextMonogram,
      color: previousIdentity.color,
    };
  }
  // If the current monogram matches the previous automatic letters, refresh its letters while locking color.
  if (
    member.projectIcon.kind === "monogram" &&
    member.projectIcon.text.toUpperCase() === previousIdentity.monogram.toUpperCase() &&
    nextMonogram !== member.projectIcon.text
  ) {
    return {
      kind: "monogram",
      text: nextMonogram,
      color: member.projectIcon.color,
    };
  }
  return undefined;
}
