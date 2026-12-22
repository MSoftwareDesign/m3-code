import { describe, expect, it } from "vite-plus/test";

import {
  patchLmStudioHttpServerConfigJson,
  patchLmStudioSettingsJson,
  readConfiguredDefaultContextLength,
  recommendLmStudioProfile,
} from "./lmStudioSetup.ts";

const GiB = 1024 ** 3;

describe("lmStudioSetup", () => {
  it("recommends hardware-appropriate context sizes and model tiers by Mac RAM", () => {
    expect(
      recommendLmStudioProfile({ ramBytes: 8 * GiB, chipLabel: "Apple M2", supportsMlx: true }),
    ).toMatchObject({
      ramGb: 8,
      recommendedContextLength: 16_384,
      recommendedIdleTtlSeconds: 1800,
    });
    expect(
      recommendLmStudioProfile({ ramBytes: 16 * GiB, chipLabel: "Apple M3", supportsMlx: true }),
    ).toMatchObject({
      ramGb: 16,
      recommendedContextLength: 32_768,
    });
    expect(
      recommendLmStudioProfile({
        ramBytes: 36 * GiB,
        chipLabel: "Apple M3 Max",
        supportsMlx: true,
      }),
    ).toMatchObject({
      ramGb: 36,
      recommendedContextLength: 32_768,
    });
    expect(
      recommendLmStudioProfile({
        ramBytes: 64 * GiB,
        chipLabel: "Apple M5 Max",
        supportsMlx: true,
      }),
    ).toMatchObject({
      ramGb: 64,
      recommendedContextLength: 65_536,
    });
  });

  it("patches LM Studio settings safely without clobbering existing keys or larger contexts", () => {
    const upgraded = patchLmStudioSettingsJson(
      {
        language: "en",
        defaultContextLength: { type: "custom", value: 8192 },
        developer: { showExperimentalFeatures: false },
      },
      65_536,
    );
    expect(upgraded.changed).toBe(true);
    expect(upgraded.next.language).toBe("en");
    expect(upgraded.next.defaultContextLength).toEqual({ type: "custom", value: 65_536 });
    expect(upgraded.next.developer).toEqual({
      showExperimentalFeatures: false,
      jitModelTTL: { enabled: true, ttlSeconds: 1800 },
      unloadPreviousJITModelOnLoad: true,
    });
    expect(readConfiguredDefaultContextLength(upgraded.next)).toBe(65_536);

    const preserved = patchLmStudioSettingsJson(
      {
        defaultContextLength: { type: "custom", value: 131_072 },
        developer: {
          jitModelTTL: { enabled: true, ttlSeconds: 3600 },
          unloadPreviousJITModelOnLoad: true,
        },
      },
      65_536,
    );
    expect(preserved.changed).toBe(false);
    expect(preserved.next.defaultContextLength).toEqual({ type: "custom", value: 131_072 });
  });

  it("patches LM Studio local HTTP server config for loopback JIT loading", () => {
    const result = patchLmStudioHttpServerConfigJson({ verbose: true });
    expect(result.changed).toBe(true);
    expect(result.next).toEqual({
      verbose: true,
      port: 1234,
      networkInterface: "127.0.0.1",
      justInTimeModelLoading: true,
    });
    expect(patchLmStudioHttpServerConfigJson(result.next).changed).toBe(false);
  });
});
