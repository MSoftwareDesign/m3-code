import { assert, describe, it } from "@effect/vitest";

import {
  buildLmsLoadArgs,
  findOtherLoadedLlmInstanceIds,
  recommendedContextForLocalModel,
  safeLocalContextCapForHost,
} from "./ensureLocalModelServer.ts";

const GiB = 1024 ** 3;

describe("ensureLocalModelServer sizing", () => {
  it("caps safe context by host RAM and model ceiling", () => {
    assert.equal(safeLocalContextCapForHost(8 * GiB, 262_144), 16_384);
    assert.equal(safeLocalContextCapForHost(16 * GiB, 262_144), 32_768);
    assert.equal(safeLocalContextCapForHost(32 * GiB, 262_144), 65_536);
    assert.equal(safeLocalContextCapForHost(64 * GiB, 8_192), 8_192);
  });

  it("picks 64k on 64GB Macs for normal models and steps down to 32k when weights exceed 55% RAM", () => {
    assert.equal(
      recommendedContextForLocalModel({
        ramBytes: 64 * GiB,
        modelSizeBytes: 32 * GiB,
        modelMaxContext: 1_048_576,
      }),
      65_536,
    );
    assert.equal(
      recommendedContextForLocalModel({
        ramBytes: 64 * GiB,
        modelSizeBytes: 40 * GiB,
        modelMaxContext: 1_048_576,
      }),
      32_768,
    );
    assert.equal(
      recommendedContextForLocalModel({
        ramBytes: 32 * GiB,
        modelSizeBytes: 7 * GiB,
        modelMaxContext: 262_144,
      }),
      32_768,
    );
    assert.equal(
      recommendedContextForLocalModel({
        ramBytes: 8 * GiB,
        modelSizeBytes: 4 * GiB,
        modelMaxContext: 131_072,
      }),
      16_384,
    );
  });

  it("identifies other loaded LLMs to unload while leaving embeddings and target model alone", () => {
    const otherIds = findOtherLoadedLlmInstanceIds(
      [
        {
          key: "qwen4-35b-a3b-mlx",
          type: "llm",
          loaded_instances: [{ id: "qwen4-inst-1" }],
        },
        {
          key: "google/gemma-4-12b-qat",
          type: "llm",
          loaded_instances: [{ id: "gemma4-inst-1" }],
        },
        {
          key: "text-embedding-nomic-embed-text-v1.5",
          type: "embedding",
          loaded_instances: [{ id: "embed-inst-1" }],
        },
      ],
      "google/gemma-4-12b-qat",
    );
    assert.deepStrictEqual(otherIds, ["qwen4-inst-1"]);
  });

  it("builds lms load args with --gpu max, context-length, and ttl", () => {
    assert.deepStrictEqual(
      buildLmsLoadArgs({
        modelKey: "qwen4-35b-a3b-mlx",
        contextLength: 65_536,
        ttlSeconds: 1800,
      }),
      [
        "load",
        "qwen4-35b-a3b-mlx",
        "-y",
        "--gpu",
        "max",
        "--context-length",
        "65536",
        "--ttl",
        "1800",
      ],
    );
    assert.deepStrictEqual(
      buildLmsLoadArgs({
        modelKey: "google/gemma-4-12b-qat",
        contextLength: 32_768,
        ttlSeconds: null,
      }),
      ["load", "google/gemma-4-12b-qat", "-y", "--gpu", "max", "--context-length", "32768"],
    );
  });
});
