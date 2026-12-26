import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";

import {
  clearPrivateThreadsCacheForTests,
  getPrivateThreadsPath,
  isLocalPrivateModelSelection,
  isThreadPrivate,
  readPrivateThreadIds,
  setThreadPrivate,
} from "./privateThreads.ts";

describe("privateThreads", () => {
  it("allows only lmstudio/* models inside Private Mode and blocks all cloud models", () => {
    assert.isTrue(isLocalPrivateModelSelection("opencode_lm_studio", "lmstudio/qwen4-35b-a3b-mlx"));
    assert.isTrue(
      isLocalPrivateModelSelection("opencode_lm_studio", "lmstudio/google/gemma-4-12b-qat"),
    );
    // OpenCode cloud models under the same instance must still be blocked.
    assert.isFalse(isLocalPrivateModelSelection("opencode_lm_studio", "opencode/big-pickle"));
    assert.isFalse(isLocalPrivateModelSelection("codex", "gpt-6.2-sol"));
    assert.isFalse(isLocalPrivateModelSelection("antigravity", "gemini-4-neon"));
    assert.isFalse(isLocalPrivateModelSelection("claudeAgent", "claude-opus-5-5"));
    assert.isFalse(isLocalPrivateModelSelection("opencode_lm_studio", ""));
    assert.isFalse(isLocalPrivateModelSelection(null, null));
  });

  it("persists private thread IDs atomically with owner-only permissions", () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "m3-private-threads-"));
    try {
      clearPrivateThreadsCacheForTests();
      assert.isFalse(isThreadPrivate(tmpDir, "thread-1"));
      assert.deepStrictEqual([...readPrivateThreadIds(tmpDir)], []);

      const afterLock = setThreadPrivate(tmpDir, "thread-1", true);
      assert.deepStrictEqual(afterLock, ["thread-1"]);
      assert.isTrue(isThreadPrivate(tmpDir, "thread-1"));
      assert.isFalse(isThreadPrivate(tmpDir, "thread-2"));

      const stat = NodeFS.statSync(getPrivateThreadsPath(tmpDir));
      assert.equal(stat.mode & 0o777, 0o600);

      setThreadPrivate(tmpDir, "thread-2", true);
      assert.deepStrictEqual([...readPrivateThreadIds(tmpDir)].toSorted(), [
        "thread-1",
        "thread-2",
      ]);

      const afterUnlock = setThreadPrivate(tmpDir, "thread-1", false);
      assert.deepStrictEqual(afterUnlock, ["thread-2"]);
      assert.isFalse(isThreadPrivate(tmpDir, "thread-1"));
      assert.isTrue(isThreadPrivate(tmpDir, "thread-2"));
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
