import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { setThreadPrivate } from "./privateThreads.ts";

export const LOCKED_THREADS_DIRNAME = "locked-threads";
export const LOCKED_CHAT_MASKED_TITLE = "Locked chat";

const VAULT_FORMAT_VERSION = 1;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const IV_BYTES = 12;

// All thread-content SQLite tables to encrypt and wipe when sealing a chat.
// `orchestration_v2_projection_threads` keeps a minimal stub row so the chat stays in its sidebar folder.
const VAULT_TABLES = [
  "orchestration_v2_events",
  "orchestration_v2_projection_messages",
  "orchestration_v2_projection_turn_items",
  "orchestration_v2_projection_turn_item_counts",
  "orchestration_v2_projection_thread_item_counts",
  "orchestration_v2_turn_item_positions",
  "orchestration_v2_projection_plans",
  "orchestration_v2_projection_runtime_requests",
  "orchestration_v2_projection_provider_turns",
  "orchestration_v2_projection_provider_threads",
  "orchestration_v2_projection_provider_sessions",
  "orchestration_v2_projection_nodes",
  "orchestration_v2_projection_run_attempts",
  "orchestration_v2_projection_runs",
  "orchestration_v2_projection_checkpoints",
  "orchestration_v2_projection_checkpoint_scopes",
  "orchestration_v2_projection_context_handoffs",
  "orchestration_v2_command_receipts",
  "orchestration_v2_effect_outbox",
] as const;

interface VaultFileEnvelope {
  readonly version: 1;
  readonly kdf: "scrypt";
  readonly n: number;
  readonly r: number;
  readonly p: number;
  readonly salt: string;
  readonly iv: string;
  readonly tag: string;
  readonly ciphertext: string;
  readonly maskTitle: boolean;
  readonly sealedAt: string;
}

interface VaultPlaintextPayload {
  readonly version: 1;
  readonly threadId: string;
  readonly title: string | null;
  readonly tables: Record<string, ReadonlyArray<Record<string, unknown>>>;
}

interface UnlockedVaultEntry {
  readonly key: Buffer;
  readonly salt: Buffer;
  readonly maskTitle: boolean;
  readonly unlockedAt: number;
}

// Keys live strictly in process memory while unlocked and are zeroed on re-lock or shutdown.
const unlockedVaultKeys = new Map<string, UnlockedVaultEntry>();

function isValidThreadId(threadId: string): boolean {
  return threadId.length > 0 && threadId.length <= 256 && !/[/\\]|\.\./.test(threadId);
}

export function getLockedThreadsDir(stateDir: string): string {
  return NodePath.join(stateDir, LOCKED_THREADS_DIRNAME);
}

export function getVaultFilePath(stateDir: string, threadId: string): string {
  if (!isValidThreadId(threadId)) {
    throw new Error("Invalid thread ID for vault path.");
  }
  return NodePath.join(getLockedThreadsDir(stateDir), `${threadId}.vault`);
}

function deriveKey(password: string, salt: Buffer): Buffer {
  return NodeCrypto.scryptSync(password, salt, KEY_BYTES, SCRYPT_PARAMS);
}

function encryptVaultPayload(
  payload: VaultPlaintextPayload,
  key: Buffer,
  salt: Buffer,
  maskTitle: boolean,
): VaultFileEnvelope {
  const iv = NodeCrypto.randomBytes(IV_BYTES);
  const cipher = NodeCrypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    version: VAULT_FORMAT_VERSION,
    kdf: "scrypt",
    n: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    maskTitle,
    sealedAt: new Date().toISOString(),
  };
}

function decryptVaultEnvelope(
  envelope: VaultFileEnvelope,
  password: string,
): { readonly payload: VaultPlaintextPayload; readonly key: Buffer; readonly salt: Buffer } {
  if (envelope.version !== VAULT_FORMAT_VERSION || envelope.kdf !== "scrypt") {
    throw new Error("Unsupported vault format.");
  }
  const salt = Buffer.from(envelope.salt, "base64");
  const iv = Buffer.from(envelope.iv, "base64");
  const tag = Buffer.from(envelope.tag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");
  const key = NodeCrypto.scryptSync(password, salt, KEY_BYTES, {
    N: envelope.n || SCRYPT_PARAMS.N,
    r: envelope.r || SCRYPT_PARAMS.r,
    p: envelope.p || SCRYPT_PARAMS.p,
  });
  try {
    const decipher = NodeCrypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      "utf8",
    );
    const payload = JSON.parse(plaintext) as VaultPlaintextPayload;
    return { payload, key, salt };
  } catch {
    key.fill(0);
    throw new Error("Incorrect password.");
  }
}

function clearUnlockedKey(threadId: string): void {
  const existing = unlockedVaultKeys.get(threadId);
  if (existing) {
    existing.key.fill(0);
    unlockedVaultKeys.delete(threadId);
  }
}

export function listVaultState(stateDir: string | undefined): {
  readonly lockedThreadIds: ReadonlyArray<string>;
  readonly unlockedThreadIds: ReadonlyArray<string>;
} {
  const unlockedThreadIds = [...unlockedVaultKeys.keys()].toSorted();
  if (!stateDir) return { lockedThreadIds: [], unlockedThreadIds };
  const dir = getLockedThreadsDir(stateDir);
  if (!NodeFS.existsSync(dir)) return { lockedThreadIds: [], unlockedThreadIds };
  try {
    const lockedThreadIds: string[] = [];
    for (const entry of NodeFS.readdirSync(dir)) {
      if (!entry.endsWith(".vault")) continue;
      const threadId = entry.slice(0, -".vault".length);
      if (threadId && !unlockedVaultKeys.has(threadId)) {
        lockedThreadIds.push(threadId);
      }
    }
    return { lockedThreadIds: lockedThreadIds.toSorted(), unlockedThreadIds };
  } catch {
    return { lockedThreadIds: [], unlockedThreadIds };
  }
}

export function isThreadVaultLocked(stateDir: string | undefined, threadId: string): boolean {
  if (!stateDir || !isValidThreadId(threadId)) return false;
  if (unlockedVaultKeys.has(threadId)) return false;
  return NodeFS.existsSync(getVaultFilePath(stateDir, threadId));
}

function isSafeSqlIdentifier(name: string): boolean {
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name);
}

const sealWithKey = Effect.fn("orchestrationV2.privateThreadVault.sealWithKey")(function* (input: {
  readonly sql: SqlClient.SqlClient;
  readonly stateDir: string;
  readonly threadId: string;
  readonly key: Buffer;
  readonly salt: Buffer;
  readonly maskTitle: boolean;
}) {
  const { sql, stateDir, threadId, key, salt, maskTitle } = input;
  const safeQuery = <T>(effect: Effect.Effect<ReadonlyArray<T>, unknown>) =>
    effect.pipe(Effect.catchCause(() => Effect.succeed([] as ReadonlyArray<T>)));
  const safeExec = (effect: Effect.Effect<unknown, unknown>) =>
    effect.pipe(Effect.catchCause(() => Effect.void));

  const titleRows = yield* safeQuery<{ readonly title?: unknown }>(
    sql`SELECT title FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId} LIMIT 1`,
  );
  const originalTitle = typeof titleRows[0]?.title === "string" ? titleRows[0].title : null;

  const tables: Record<string, ReadonlyArray<Record<string, unknown>>> = {};
  for (const table of VAULT_TABLES) {
    const rows = yield* safeQuery<Record<string, unknown>>(
      sql.unsafe(`SELECT * FROM "${table}" WHERE thread_id = ?`, [threadId]),
    );
    if (rows.length > 0) {
      tables[table] = rows;
    }
  }

  const envelope = encryptVaultPayload(
    { version: VAULT_FORMAT_VERSION, threadId, title: originalTitle, tables },
    key,
    salt,
    maskTitle,
  );

  const vaultDir = getLockedThreadsDir(stateDir);
  const vaultPath = getVaultFilePath(stateDir, threadId);
  yield* Effect.tryPromise(async () => {
    await NodeFSP.mkdir(vaultDir, { recursive: true, mode: 0o700 });
    const tmp = `${vaultPath}.tmp.${process.pid}.${Date.now()}`;
    await NodeFSP.writeFile(tmp, `${JSON.stringify(envelope)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await NodeFSP.rename(tmp, vaultPath);
  });

  // Wipe plaintext rows from SQLite in a single transaction once the encrypted vault is safely on disk.
  yield* sql.withTransaction(
    Effect.gen(function* () {
      for (const table of VAULT_TABLES) {
        yield* safeExec(sql.unsafe(`DELETE FROM "${table}" WHERE thread_id = ?`, [threadId]));
      }
      if (maskTitle) {
        yield* safeExec(
          sql`UPDATE orchestration_v2_projection_threads SET title = ${LOCKED_CHAT_MASKED_TITLE} WHERE thread_id = ${threadId}`,
        );
      }
    }),
  );

  // Ensure the thread is also marked Private Mode so cloud agents & handoff stay blocked.
  setThreadPrivate(stateDir, threadId, true);
  clearUnlockedKey(threadId);
  return listVaultState(stateDir);
});

export const sealPrivateThread = Effect.fn("orchestrationV2.privateThreadVault.seal")(
  function* (input: {
    readonly sql: SqlClient.SqlClient;
    readonly stateDir: string;
    readonly threadId: string;
    readonly password?: string | undefined;
    readonly maskTitle?: boolean | undefined;
  }) {
    const { sql, stateDir, threadId, password, maskTitle } = input;
    if (!isValidThreadId(threadId)) {
      return yield* Effect.fail(new Error("Invalid thread ID."));
    }
    const existing = unlockedVaultKeys.get(threadId);
    if (!password && existing) {
      return yield* sealWithKey({
        sql,
        stateDir,
        threadId,
        key: existing.key,
        salt: existing.salt,
        maskTitle: maskTitle ?? existing.maskTitle,
      });
    }
    if (!password || password.length < 4) {
      return yield* Effect.fail(new Error("Password must be at least 4 characters."));
    }
    const salt = NodeCrypto.randomBytes(SALT_BYTES);
    const key = deriveKey(password, salt);
    try {
      return yield* sealWithKey({
        sql,
        stateDir,
        threadId,
        key,
        salt,
        maskTitle: maskTitle ?? true,
      });
    } finally {
      key.fill(0);
    }
  },
);

export const unsealPrivateThread = Effect.fn("orchestrationV2.privateThreadVault.unseal")(
  function* (input: {
    readonly sql: SqlClient.SqlClient;
    readonly stateDir: string;
    readonly threadId: string;
    readonly password: string;
  }) {
    const { sql, stateDir, threadId, password } = input;
    if (!isValidThreadId(threadId)) {
      return yield* Effect.fail(new Error("Invalid thread ID."));
    }
    const vaultPath = getVaultFilePath(stateDir, threadId);
    if (!NodeFS.existsSync(vaultPath)) {
      return yield* Effect.fail(new Error("This chat is not locked."));
    }
    const raw = yield* Effect.tryPromise(() => NodeFSP.readFile(vaultPath, "utf8"));
    const envelope = JSON.parse(raw) as VaultFileEnvelope;
    const { payload, key, salt } = yield* Effect.try({
      try: () => decryptVaultEnvelope(envelope, password),
      catch: (err) => (err instanceof Error ? err : new Error("Incorrect password.")),
    });

    const safeExec = (effect: Effect.Effect<unknown, unknown>) =>
      effect.pipe(Effect.catchCause(() => Effect.void));

    yield* sql.withTransaction(
      Effect.gen(function* () {
        for (const table of VAULT_TABLES) {
          const rows = payload.tables[table];
          if (!Array.isArray(rows) || rows.length === 0) continue;
          for (const row of rows) {
            const cols = Object.keys(row).filter(isSafeSqlIdentifier);
            if (cols.length === 0) continue;
            const colList = cols.map((c) => `"${c}"`).join(", ");
            const placeholders = cols.map(() => "?").join(", ");
            const values = cols.map((c) => row[c]);
            yield* safeExec(
              sql.unsafe(
                `INSERT OR REPLACE INTO "${table}" (${colList}) VALUES (${placeholders})`,
                values,
              ),
            );
          }
        }
        if (payload.title !== null) {
          yield* safeExec(
            sql`UPDATE orchestration_v2_projection_threads SET title = ${payload.title} WHERE thread_id = ${threadId}`,
          );
        }
      }),
    );

    clearUnlockedKey(threadId);
    unlockedVaultKeys.set(threadId, {
      key,
      salt,
      maskTitle: envelope.maskTitle,
      unlockedAt: Date.now(),
    });
    return {
      ...listVaultState(stateDir),
      restoredTitle: payload.title,
    };
  },
);

export const removePrivateThreadVault = Effect.fn("orchestrationV2.privateThreadVault.remove")(
  function* (input: {
    readonly sql: SqlClient.SqlClient;
    readonly stateDir: string;
    readonly threadId: string;
    readonly password?: string | undefined;
  }) {
    const { sql, stateDir, threadId, password } = input;
    if (!isValidThreadId(threadId)) {
      return yield* Effect.fail(new Error("Invalid thread ID."));
    }
    const vaultPath = getVaultFilePath(stateDir, threadId);
    if (!unlockedVaultKeys.has(threadId) && NodeFS.existsSync(vaultPath)) {
      if (!password) {
        return yield* Effect.fail(new Error("Password is required to remove encryption."));
      }
      yield* unsealPrivateThread({ sql, stateDir, threadId, password });
    }
    clearUnlockedKey(threadId);
    yield* Effect.tryPromise(() => NodeFSP.rm(vaultPath, { force: true })).pipe(
      Effect.catchCause(() => Effect.void),
    );
    return listVaultState(stateDir);
  },
);

export const relockAllUnlockedPrivateThreads = Effect.fn(
  "orchestrationV2.privateThreadVault.relockAll",
)(function* (input: { readonly sql: SqlClient.SqlClient; readonly stateDir: string }) {
  const unlockedIds = [...unlockedVaultKeys.keys()];
  for (const threadId of unlockedIds) {
    yield* sealPrivateThread({
      sql: input.sql,
      stateDir: input.stateDir,
      threadId,
    }).pipe(Effect.catchCause(() => Effect.void));
  }
});

export function clearUnlockedVaultKeysForTests(): void {
  for (const entry of unlockedVaultKeys.values()) {
    entry.key.fill(0);
  }
  unlockedVaultKeys.clear();
}
