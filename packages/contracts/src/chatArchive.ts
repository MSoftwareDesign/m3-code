import * as Schema from "effect/Schema";

import { ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const ChatArchiveSource = Schema.Literals([
  "chatgpt",
  "claude",
  "gemini",
  "mixed",
  "unknown",
]);
export type ChatArchiveSource = typeof ChatArchiveSource.Type;

export const ChatArchiveInspectInput = Schema.Struct({
  path: TrimmedNonEmptyString,
});
export type ChatArchiveInspectInput = typeof ChatArchiveInspectInput.Type;

export const ChatArchiveSourceCount = Schema.Struct({
  source: Schema.Literals(["chatgpt", "claude", "gemini"]),
  conversations: Schema.Number,
  messages: Schema.Number,
});
export type ChatArchiveSourceCount = typeof ChatArchiveSourceCount.Type;

export const ChatArchiveInspectResult = Schema.Struct({
  path: Schema.String,
  detectedSource: ChatArchiveSource,
  conversationCount: Schema.Number,
  messageCount: Schema.Number,
  bySource: Schema.Array(ChatArchiveSourceCount),
  sampleTitles: Schema.Array(Schema.String),
  warnings: Schema.Array(Schema.String),
});
export type ChatArchiveInspectResult = typeof ChatArchiveInspectResult.Type;

export const ChatArchiveImportInput = Schema.Struct({
  path: TrimmedNonEmptyString,
  projectId: Schema.optionalKey(ProjectId),
  maxConversations: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});
export type ChatArchiveImportInput = typeof ChatArchiveImportInput.Type;

export const ChatArchiveImportResult = Schema.Struct({
  projectId: ProjectId,
  projectTitle: Schema.String,
  detectedSource: ChatArchiveSource,
  importedCount: Schema.Number,
  skippedCount: Schema.Number,
  totalFound: Schema.Number,
  warnings: Schema.Array(Schema.String),
});
export type ChatArchiveImportResult = typeof ChatArchiveImportResult.Type;

export class ChatArchiveImportError extends Schema.TaggedError<ChatArchiveImportError>()(
  "ChatArchiveImportError",
  {
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}
