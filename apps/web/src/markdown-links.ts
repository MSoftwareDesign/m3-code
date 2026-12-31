import { isLocalEditorFileUrl } from "@t3tools/contracts";
import { fileBasename, isAbsolutePath, workspaceRelativeFilePath } from "@t3tools/shared/path";
import {
  inlineCodeFilePathCandidate,
  isRelativeFilePath,
  normalizeMarkdownLinkDestination,
  parseMarkdownFileLink,
  resolveMarkdownFileLink,
} from "@t3tools/shared/markdownLinks";
import { parseFileUrlHref, splitFilePathPosition } from "@t3tools/shared/fileLinks";

import { formatWorkspaceRelativePath } from "./filePathDisplay";
import { isTerminalLinkActivation } from "./terminal-links";

export interface MarkdownFileLinkMeta {
  filePath: string;
  workspaceLookupPath: string | null;
  targetPath: string;
  displayPath: string;
  workspaceRelativePath: string | null;
  basename: string;
  line?: number;
  column?: number;
  endLine?: number;
}

export function shouldOpenMarkdownFileLinkInEditor(
  event: Pick<MouseEvent, "metaKey" | "ctrlKey">,
  platform?: string,
): boolean {
  return isTerminalLinkActivation(event, platform);
}

const INTENDED_APP_LABEL_REGEX =
  /^\s*(?:open|view|show|reveal|launch|edit|preview|slice|print)\s+(?:in|with)\s+([A-Za-z0-9][A-Za-z0-9 .+\-_&/]{1,42}?)\s*$/i;

const GENERIC_LINK_APP_STOPWORDS = new Set([
  "browser",
  "tab",
  "new tab",
  "window",
  "new window",
  "editor",
  "panel",
  "sidebar",
  "chat",
  "app",
  "default app",
  "folder",
  "directory",
]);

/** Extracts an explicitly named macOS app from labels like "Open in Bambu Studio". */
export function extractIntendedAppNameFromLinkLabel(label: string): string | null {
  const match = INTENDED_APP_LABEL_REGEX.exec(label);
  const candidate = match?.[1]?.trim();
  if (!candidate) return null;
  if (GENERIC_LINK_APP_STOPWORDS.has(candidate.toLowerCase())) return null;
  return candidate;
}

const NATIVE_APP_FILE_EXT_REGEX =
  /\.(?:3mf|stl|step|stp|obj|fbx|glb|gltf|blend|shapr|f3d|iges|igs|kicad_pcb|kicad_sch|kicad_pro|schdoc|pcbdoc|zip|tar|gz|tgz|bz2|xz|7z|rar|dmg|iso|pdf|doc|docx|xls|xlsx|ppt|pptx|key|pages|numbers|psd|ai|sketch|fig|xd|png|jpe?g|webp|heic|heif|gif|bmp|tiff?|mp4|mov|m4v|mkv|webm|mp3|wav|m4a|flac|aac)$/i;

/** Binary/native-app file types that should open in their OS app instead of a code editor. */
export function isNativeAppFilePath(filePath: string): boolean {
  return NATIVE_APP_FILE_EXT_REGEX.test(filePath);
}

export function rewriteMarkdownFileUriHref(href: string | undefined): string | null {
  if (!href) return null;
  const normalized = normalizeMarkdownLinkDestination(href);
  const target = parseFileUrlHref(normalized);
  if (!target) return null;
  const rewritten = `${target.path}${target.hash}`;
  // Only the scheme marks some host paths, like `/nix/store/x/bin/tool`, as files.
  return parseMarkdownFileLink(rewritten) || !parseMarkdownFileLink(normalized)
    ? rewritten
    : normalized;
}

const WINDOWS_DRIVE_PATH_REGEX = /^[A-Za-z]:[\\/]/;

export function normalizeMarkdownLinkHrefKey(href: string): string {
  const normalizedHref = normalizeMarkdownLinkDestination(href);
  const rewrittenHref = rewriteMarkdownFileUriHref(normalizedHref) ?? normalizedHref;
  return WINDOWS_DRIVE_PATH_REGEX.test(rewrittenHref)
    ? rewrittenHref.replaceAll("\\", "/")
    : rewrittenHref;
}

export function isLocalEditorFileHref(href: string): boolean {
  try {
    return isLocalEditorFileUrl(new URL(href));
  } catch {
    return false;
  }
}

// Every message resolves its links and code spans more than once while rendering.
const MAX_MEMOIZED = 4_000;
const inlineCodeMetas = new Map<string, MarkdownFileLinkMeta | null>();
const linkMetas = new Map<string, MarkdownFileLinkMeta | null>();

function memoized(
  cache: Map<string, MarkdownFileLinkMeta | null>,
  key: string,
  resolve: () => MarkdownFileLinkMeta | null,
): MarkdownFileLinkMeta | null {
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  if (cache.size >= MAX_MEMOIZED) cache.clear();
  const meta = resolve();
  cache.set(key, meta);
  return meta;
}

export function resolveInlineCodeFileLinkMeta(
  codeText: string,
  cwd?: string,
  baseDir: string | undefined = cwd,
): MarkdownFileLinkMeta | null {
  return memoized(inlineCodeMetas, `${cwd ?? ""}\u0000${baseDir ?? ""}\u0000${codeText}`, () =>
    resolveInlineCodeFileLinkMetaUncached(codeText, cwd, baseDir),
  );
}

function resolveInlineCodeFileLinkMetaUncached(
  codeText: string,
  cwd: string | undefined,
  baseDir: string | undefined,
): MarkdownFileLinkMeta | null {
  const candidate = inlineCodeFilePathCandidate(codeText);
  if (candidate === null) return null;

  return resolveMarkdownFileLinkMeta(
    candidate,
    cwd,
    inlineCodePathNamesFromWorkspaceRoot(candidate, cwd, baseDir) ? cwd : baseDir,
  );
}

function inlineCodePathNamesFromWorkspaceRoot(
  candidate: string,
  cwd: string | undefined,
  baseDir: string | undefined,
): boolean {
  if (!cwd || !baseDir || !isRelativeFilePath(candidate)) return false;
  if (/^(?:~|\.{1,2})\//.test(candidate)) return false;
  if (!splitFilePathPosition(candidate).path.includes("/")) return false;
  return workspaceRelativeFilePath(baseDir, cwd) !== null;
}

export function resolveMarkdownFileLinkMeta(
  href: string | undefined,
  cwd?: string,
  baseDir: string | undefined = cwd,
): MarkdownFileLinkMeta | null {
  if (href === undefined) return null;
  return memoized(linkMetas, `${cwd ?? ""}\u0000${baseDir ?? ""}\u0000${href}`, () =>
    resolveMarkdownFileLinkMetaUncached(href, cwd, baseDir),
  );
}

function resolveMarkdownFileLinkMetaUncached(
  href: string | undefined,
  cwd: string | undefined,
  baseDir: string | undefined,
): MarkdownFileLinkMeta | null {
  const resolved = resolveMarkdownFileLink(href, cwd, baseDir);
  if (!resolved) return null;
  const {
    sourcePath,
    targetPath,
    position: { path, ...lines },
  } = resolved;
  return {
    filePath: path,
    targetPath,
    displayPath: formatWorkspaceRelativePath(targetPath, cwd),
    workspaceRelativePath: workspaceRelativeFilePath(path, cwd),
    basename: fileBasename(path),
    ...lines,
    workspaceLookupPath:
      !isAbsolutePath(sourcePath) &&
      baseDir !== undefined &&
      workspaceRelativeFilePath(baseDir, cwd) === "."
        ? sourcePath
        : null,
  };
}
