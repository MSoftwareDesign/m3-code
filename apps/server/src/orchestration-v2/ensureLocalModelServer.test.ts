import { assert, describe, it } from "@effect/vitest";

import {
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
});
