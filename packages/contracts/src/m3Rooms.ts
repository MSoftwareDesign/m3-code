import * as Schema from "effect/Schema";
const id = Schema.String.check(
  Schema.isPattern(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/),
);
const label = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
export const RoomEntry = Schema.Struct({
  id,
  room: id,
  chat: id,
  at: Schema.Int,
  author: label,
  participant: Schema.optional(id),
  color: Schema.optional(Schema.Int.check(Schema.isBetween({minimum:0,maximum:7}))),
  parentChat: Schema.optional(id),
  model: Schema.String.check(Schema.isMaxLength(200)),
  kind: Schema.Literals(["invite", "question", "reply", "message", "side"]),
  text: Schema.String.check(Schema.isMaxLength(80000)),
  chats: Schema.optional(
    Schema.Array(
      Schema.Struct({ id, title: label, history: Schema.String.check(Schema.isMaxLength(24000)) }),
    ).check(Schema.isMaxLength(20)),
  ),
  attachments: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
        name: label,
      }),
    ).check(Schema.isMaxLength(20)),
  ),
});
export type RoomEntry = typeof RoomEntry.Type;
export const RoomRequest = Schema.Union([
  Schema.Struct({ action: Schema.Literals(["connect", "drive", "disconnect","trash"]) }),
  Schema.Struct({ action: Schema.Literal("sync"), cursor: Schema.optional(Schema.String) }),
  Schema.Struct({
    action: Schema.Literals(["files", "workspace", "upload","access","organize"]),
    folder: Schema.String,
    room: id,
  }),
  Schema.Struct({
    action: Schema.Literals(["download","stage","restore"]),
    room: id,
    folder: Schema.String,
    file: Schema.String,
  }),
  Schema.Struct({
    action: Schema.Literal("uploadBytes"),
    room: id,
    folder: Schema.String,
    name: label,
    mimeType: Schema.optional(Schema.String.check(Schema.isMaxLength(150))),
    bytes: Schema.Uint8Array,
  }),
  Schema.Struct({ action: Schema.Literal("write"), folder: Schema.String, entry: RoomEntry }),
]);
export type RoomRequest = typeof RoomRequest.Type;
export const RoomResponse = Schema.Struct({
  folder: Schema.NullOr(Schema.String),
  entries: Schema.Array(RoomEntry),
  cursor: Schema.optional(Schema.String),
  unchanged: Schema.optional(Schema.Boolean),
  driveEmail: Schema.optional(Schema.String),
  attachments: Schema.optional(
    Schema.Array(Schema.Struct({ room: id, id: Schema.String, name: Schema.String })),
  ),
  uploaded: Schema.optional(Schema.Struct({ room: id, id: Schema.String, name: Schema.String })),
  permissions:Schema.optional(Schema.Array(Schema.Struct({label:Schema.String,role:Schema.String}))),
  deleted:Schema.optional(Schema.Array(Schema.Struct({room:id,file:Schema.String,label:Schema.String}))),
  path: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
});
export type RoomResponse = typeof RoomResponse.Type;
