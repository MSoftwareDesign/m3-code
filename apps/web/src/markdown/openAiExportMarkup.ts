const MARKUP = /\uE200([a-z_]+)(?:\uE202([^\uE200\uE201]*))?\uE201|[\uE203\uE204\uE206]/g;

const KINDS = new Set([
  "businesses_map",
  "cite",
  "entity",
  "entity_metadata",
  "filecite",
  "genui",
  "i",
  "image",
  "image_group",
  "link",
  "link_title",
  "map",
  "memcite",
  "message_reaction",
  "navlist",
  "product",
  "product_entity",
  "products",
  "summary",
  "tlwm",
  "url",
  "video",
]);

type Range = readonly [start: number, end: number];

const escapeLabel = (label: string) =>
  label
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_[\]<>~&!$]/g, (char) => `&#${char.charCodeAt(0)};`);

function readableMarkup(kind: string, payload: string): string {
  if (kind === "url") {
    const [label = "", address = ""] = payload.split("\uE202");
    const cleanLabel = escapeLabel(label || address);
    const url = URL.parse(address.trim());
    if (
      !url ||
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password
    ) {
      return cleanLabel;
    }
    return `[${cleanLabel}](<${url.href.replace(/[<>]/g, encodeURIComponent)}>)`;
  }
  if (kind === "i") return escapeLabel(payload);
  if (kind === "entity" || kind === "product_entity") {
    try {
      const entity: unknown = JSON.parse(payload);
      if (Array.isArray(entity) && typeof entity[1] === "string") return escapeLabel(entity[1]);
    } catch {
      // The service can leave an incomplete entity in the transcript.
    }
  }
  // Citation IDs are scoped to the original conversation and cannot be opened as URLs.
  return "";
}

export function hasOpenAiExportMarkup(markdown: string): boolean {
  return (
    markdown.includes("\uE200") || (markdown.includes("\uE203") && markdown.includes("\uE204"))
  );
}

/** Convert ChatGPT's exported presentation tokens while retaining offsets into the saved text. */
export function normalizeOpenAiExportMarkup(markdown: string, codeRanges: readonly Range[]) {
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  const wrappers =
    markdown.includes("\uE200") || (markdown.includes("\uE203") && markdown.includes("\uE204"));
  for (const match of markdown.matchAll(MARKUP)) {
    const [matched, kind, payload = ""] = match;
    const start = match.index;
    const end = start + matched.length;
    if (codeRanges.some(([from, to]) => from <= start && start < to)) continue;
    if (kind ? !KINDS.has(kind) : !wrappers) continue;
    const replacement = kind ? readableMarkup(kind, payload) : "";
    // Keep a useful separator before the next word, plus indentation and line breaks.
    const previous = markdown[start - 1];
    const next = markdown[end];
    const removeSpace =
      kind && !replacement && previous === " " && (next === undefined || /[\s.,;:!?)]/.test(next));
    edits.push({ start: start - (removeSpace ? 1 : 0), end, replacement });
  }
  if (edits.length === 0) return null;

  const fragments: string[] = [];
  const positions: Array<{ start: number; end: number; original: number; originalEnd: number }> =
    [];
  let cursor = 0;
  let length = 0;
  for (const edit of edits) {
    if (edit.start < cursor) continue;
    fragments.push(markdown.slice(cursor, edit.start), edit.replacement);
    length += edit.start - cursor;
    positions.push({
      start: length,
      end: length + edit.replacement.length,
      original: edit.start,
      originalEnd: edit.end,
    });
    length += edit.replacement.length;
    cursor = edit.end;
  }
  fragments.push(markdown.slice(cursor));
  return {
    source: fragments.join(""),
    toOriginal(offset: number): number {
      let delta = 0;
      for (const edit of positions) {
        if (offset < edit.start) break;
        if (offset < edit.end) return edit.original;
        delta = edit.originalEnd - edit.end;
      }
      return offset + delta;
    },
  };
}
