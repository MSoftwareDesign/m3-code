import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as SqlClient from "effect/sql/SqlClient";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect, it } from "vitest";

import {
  clearUnlockedVaultKeysForTests,
  getVaultFilePath,
  isThreadVaultLocked,
  listVaultState,
  LOCKED_CHAT_MASKED_TITLE,
  removePrivateThreadVault,
  sealPrivateThread,
  unsealPrivateThread,
} from "./privateThreadVault.ts";
import { clearPrivateThreadsCacheForTests } from "./privateThreads.ts";

describe("privateThreadVault (AES-256-GCM + scrypt at-rest encryption)", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    clearUnlockedVaultKeysForTests();
    clearPrivateThreadsCacheForTests();
    for (const dir of tempDirs.splice(0)) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("seals plaintext rows out of SQLite, rejects wrong passwords, and restores losslessly on unlock", async () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "m3-vault-test-"));
    tempDirs.push(tmpDir);
    const dbPath = NodePath.join(tmpDir, "statev2.sqlite");

    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, title TEXT)`;
        yield* sql`CREATE TABLE orchestration_v2_projection_messages (id TEXT PRIMARY KEY, thread_id TEXT, text TEXT)`;
        yield* sql`INSERT INTO orchestration_v2_projection_threads (thread_id, title) VALUES ('t-secret', 'Tax Strategy 2026')`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages (id, thread_id, text) VALUES ('m-1', 't-secret', 'Super secret financial details 12345')`;

        const sealedState = yield* sealPrivateThread({
          sql,
          stateDir: tmpDir,
          threadId: "t-secret",
          password: "correct-horse-battery",
          maskTitle: true,
        });
        expect(sealedState.lockedThreadIds).toEqual(["t-secret"]);
        expect(isThreadVaultLocked(tmpDir, "t-secret")).toBe(true);

        // Plaintext message must be completely gone from SQLite and title masked.
        const afterSealMsgs = yield* sql<{ text: string }>`
          SELECT text FROM orchestration_v2_projection_messages WHERE thread_id = 't-secret'
        `;
        expect(afterSealMsgs).toEqual([]);
        const afterSealThread = yield* sql<{ title: string }>`
          SELECT title FROM orchestration_v2_projection_threads WHERE thread_id = 't-secret'
        `;
        expect(afterSealThread[0]?.title).toBe(LOCKED_CHAT_MASKED_TITLE);

        // Vault file must exist and NOT contain plaintext.
        const vaultRaw = NodeFS.readFileSync(getVaultFilePath(tmpDir, "t-secret"), "utf8");
        expect(vaultRaw).not.toContain("Super secret financial details");
        expect(vaultRaw).not.toContain("Tax Strategy 2026");

        // Wrong password must fail cleanly without restoring data.
        const wrongExit = yield* Effect.exit(
          unsealPrivateThread({
            sql,
            stateDir: tmpDir,
            threadId: "t-secret",
            password: "wrong-password",
          }),
        );
        expect(wrongExit._tag).toBe("Failure");
        expect(isThreadVaultLocked(tmpDir, "t-secret")).toBe(true);

        // Correct password restores both message and original title.
        const unsealed = yield* unsealPrivateThread({
          sql,
          stateDir: tmpDir,
          threadId: "t-secret",
          password: "correct-horse-battery",
        });
        expect(unsealed.lockedThreadIds).toEqual([]);
        expect(unsealed.unlockedThreadIds).toEqual(["t-secret"]);
        expect(unsealed.restoredTitle).toBe("Tax Strategy 2026");

        const restoredMsgs = yield* sql<{ text: string }>`
          SELECT text FROM orchestration_v2_projection_messages WHERE thread_id = 't-secret'
        `;
        expect(restoredMsgs.map((r) => r.text)).toEqual(["Super secret financial details 12345"]);

        // Re-locking without re-supplying password uses the in-memory key and encrypts new messages too.
        yield* sql`INSERT INTO orchestration_v2_projection_messages (id, thread_id, text) VALUES ('m-2', 't-secret', 'Follow-up secret note')`;
        const relocked = yield* sealPrivateThread({
          sql,
          stateDir: tmpDir,
          threadId: "t-secret",
        });
        expect(relocked.lockedThreadIds).toEqual(["t-secret"]);
        expect(relocked.unlockedThreadIds).toEqual([]);

        // Removing encryption verifies password and deletes the vault file.
        const removed = yield* removePrivateThreadVault({
          sql,
          stateDir: tmpDir,
          threadId: "t-secret",
          password: "correct-horse-battery",
        });
        expect(removed).toEqual({ lockedThreadIds: [], unlockedThreadIds: [] });
        expect(NodeFS.existsSync(getVaultFilePath(tmpDir, "t-secret"))).toBe(false);
        const finalMsgs = yield* sql<{ text: string }>`
          SELECT text FROM orchestration_v2_projection_messages WHERE thread_id = 't-secret' ORDER BY id
        `;
        expect(finalMsgs.map((r) => r.text)).toEqual([
          "Super secret financial details 12345",
          "Follow-up secret note",
        ]);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath }))),
    );
  });
});
