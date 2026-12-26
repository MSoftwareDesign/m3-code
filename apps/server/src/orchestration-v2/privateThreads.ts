import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const PRIVATE_THREADS_FILENAME = "private-threads.json";

export const PRIVATE_MODE_CLOUD_BLOCKED_TITLE = "Private Mode blocked cloud model";
export const PRIVATE_MODE_CLOUD_BLOCKED_MESSAGE =
  "This chat is locked to Private Mode (local LM Studio models only). Select a local LM Studio model or unlock Private Mode in the chat header.";
export const PRIVATE_MODE_MCP_READ_DENIED_MESSAGE =
  "This thread is locked in Private Mode and cannot be read by cloud agents.";
export const PRIVATE_MODE_HANDOFF_DENIED_MESSAGE =
  "This chat is locked to Private Mode and cannot be handed off to another machine.";

interface CachedPrivateThreads {
  readonly mtimeMs: number;
  readonly size: number;
  readonly ids: ReadonlySet<string>;
}

const cacheByPath = new Map<string, CachedPrivateThreads>();

export function getPrivateThreadsPath(stateDir: string): string {
  return NodePath.join(stateDir, PRIVATE_THREADS_FILENAME);
}

/**
 * Only genuine local LM Studio models (`lmstudio/*`) are permitted inside a Private Mode chat.
 * OpenCode's catalog can also expose cloud models (e.g. `opencode/big-pickle`) under the same
 * `opencode_lm_studio` provider instance, so we strictly require the `lmstudio/` model prefix.
 */
export function isLocalPrivateModelSelection(
  _providerInstanceId: string | null | undefined,
  model: string | null | undefined,
): boolean {
  if (typeof model !== "string") return false;
  return model.trim().toLowerCase().startsWith("lmstudio/");
}

function parsePrivateThreadsJson(raw: string): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new Set();
    const record = parsed as { readonly threadIds?: unknown };
    if (!Array.isArray(record.threadIds)) return new Set();
    const ids = new Set<string>();
    for (const entry of record.threadIds) {
      if (typeof entry === "string" && entry.trim().length > 0) {
        ids.add(entry.trim());
      }
    }
    return ids;
  } catch {
    return new Set();
  }
}

export function readPrivateThreadIds(stateDir: string | undefined): ReadonlySet<string> {
  if (!stateDir) return new Set();
  const filePath = getPrivateThreadsPath(stateDir);
  try {
    const stat = NodeFS.statSync(filePath);
    const cached = cacheByPath.get(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.ids;
    }
    const raw = NodeFS.readFileSync(filePath, "utf8");
    const ids = parsePrivateThreadsJson(raw);
    cacheByPath.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, ids });
    return ids;
  } catch {
    cacheByPath.delete(filePath);
    return new Set();
  }
}

export function isThreadPrivate(
  stateDir: string | undefined,
  threadId: string | null | undefined,
): boolean {
  if (!stateDir || !threadId) return false;
  return readPrivateThreadIds(stateDir).has(threadId);
}

export function setThreadPrivate(
  stateDir: string,
  threadId: string,
  isPrivate: boolean,
): ReadonlyArray<string> {
  const trimmedId = threadId.trim();
  const filePath = getPrivateThreadsPath(stateDir);
  const next = new Set(readPrivateThreadIds(stateDir));
  if (trimmedId.length > 0) {
    if (isPrivate) next.add(trimmedId);
    else next.delete(trimmedId);
  }
  const threadIds = [...next].toSorted();
  NodeFS.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const serialized = `${JSON.stringify({ version: 1, threadIds }, null, 2)}\n`;
  NodeFS.writeFileSync(tempPath, serialized, { encoding: "utf8", mode: 0o600 });
  NodeFS.renameSync(tempPath, filePath);
  try {
    const stat = NodeFS.statSync(filePath);
    cacheByPath.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, ids: new Set(threadIds) });
  } catch {
    cacheByPath.delete(filePath);
  }
  return threadIds;
}

export function clearPrivateThreadsCacheForTests(): void {
  cacheByPath.clear();
}

/**
 * Permanently wipes a thread from SQLite (`statev2.sqlite`) and removes any thread-scoped
 * attachments on disk, bypassing the 30-day soft-delete Recently Deleted retention.
 */
export const purgePrivateThreadData = Effect.fn("orchestrationV2.privateThreads.purge")(
  function* (input: {
    readonly sql: SqlClient.SqlClient;
    readonly stateDir: string;
    readonly attachmentsDir: string;
    readonly threadId: string;
  }) {
    const { sql, stateDir, attachmentsDir, threadId } = input;
    const safeDelete = (statement: Effect.Effect<unknown, unknown>) =>
      statement.pipe(Effect.catchCause(() => Effect.void));

    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_context_handoffs WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_context_transfers WHERE source_thread_id = ${threadId} OR target_thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_checkpoints WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_checkpoint_scopes WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_turn_items WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_turn_item_counts WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_thread_item_counts WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_turn_item_positions WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_plans WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_messages WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_runtime_requests WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_provider_turns WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_provider_threads WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_provider_sessions WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_subagents WHERE thread_id = ${threadId} OR child_thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_nodes WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_run_attempts WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_runs WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_command_receipts WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_effect_outbox WHERE thread_id = ${threadId}`,
        );
        yield* safeDelete(sql`DELETE FROM orchestration_v2_events WHERE thread_id = ${threadId}`);
        yield* safeDelete(
          sql`DELETE FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId}`,
        );
      }),
    );

    // Best-effort removal of attachment files belonging strictly to this thread ID.
    yield* Effect.tryPromise(async () => {
      if (!NodeFS.existsSync(attachmentsDir)) return;
      const prefix = `${threadId}-`;
      const entries = await NodeFSP.readdir(attachmentsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.name.startsWith(prefix)) continue;
        const candidate = NodePath.join(attachmentsDir, entry.name);
        if (NodePath.dirname(candidate) !== NodePath.resolve(attachmentsDir)) continue;
        await NodeFSP.rm(candidate, { recursive: true, force: true }).catch(() => {});
      }
    }).pipe(Effect.catchCause(() => Effect.void));

    const threadIds = setThreadPrivate(stateDir, threadId, false);
    return { purged: true as const, threadIds };
  },
);
