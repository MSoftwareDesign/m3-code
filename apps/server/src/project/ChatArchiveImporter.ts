import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Yauzl from "yauzl";

import {
  ChatArchiveImportError,
  CommandId,
  DEFAULT_MODEL,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  EventId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type ChatArchiveImportInput,
  type ChatArchiveImportResult,
  type ChatArchiveInspectInput,
  type ChatArchiveInspectResult,
  type ChatArchiveSource,
  type ChatArchiveSourceCount,
  type OrchestrationV2AppThread,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ImportedHistory from "../orchestration-v2/importedHistory.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProjectService from "./ProjectService.ts";

export type SingleArchiveSource = "chatgpt" | "claude" | "gemini";

export interface ParsedArchiveMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly createdAt: string;
}

export interface ParsedArchiveConversation {
  readonly source: SingleArchiveSource;
  readonly externalId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly messages: readonly ParsedArchiveMessage[];
}

export interface ParsedChatArchiveBundle {
  readonly detectedSource: ChatArchiveSource;
  readonly conversations: readonly ParsedArchiveConversation[];
  readonly warnings: readonly string[];
}

const ARCHIVE_EVENT_PREFIX = "chat-archive-import:v1";
const MAX_SINGLE_FILE_BYTES = 180 * 1024 * 1024;
const MAX_ZIP_ENTRIES_SCANNED = 5_000;
const MAX_DIR_DEPTH = 4;
const MAX_MESSAGES_PER_CONVERSATION = 400;
const MAX_MESSAGE_CHARS = 32_000;

function toIsoTimestamp(value: unknown, fallbackIso: string): string {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1000;
    const date = new Date(ms);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value.trim());
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  return fallbackIso;
}

function clampText(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_MESSAGE_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_MESSAGE_CHARS)}\n\n…[truncated]`;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCodePoint(n) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const n = Number.parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : "";
    });
}

function htmlToPlainText(html: string): string {
  const withBreaks = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|pre|blockquote)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "");
  return decodeHtmlEntities(withBreaks)
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractChatGptMessageText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!content || typeof content !== "object") return "";
  const record = content as Record<string, unknown>;
  const contentType = typeof record.content_type === "string" ? record.content_type : "";
  if (contentType === "thoughts" || contentType === "reasoning_recap") {
    return "";
  }
  if (Array.isArray(record.parts)) {
    const pieces: string[] = [];
    for (const part of record.parts) {
      if (typeof part === "string" && part.trim()) {
        pieces.push(part);
      } else if (part && typeof part === "object") {
        const obj = part as Record<string, unknown>;
        if (typeof obj.text === "string" && obj.text.trim()) {
          pieces.push(obj.text);
        }
      }
    }
    return pieces.join("\n").trim();
  }
  if (typeof record.text === "string") return record.text.trim();
  return "";
}

/** Parses OpenAI ChatGPT `conversations.json` export data. */
export function parseChatGptConversations(
  entries: ReadonlyArray<unknown>,
  fallbackIso = "2025-01-01T00:00:00.000Z",
): ParsedArchiveConversation[] {
  const results: ParsedArchiveConversation[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const raw = entries[index];
    if (!raw || typeof raw !== "object") continue;
    const conv = raw as Record<string, unknown>;
    const mapping = conv.mapping;
    if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) continue;
    const nodes = mapping as Record<string, Record<string, unknown>>;

    // Walk active branch from current_node back to root, else pick deepest leaf.
    let tipId =
      typeof conv.current_node === "string" && nodes[conv.current_node]
        ? conv.current_node
        : undefined;
    if (!tipId) {
      let bestId: string | undefined;
      let bestTime = -1;
      for (const [id, node] of Object.entries(nodes)) {
        const children = Array.isArray(node.children) ? node.children : [];
        const msg = node.message as Record<string, unknown> | undefined;
        const t = typeof msg?.create_time === "number" ? msg.create_time : 0;
        if (children.length === 0 && t >= bestTime) {
          bestTime = t;
          bestId = id;
        }
      }
      tipId = bestId;
    }

    const chain: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    let cursor = tipId;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const node = nodes[cursor];
      if (!node) break;
      chain.push(node);
      cursor = typeof node.parent === "string" ? node.parent : undefined;
    }
    chain.reverse();

    const convCreated = toIsoTimestamp(conv.create_time, fallbackIso);
    const convUpdated = toIsoTimestamp(conv.update_time ?? conv.create_time, convCreated);
    const messages: ParsedArchiveMessage[] = [];
    for (const node of chain) {
      const msg = node.message as Record<string, unknown> | undefined;
      if (!msg || typeof msg !== "object") continue;
      const author = msg.author as Record<string, unknown> | undefined;
      const role = author?.role;
      if (role !== "user" && role !== "assistant") continue;
      const text = clampText(extractChatGptMessageText(msg.content));
      if (!text) continue;
      messages.push({
        role,
        text,
        createdAt: toIsoTimestamp(msg.create_time, convCreated),
      });
    }
    if (messages.length === 0) continue;

    const rawId =
      (typeof conv.id === "string" && conv.id.trim()) ||
      (typeof conv.conversation_id === "string" && conv.conversation_id.trim()) ||
      `chatgpt-${index}-${convCreated}`;
    const rawTitle =
      typeof conv.title === "string" && conv.title.trim()
        ? conv.title.trim()
        : messages[0]!.text.slice(0, 80);

    results.push({
      source: "chatgpt",
      externalId: rawId,
      title: rawTitle,
      createdAt: convCreated,
      updatedAt: convUpdated,
      messages: messages.slice(-MAX_MESSAGES_PER_CONVERSATION),
    });
  }
  return results;
}

function extractClaudeMessageText(msg: Record<string, unknown>): string {
  if (typeof msg.text === "string" && msg.text.trim()) return msg.text.trim();
  if (Array.isArray(msg.content)) {
    const pieces: string[] = [];
    for (const block of msg.content) {
      if (typeof block === "string" && block.trim()) {
        pieces.push(block);
      } else if (block && typeof block === "object") {
        const obj = block as Record<string, unknown>;
        if (obj.type === "text" && typeof obj.text === "string" && obj.text.trim()) {
          pieces.push(obj.text);
        }
      }
    }
    return pieces.join("\n").trim();
  }
  return "";
}

/** Parses Anthropic Claude `conversations.json` export data. */
export function parseClaudeConversations(
  entries: ReadonlyArray<unknown>,
  fallbackIso = "2025-01-01T00:00:00.000Z",
): ParsedArchiveConversation[] {
  const results: ParsedArchiveConversation[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const raw = entries[index];
    if (!raw || typeof raw !== "object") continue;
    const conv = raw as Record<string, unknown>;
    if (!Array.isArray(conv.chat_messages)) continue;

    const convCreated = toIsoTimestamp(conv.created_at, fallbackIso);
    const convUpdated = toIsoTimestamp(conv.updated_at ?? conv.created_at, convCreated);
    const messages: ParsedArchiveMessage[] = [];
    for (const rawMsg of conv.chat_messages) {
      if (!rawMsg || typeof rawMsg !== "object") continue;
      const msg = rawMsg as Record<string, unknown>;
      const sender = msg.sender;
      const role =
        sender === "human" || sender === "user"
          ? "user"
          : sender === "assistant"
            ? "assistant"
            : null;
      if (!role) continue;
      const text = clampText(extractClaudeMessageText(msg));
      if (!text) continue;
      messages.push({
        role,
        text,
        createdAt: toIsoTimestamp(msg.created_at, convCreated),
      });
    }
    if (messages.length === 0) continue;
    messages.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

    const rawId =
      (typeof conv.uuid === "string" && conv.uuid.trim()) ||
      (typeof conv.id === "string" && conv.id.trim()) ||
      `claude-${index}-${convCreated}`;
    const rawTitle =
      typeof conv.name === "string" && conv.name.trim()
        ? conv.name.trim()
        : messages[0]!.text.slice(0, 80);

    results.push({
      source: "claude",
      externalId: rawId,
      title: rawTitle,
      createdAt: convCreated,
      updatedAt: convUpdated,
      messages: messages.slice(-MAX_MESSAGES_PER_CONVERSATION),
    });
  }
  return results;
}

interface RawGeminiTurn {
  readonly explicitConversationId?: string | undefined;
  readonly promptText: string;
  readonly assistantText: string;
  readonly createdAt: string;
  readonly timestampMs: number;
  readonly sourceIndex: number;
}

const GEMINI_FOLLOWUP_START_PATTERN =
  /^(?:and|also|but|so|then|now|next|wait|ok|okay|yes|yeah|yep|no|nope|nope,|thanks|thank you|got it|great|nice|cool|sure|alright|continue|go on|keep going|elaborate|expand|more|again|retry|try again|summarize|rewrite|shorter|longer|simplify|clarify|explain|why|how about|what about|can't they|can they|could they|do they|does it|is it|is that|are they|are those|can you|could you|would you|please|make it|change it|update it|fix it|add|remove|convert|translate|compare|instead|actually|follow[- ]?up)\b/i;

const GEMINI_STOPWORDS = new Set([
  "about",
  "after",
  "again",
  "also",
  "been",
  "before",
  "being",
  "between",
  "both",
  "could",
  "does",
  "doing",
  "done",
  "down",
  "each",
  "from",
  "give",
  "good",
  "have",
  "here",
  "into",
  "just",
  "know",
  "like",
  "make",
  "many",
  "more",
  "most",
  "much",
  "need",
  "only",
  "other",
  "over",
  "please",
  "really",
  "same",
  "should",
  "some",
  "such",
  "sure",
  "take",
  "tell",
  "than",
  "thank",
  "thanks",
  "that",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "thing",
  "things",
  "think",
  "this",
  "those",
  "through",
  "time",
  "very",
  "want",
  "well",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "will",
  "with",
  "without",
  "work",
  "would",
  "write",
  "your",
]);

function extractGeminiConversationIdFromUrl(url: unknown): string | undefined {
  if (typeof url !== "string" || !url.trim()) return undefined;
  const match = /gemini\.google\.com\/(?:u\/\d+\/)?(?:app|gem\/[^/]+)\/([a-zA-Z0-9_-]{6,})/i.exec(
    url,
  );
  return match?.[1];
}

function extractDistinctiveTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  const matches = text.toLowerCase().match(/[a-z0-9]{4,}/g);
  if (!matches) return tokens;
  for (const token of matches) {
    if (!GEMINI_STOPWORDS.has(token) && !/^\d+$/.test(token)) {
      tokens.add(token);
    }
  }
  return tokens;
}

function countTokenOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let count = 0;
  for (const token of a) {
    if (b.has(token)) count += 1;
  }
  return count;
}

function cleanConversationTitle(prompt: string): string {
  const oneLine = prompt
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (oneLine.length <= 80) return oneLine;
  const slice = oneLine.slice(0, 80);
  const lastSpace = slice.lastIndexOf(" ");
  return lastSpace >= 40 ? `${slice.slice(0, lastSpace)}…` : `${slice}…`;
}

const GEMINI_SHORT_GAP_MS = 10 * 60 * 1000; // 10 minutes: back-to-back turns in the same chat
const GEMINI_MEDIUM_GAP_MS = 45 * 60 * 1000; // 45 minutes: follow-up cues or topic overlap
const GEMINI_LONG_GAP_MS = 6 * 60 * 60 * 1000; // 6 hours: strong multi-keyword topic continuation

function shouldMergeGeminiTurn(
  sessionTurns: readonly RawGeminiTurn[],
  sessionTokens: ReadonlySet<string>,
  nextTurn: RawGeminiTurn,
): boolean {
  if (sessionTurns.length * 2 >= MAX_MESSAGES_PER_CONVERSATION) return false;
  const prev = sessionTurns[sessionTurns.length - 1]!;
  const gapMs = nextTurn.timestampMs - prev.timestampMs;
  if (!Number.isFinite(gapMs) || gapMs < 0) return false;
  if (gapMs > GEMINI_LONG_GAP_MS) return false;

  const nextTokens = extractDistinctiveTokens(nextTurn.promptText);
  const overlap = countTokenOverlap(nextTokens, sessionTokens);
  const startsAsFollowUp = GEMINI_FOLLOWUP_START_PATTERN.test(nextTurn.promptText.trim());
  const isShortReply = nextTurn.promptText.trim().length <= 60;

  if (gapMs <= GEMINI_SHORT_GAP_MS) {
    return true;
  }
  if (gapMs <= GEMINI_MEDIUM_GAP_MS) {
    return startsAsFollowUp || overlap >= 1 || isShortReply;
  }
  // 45m–6h: merge only when clearly resuming the exact same topic.
  return overlap >= 2 || (overlap >= 1 && startsAsFollowUp);
}

/**
 * Reconstructs multi-turn Gemini conversations from flat Google Takeout `MyActivity` turns
 * without AI assistance:
 * 1. Turns sharing an explicit Gemini `/app/<id>` URL are grouped together directly.
 * 2. Remaining flat turns are sorted chronologically and grouped into coherent multi-turn
 *    sessions by time proximity, follow-up phrasing, and topic overlap.
 */
function reconstructGeminiConversations(
  rawTurns: readonly RawGeminiTurn[],
  formatTag: "json" | "html",
): ParsedArchiveConversation[] {
  if (rawTurns.length === 0) return [];

  const byExplicitId = new Map<string, RawGeminiTurn[]>();
  const flatTurns: RawGeminiTurn[] = [];
  for (const turn of rawTurns) {
    if (turn.explicitConversationId) {
      const list = byExplicitId.get(turn.explicitConversationId) ?? [];
      list.push(turn);
      byExplicitId.set(turn.explicitConversationId, list);
    } else {
      flatTurns.push(turn);
    }
  }

  const grouped: Array<{ readonly key: string; readonly turns: RawGeminiTurn[] }> = [];

  for (const [convId, turns] of byExplicitId.entries()) {
    turns.sort((a, b) => a.timestampMs - b.timestampMs || b.sourceIndex - a.sourceIndex);
    grouped.push({ key: `id:${convId}`, turns });
  }

  // Google Takeout lists newest items first, so reversing ties preserves true chronological order.
  flatTurns.sort((a, b) => a.timestampMs - b.timestampMs || b.sourceIndex - a.sourceIndex);

  let currentTurns: RawGeminiTurn[] = [];
  let currentTokens = new Set<string>();

  const flushCurrent = () => {
    if (currentTurns.length === 0) return;
    const first = currentTurns[0]!;
    grouped.push({
      key: `session:${first.createdAt}\n${first.promptText}`,
      turns: currentTurns,
    });
    currentTurns = [];
    currentTokens = new Set<string>();
  };

  for (const turn of flatTurns) {
    if (currentTurns.length === 0) {
      currentTurns = [turn];
      currentTokens = extractDistinctiveTokens(`${turn.promptText} ${turn.assistantText}`);
      continue;
    }
    if (shouldMergeGeminiTurn(currentTurns, currentTokens, turn)) {
      currentTurns.push(turn);
      for (const tok of extractDistinctiveTokens(`${turn.promptText} ${turn.assistantText}`)) {
        currentTokens.add(tok);
      }
    } else {
      flushCurrent();
      currentTurns = [turn];
      currentTokens = extractDistinctiveTokens(`${turn.promptText} ${turn.assistantText}`);
    }
  }
  flushCurrent();

  return grouped.map(({ key, turns }) => {
    const first = turns[0]!;
    const last = turns[turns.length - 1]!;
    const messages: ParsedArchiveMessage[] = [];
    for (const turn of turns) {
      messages.push({ role: "user", text: turn.promptText, createdAt: turn.createdAt });
      if (turn.assistantText) {
        messages.push({ role: "assistant", text: turn.assistantText, createdAt: turn.createdAt });
      }
    }
    const digest = NodeCrypto.createHash("sha256").update(key).digest("hex").slice(0, 24);
    return {
      source: "gemini" as const,
      externalId: `gemini-${formatTag}-${digest}`,
      title: cleanConversationTitle(first.promptText),
      createdAt: first.createdAt,
      updatedAt: last.createdAt,
      messages: messages.slice(-MAX_MESSAGES_PER_CONVERSATION),
    };
  });
}

/** Parses Google Takeout Gemini `MyActivity.json` export data into multi-turn conversations. */
export function parseGeminiTakeoutJson(
  entries: ReadonlyArray<unknown>,
  fallbackIso = "2025-01-01T00:00:00.000Z",
): ParsedArchiveConversation[] {
  const rawTurns: RawGeminiTurn[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const raw = entries[index];
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const header = typeof item.header === "string" ? item.header : "";
    const rawTitle = typeof item.title === "string" ? item.title.trim() : "";
    const isGeminiHeader =
      /gemini|bard/i.test(header) ||
      (Array.isArray(item.products) &&
        item.products.some(
          (product) => typeof product === "string" && /gemini|bard/i.test(product),
        ));
    if (!isGeminiHeader && !/^prompted\s+/i.test(rawTitle)) continue;

    const promptText = clampText(rawTitle.replace(/^prompted\s+/i, ""));
    if (!promptText) continue;

    const createdAt = toIsoTimestamp(item.time, fallbackIso);
    const responseParts: string[] = [];
    if (Array.isArray(item.safeHtmlItem)) {
      for (const htmlItem of item.safeHtmlItem) {
        if (htmlItem && typeof htmlItem === "object") {
          const html = (htmlItem as Record<string, unknown>).html;
          if (typeof html === "string") {
            const plain = htmlToPlainText(html);
            if (plain) responseParts.push(plain);
          }
        }
      }
    }
    if (responseParts.length === 0 && Array.isArray(item.subtitles)) {
      for (const sub of item.subtitles) {
        if (sub && typeof sub === "object") {
          const name = (sub as Record<string, unknown>).name;
          if (typeof name === "string" && name.trim()) responseParts.push(name.trim());
        }
      }
    }
    const assistantText = clampText(responseParts.join("\n\n"));
    const explicitConversationId = extractGeminiConversationIdFromUrl(item.titleUrl);

    rawTurns.push({
      explicitConversationId,
      promptText,
      assistantText,
      createdAt,
      timestampMs: Date.parse(createdAt),
      sourceIndex: index,
    });
  }
  return reconstructGeminiConversations(rawTurns, "json");
}

/** Parses Google Takeout Gemini `MyActivity.html` export data into multi-turn conversations. */
export function parseGeminiTakeoutHtml(
  html: string,
  fallbackIso = "2025-01-01T00:00:00.000Z",
): ParsedArchiveConversation[] {
  const rawTurns: RawGeminiTurn[] = [];
  const blocks = html.split(/<div[^>]*class="[^"]*outer-cell[^"]*"[^>]*>/i).slice(1);
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index] ?? "";
    const hrefMatch = /href="([^"]*gemini\.google\.com[^"]*)"/i.exec(block);
    const explicitConversationId = extractGeminiConversationIdFromUrl(hrefMatch?.[1]);
    const plain = htmlToPlainText(block);
    const promptedMatch = /Prompted\s+([\s\S]+)/i.exec(plain);
    if (!promptedMatch) continue;
    const body = promptedMatch[1]?.trim() ?? "";
    const lines = body
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const promptText = clampText(lines[0]!);
    const rest = lines.slice(1);
    let createdAt = fallbackIso;
    let responseStartIndex = 0;
    if (rest.length > 0) {
      const maybeDate = Date.parse(rest[0]!.replace(/\s+[A-Z]{2,5}$/, ""));
      if (!Number.isNaN(maybeDate)) {
        createdAt = new Date(maybeDate).toISOString();
        responseStartIndex = 1;
      }
    }
    const assistantText = clampText(
      rest
        .slice(responseStartIndex)
        .filter((line) => !/^Products:|^Gemini Apps$/i.test(line))
        .join("\n"),
    );

    rawTurns.push({
      explicitConversationId,
      promptText,
      assistantText,
      createdAt,
      timestampMs: Date.parse(createdAt),
      sourceIndex: index,
    });
  }
  return reconstructGeminiConversations(rawTurns, "html");
}

export function parseJsonArchiveContent(
  rawText: string,
  fileHint = "",
): readonly ParsedArchiveConversation[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }
  const items: ReadonlyArray<unknown> = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object"
      ? Array.isArray((parsed as Record<string, unknown>).conversations)
        ? ((parsed as Record<string, unknown>).conversations as ReadonlyArray<unknown>)
        : [parsed]
      : [];
  if (items.length === 0) return [];

  // Sample first valid objects to auto-detect schema.
  const sample = items.find((item) => item && typeof item === "object") as
    | Record<string, unknown>
    | undefined;
  if (!sample) return [];

  if (sample.mapping && typeof sample.mapping === "object") {
    return parseChatGptConversations(items);
  }
  if (Array.isArray(sample.chat_messages)) {
    return parseClaudeConversations(items);
  }
  if (
    /gemini|myactivity/i.test(fileHint) ||
    typeof sample.header === "string" ||
    Array.isArray(sample.safeHtmlItem)
  ) {
    return parseGeminiTakeoutJson(items);
  }
  return [];
}

function isCandidateArchiveFile(relativePath: string): boolean {
  const lower = relativePath.toLowerCase();
  const base = NodePath.basename(lower);
  if (base === "conversations.json") return true;
  if (base === "myactivity.json" || base === "myactivity.html") {
    return lower.includes("gemini") || lower.includes("bard") || !lower.includes("/");
  }
  if (lower.endsWith(".json") && /conversation|chat|gemini/i.test(base)) return true;
  if ((lower.endsWith(".html") || lower.endsWith(".htm")) && /gemini|myactivity/i.test(base)) {
    return true;
  }
  return false;
}

async function readZipArchiveConversations(zipPath: string): Promise<{
  readonly conversations: ParsedArchiveConversation[];
  readonly warnings: string[];
  readonly sawTakeoutShell: boolean;
}> {
  const conversations: ParsedArchiveConversation[] = [];
  const warnings: string[] = [];
  let sawTakeoutShell = false;

  await new Promise<void>((resolve, reject) => {
    Yauzl.open(
      zipPath,
      { lazyEntries: true, autoClose: true, validateEntrySizes: true },
      (openErr, zipFile) => {
        if (openErr || !zipFile) {
          reject(openErr ?? new Error("Could not open .zip archive."));
          return;
        }
        let scanned = 0;
        const readNext = () => {
          if (scanned >= MAX_ZIP_ENTRIES_SCANNED) {
            warnings.push(
              `Stopped scanning after ${MAX_ZIP_ENTRIES_SCANNED.toLocaleString()} archive entries.`,
            );
            zipFile.close();
            resolve();
            return;
          }
          zipFile.readEntry();
        };
        zipFile.on("error", reject);
        zipFile.on("end", () => resolve());
        zipFile.on("entry", (entry: Yauzl.Entry) => {
          scanned += 1;
          if (/(^|\/)takeout\//i.test(entry.fileName)) {
            sawTakeoutShell = true;
          }
          if (/\/$/.test(entry.fileName) || !isCandidateArchiveFile(entry.fileName)) {
            readNext();
            return;
          }
          if (entry.uncompressedSize > MAX_SINGLE_FILE_BYTES) {
            warnings.push(`Skipped ${entry.fileName} because it exceeds 180 MB.`);
            readNext();
            return;
          }
          zipFile.openReadStream(entry, (streamErr, stream) => {
            if (streamErr || !stream) {
              warnings.push(`Could not read ${entry.fileName}.`);
              readNext();
              return;
            }
            const chunks: Buffer[] = [];
            let total = 0;
            stream.on("data", (chunk: Buffer) => {
              total += chunk.length;
              if (total <= MAX_SINGLE_FILE_BYTES) chunks.push(chunk);
            });
            stream.on("error", () => {
              warnings.push(`Error reading ${entry.fileName}.`);
              readNext();
            });
            stream.on("end", () => {
              const rawText = Buffer.concat(chunks).toString("utf8");
              const lower = entry.fileName.toLowerCase();
              const parsed =
                lower.endsWith(".html") || lower.endsWith(".htm")
                  ? parseGeminiTakeoutHtml(rawText)
                  : parseJsonArchiveContent(rawText, entry.fileName);
              conversations.push(...parsed);
              readNext();
            });
          });
        });
        readNext();
      },
    );
  });

  return { conversations, warnings, sawTakeoutShell };
}

async function collectCandidateFilesInDirectory(
  dir: string,
  root: string,
  depth = 0,
): Promise<string[]> {
  if (depth > MAX_DIR_DEPTH) return [];
  const entries = await NodeFSP.readdir(dir, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const fullPath = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectCandidateFilesInDirectory(fullPath, root, depth + 1)));
    } else if (entry.isFile()) {
      const rel = NodePath.relative(root, fullPath);
      if (isCandidateArchiveFile(rel)) files.push(fullPath);
    }
  }
  return files;
}

export function normalizeArchiveInputPath(rawPath: string): string {
  let trimmed = rawPath.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (trimmed === "~") return NodeOS.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return NodePath.join(NodeOS.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

export async function loadChatArchiveFromPath(
  archivePath: string,
): Promise<ParsedChatArchiveBundle> {
  const trimmed = normalizeArchiveInputPath(archivePath);
  if (!trimmed || !NodeFS.existsSync(trimmed)) {
    throw new Error(`Path not found: ${trimmed}`);
  }
  const stat = await NodeFSP.stat(trimmed);
  const warnings: string[] = [];
  let conversations: ParsedArchiveConversation[] = [];

  if (stat.isDirectory()) {
    const files = await collectCandidateFilesInDirectory(trimmed, trimmed);
    for (const file of files) {
      const fStat = await NodeFSP.stat(file).catch(() => null);
      if (!fStat || fStat.size > MAX_SINGLE_FILE_BYTES) {
        warnings.push(`Skipped ${NodePath.basename(file)} (too large).`);
        continue;
      }
      const rawText = await NodeFSP.readFile(file, "utf8");
      const lower = file.toLowerCase();
      conversations.push(
        ...(lower.endsWith(".html") || lower.endsWith(".htm")
          ? parseGeminiTakeoutHtml(rawText)
          : parseJsonArchiveContent(rawText, file)),
      );
    }
  } else {
    const lower = trimmed.toLowerCase();
    if (lower.endsWith(".zip")) {
      const zipResult = await readZipArchiveConversations(trimmed);
      conversations = zipResult.conversations;
      warnings.push(...zipResult.warnings);
      if (conversations.length === 0 && zipResult.sawTakeoutShell) {
        warnings.push(
          'This Google Takeout archive does not include Gemini chat history. In Google Takeout, select "My Activity" → "All activity data included" → "Gemini Apps" (not the separate Gemini checkbox), then export again.',
        );
      }
    } else {
      if (stat.size > MAX_SINGLE_FILE_BYTES) {
        throw new Error("This export file is larger than 180 MB.");
      }
      const rawText = await NodeFSP.readFile(trimmed, "utf8");
      conversations =
        lower.endsWith(".html") || lower.endsWith(".htm")
          ? [...parseGeminiTakeoutHtml(rawText)]
          : [...parseJsonArchiveContent(rawText, trimmed)];
    }
  }

  // Deduplicate by (source, externalId) inside the bundle and sort newest first.
  const dedupedMap = new Map<string, ParsedArchiveConversation>();
  for (const conv of conversations) {
    dedupedMap.set(`${conv.source}:${conv.externalId}`, conv);
  }
  const deduped = [...dedupedMap.values()].sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );

  const distinctSources = new Set(deduped.map((c) => c.source));
  const detectedSource: ChatArchiveSource =
    distinctSources.size === 0
      ? "unknown"
      : distinctSources.size === 1
        ? ([...distinctSources][0] as SingleArchiveSource)
        : "mixed";

  return { detectedSource, conversations: deduped, warnings };
}

function summarizeBundle(
  archivePath: string,
  bundle: ParsedChatArchiveBundle,
): ChatArchiveInspectResult {
  const countsBySource = new Map<
    SingleArchiveSource,
    { conversations: number; messages: number }
  >();
  let totalMessages = 0;
  for (const conv of bundle.conversations) {
    totalMessages += conv.messages.length;
    const prev = countsBySource.get(conv.source) ?? { conversations: 0, messages: 0 };
    countsBySource.set(conv.source, {
      conversations: prev.conversations + 1,
      messages: prev.messages + conv.messages.length,
    });
  }
  const bySource: ChatArchiveSourceCount[] = [...countsBySource.entries()].map(
    ([source, counts]) => ({
      source,
      conversations: counts.conversations,
      messages: counts.messages,
    }),
  );
  return {
    path: archivePath,
    detectedSource: bundle.detectedSource,
    conversationCount: bundle.conversations.length,
    messageCount: totalMessages,
    bySource,
    sampleTitles: bundle.conversations.slice(0, 6).map((c) => c.title),
    warnings: [...bundle.warnings],
  };
}

function deterministicArchiveThreadId(source: SingleArchiveSource, externalId: string): ThreadId {
  const digest = NodeCrypto.createHash("sha256")
    .update(`${source}\n${externalId}`)
    .digest("hex")
    .slice(0, 32);
  return ThreadId.make(`thread:archive:${digest}`);
}

const SOURCE_GROUP_LABEL: Record<SingleArchiveSource, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
};

export const inspectChatArchive = (
  input: ChatArchiveInspectInput,
): Effect.Effect<ChatArchiveInspectResult, ChatArchiveImportError> =>
  Effect.tryPromise({
    try: async () => {
      const bundle = await loadChatArchiveFromPath(input.path);
      return summarizeBundle(input.path, bundle);
    },
    catch: (cause) =>
      new ChatArchiveImportError({
        detail: cause instanceof Error ? cause.message : "Could not read chat export.",
        cause,
      }),
  });

export const importChatArchiveWithServices = (deps: {
  readonly projects: ProjectService.ProjectService["Service"];
  readonly orchestrator: Orchestrator.OrchestratorV2["Service"];
  readonly eventSink: EventSink.EventSinkV2["Service"];
  readonly settingsService: ServerSettings.ServerSettingsService["Service"];
}) =>
  Effect.fn("ChatArchiveImporter.importChatArchive")(function* (
    input: ChatArchiveImportInput,
  ): Effect.fn.Return<ChatArchiveImportResult, ChatArchiveImportError> {
    if (
      "snapshot" in input &&
      input.snapshot.messages.some((m) => !Number.isFinite(Date.parse(m.createdAt)))
    )
      return yield* new ChatArchiveImportError({ detail: "Invalid message date." });
    const sideParent = "snapshot" in input ? input.sideParent : undefined;
    if (sideParent) {
      const parent = yield* deps.orchestrator
        .getThreadRecords(sideParent, [])
        .pipe(
          Effect.mapError(
            (cause) => new ChatArchiveImportError({ detail: "Could not open parent chat.", cause }),
          ),
        );
      if (parent.thread.projectId !== input.projectId || parent.thread.deletedAt)
        return yield* new ChatArchiveImportError({ detail: "Invalid parent chat." });
    }
    const now = DateTime.formatIso(yield* DateTime.now);
    const bundle =
      "snapshot" in input
        ? {
            detectedSource: "unknown" as const,
            warnings: [],
            conversations: [
              {
                ...input.snapshot,
                source: "m3" as const,
                externalId: NodeCrypto.randomUUID(),
                createdAt: input.snapshot.messages[0]?.createdAt ?? now,
                updatedAt: now,
              },
            ],
          }
        : yield* Effect.tryPromise({
            try: () => loadChatArchiveFromPath(input.path),
            catch: (cause) =>
              new ChatArchiveImportError({
                detail: cause instanceof Error ? cause.message : "Could not read chat export.",
                cause,
              }),
          });

    if (bundle.conversations.length === 0) {
      return yield* new ChatArchiveImportError({
        detail:
          bundle.warnings[0] ??
          "No ChatGPT, Claude, or Gemini conversations were found in that file or folder. Choose the exported .zip, conversations.json, or Google Takeout Gemini folder.",
      });
    }

    // Resolve destination project (use provided projectId, or bootstrap a dedicated "Imported Chats" folder).
    const project = yield* Effect.gen(function* () {
      if (input.projectId) {
        const existing = yield* deps.projects
          .getById(input.projectId)
          .pipe(
            Effect.mapError(
              (cause) =>
                new ChatArchiveImportError({ detail: "Could not load target project.", cause }),
            ),
          );
        if (Option.isSome(existing)) return existing.value;
        if ("snapshot" in input)
          return yield* new ChatArchiveImportError({ detail: "Project no longer exists." });
      }
      const importDir = NodePath.join(NodeOS.homedir(), ".m3-code", "imported-chats");
      yield* Effect.tryPromise({
        try: () => NodeFSP.mkdir(importDir, { recursive: true }),
        catch: (cause) =>
          new ChatArchiveImportError({
            detail: "Could not prepare the Imported Chats folder.",
            cause,
          }),
      });
      const existingByRoot = yield* deps.projects
        .getByWorkspaceRoot(importDir)
        .pipe(
          Effect.mapError(
            (cause) =>
              new ChatArchiveImportError({ detail: "Could not look up Imported Chats.", cause }),
          ),
        );
      if (Option.isSome(existingByRoot)) return existingByRoot.value;
      const created = yield* deps.projects
        .bootstrap({
          commandId: CommandId.make(`chat-archive:bootstrap:${Date.now()}`),
          projectId: ProjectId.make("project:m3-imported-chats"),
          workspaceRoot: importDir,
          title: "Imported Chats",
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new ChatArchiveImportError({
                detail: "Could not create the Imported Chats project.",
                cause,
              }),
          ),
        );
      return created.project;
    });

    const settings = yield* deps.settingsService.getSettings.pipe(
      Effect.mapError(
        (cause) => new ChatArchiveImportError({ detail: "Could not read M3 settings.", cause }),
      ),
    );
    const defaultModelSelection = settings.defaultModelSelection ?? {
      instanceId: ProviderInstanceId.make("codex"),
      model: DEFAULT_MODEL,
    };

    const toImport =
      "maxConversations" in input && input.maxConversations !== undefined
        ? bundle.conversations.slice(0, input.maxConversations)
        : bundle.conversations;

    let copiedId: ThreadId | undefined;
    let importedCount = 0;
    let skippedCount = 0;

    for (const conv of toImport) {
      const threadId =
        conv.source === "m3"
          ? ThreadId.make(conv.externalId)
          : deterministicArchiveThreadId(conv.source, conv.externalId);
      if (conv.source === "m3") copiedId = threadId;
      const existing = yield* Effect.option(deps.orchestrator.getThreadRecords(threadId, []));
      if (Option.isSome(existing)) {
        skippedCount += 1;
        continue;
      }

      const createdAt = DateTime.makeUnsafe(conv.createdAt);
      const updatedAt = DateTime.makeUnsafe(conv.updatedAt);
      const sanitizedTitle =
        conv.title
          .replace(/[\r\n\t]+/g, " ")
          .replace(/\s{2,}/g, " ")
          .trim() || "Imported chat";
      const appThread: OrchestrationV2AppThread = {
        createdBy: "system",
        creationSource: "server",
        id: threadId,
        projectId: project.id,
        title: sanitizedTitle,
        group:
          conv.source === "m3"
            ? null
            : { id: `archive-${conv.source}`, name: SOURCE_GROUP_LABEL[conv.source] },
        providerInstanceId: defaultModelSelection.instanceId,
        modelSelection: defaultModelSelection,
        runtimeMode: DEFAULT_RUNTIME_MODE,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
        linkedPullRequest: null,
        branchPullRequest: null,
        activeProviderThreadId: null,
        historyOrigin: "v1_import",
        lineage: sideParent
          ? {
              parentThreadId: sideParent,
              relationshipToParent: "fork",
              rootThreadId: sideParent,
              sideChat: true,
            }
          : {
              parentThreadId: null,
              relationshipToParent: null,
              rootThreadId: threadId,
            },
        forkedFrom: null,
        createdAt,
        updatedAt,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        unsettledAt: null,
        snoozedUntil: null,
        snoozedAt: null,
        pinnedAt: null,
        pinOrderKey: null,
        activeOrderKey: null,
        lastVisitedAt: null,
        deletedAt: null,
      };

      const messageEvents = conv.messages.flatMap((message, index) =>
        ImportedHistory.importedMessageEvents({
          prefix: ARCHIVE_EVENT_PREFIX,
          threadId,
          index,
          message,
        }),
      );

      yield* deps.eventSink
        .write({
          events: [
            {
              id: EventId.make(`${ARCHIVE_EVENT_PREFIX}:thread:${threadId}:created`),
              type: "thread.created",
              threadId,
              providerInstanceId: defaultModelSelection.instanceId,
              occurredAt: createdAt,
              payload: appThread,
            },
            ...messageEvents,
          ],
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new ChatArchiveImportError({
                detail: `Could not save imported thread "${conv.title}".`,
                cause,
              }),
          ),
        );
      importedCount += 1;
    }

    return {
      projectId: project.id,
      projectTitle: project.title,
      ...(copiedId ? { threadId: copiedId } : {}),
      detectedSource: bundle.detectedSource,
      importedCount,
      skippedCount,
      totalFound: bundle.conversations.length,
      warnings: [...bundle.warnings],
    };
  });
