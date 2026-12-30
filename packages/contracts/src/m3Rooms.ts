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
  email: Schema.optional(Schema.String.check(Schema.isMaxLength(320))),
  participant: Schema.optional(id),
  color: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 }))),
  parentChat: Schema.optional(id),
  model: Schema.String.check(Schema.isMaxLength(200)),
  scope: Schema.optional(Schema.Literals(["project", "chat"])),
  kind: Schema.Literals([
    "invite",
    "question",
    "reply",
    "message",
    "side",
    "chat",
    "delete",
    "rename",
  ]),
  streaming: Schema.optional(Schema.Boolean),
  editedAt: Schema.optional(Schema.Int),
  deleted: Schema.optional(Schema.Boolean),
  text: Schema.String.check(Schema.isMaxLength(200000)),
  chats: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id,
        title: label,
        history: Schema.String.check(Schema.isMaxLength(25000000)),
      }),
    ),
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
  Schema.Struct({
    action: Schema.Literals(["connect", "drive", "addDriveAccount", "disconnect", "trash"]),
  }),
  Schema.Struct({
    action: Schema.Literals(["switchDriveAccount", "removeDriveAccount"]),
    account: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  }),
  Schema.Struct({
    action: Schema.Literal("setDefaultDriveFolder"),
    defaultFolder: Schema.String.check(Schema.isMaxLength(500)),
  }),
  Schema.Struct({
    action: Schema.Literals(["prepareOutputs", "publishOutputs"]),
    folder: Schema.String,
    room: id,
    turn: id,
  }),
  Schema.Struct({
    action: Schema.Literal("sync"),
    cursor: Schema.optional(Schema.String),
    restoreLinks: Schema.optional(
      Schema.Struct({
        accountFolder: Schema.String,
        folders: Schema.Array(
          Schema.Struct({
            room: id,
            folderId: Schema.String.check(Schema.isPattern(/^[-_a-zA-Z0-9]{1,200}$/)),
          }),
        ),
      }),
    ),
  }),
  Schema.Struct({
    action: Schema.Literals(["files", "workspace", "upload", "access", "organize", "deleteRoom"]),
    folder: Schema.String,
    room: id,
  }),
  Schema.Struct({
    action: Schema.Literal("shareEmail"),
    folder: Schema.String,
    room: id,
    email: Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(320)),
    role: Schema.optional(Schema.Literals(["writer", "reader"])),
  }),
  Schema.Struct({
    action: Schema.Literals([
      "removeAccess",
      "transferOwnership",
      "cancelOwnershipTransfer",
      "acceptOwnership",
    ]),
    folder: Schema.String,
    room: id,
    permissionId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  }),
  Schema.Struct({
    action: Schema.Literal("updateRole"),
    folder: Schema.String,
    room: id,
    permissionId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
    role: Schema.Literals(["writer", "reader"]),
  }),
  Schema.Struct({
    action: Schema.Literal("setLinkAccess"),
    folder: Schema.String,
    room: id,
    anyone: Schema.Boolean,
    role: Schema.optional(Schema.Literals(["writer", "reader"])),
  }),
  Schema.Struct({
    action: Schema.Literal("openLink"),
    folder: Schema.String,
    link: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
  }),
  Schema.Struct({
    action: Schema.Literals(["download", "stage", "restore"]),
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
  driveAccounts: Schema.optional(
    Schema.Array(
      Schema.Struct({
        account: Schema.String,
        email: Schema.String,
        active: Schema.Boolean,
        defaultFolder: Schema.optional(Schema.String),
      }),
    ),
  ),
  defaultDriveFolder: Schema.optional(Schema.String),
  attachments: Schema.optional(
    Schema.Array(Schema.Struct({ room: id, id: Schema.String, name: Schema.String })),
  ),
  uploaded: Schema.optional(Schema.Struct({ room: id, id: Schema.String, name: Schema.String })),
  permissions: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.optional(Schema.String),
        label: Schema.String,
        email: Schema.optional(Schema.String),
        role: Schema.String,
        type: Schema.optional(Schema.String),
        pendingOwner: Schema.optional(Schema.Boolean),
        photoLink: Schema.optional(Schema.String),
      }),
    ),
  ),
  anyoneWithLink: Schema.optional(Schema.Boolean),
  linkRole: Schema.optional(Schema.Literals(["writer", "reader"])),
  driveFolderId: Schema.optional(Schema.String),
  openedRoom: Schema.optional(Schema.Struct({ room: id, chat: Schema.optional(id) })),
  deleted: Schema.optional(
    Schema.Array(Schema.Struct({ room: id, file: Schema.String, label: Schema.String })),
  ),
  path: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
});
export type RoomResponse = typeof RoomResponse.Type;
