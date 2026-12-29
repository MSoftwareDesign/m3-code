import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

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

export const ChatArchiveSnapshot = Schema.Struct({
  title: TrimmedNonEmptyString,
  messages: Schema.Array(
    Schema.Struct({
      role: Schema.Literals(["user", "assistant"]),
      text: Schema.String,
      createdAt: IsoDateTime,
    }),
  ),
});
export type ChatArchiveSnapshot = typeof ChatArchiveSnapshot.Type;
export const ChatArchiveImportInput = Schema.Union([
  Schema.Struct({
    path: TrimmedNonEmptyString,
    projectId: Schema.optionalKey(ProjectId),
    maxConversations: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  }),
  Schema.Struct({
    projectId: ProjectId,
    snapshot: ChatArchiveSnapshot,
    sideParent: Schema.optionalKey(ThreadId),
  }),
]);
export type ChatArchiveImportInput = typeof ChatArchiveImportInput.Type;

export const ChatArchiveImportResult = Schema.Struct({
  projectId: ProjectId,
  projectTitle: Schema.String,
  threadId: Schema.optionalKey(ThreadId),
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
