import { describe, expect, it } from "vite-plus/test";

import type { LocalModel } from "./LocalModelLibrary";
import {
  isLocalProviderOrModel,
  normalizeLmStudioModelKey,
  resolveInitialContextPreset,
  safeLocalContextCap,
  summarizeLocalRuntime,
} from "./localModelRuntime.logic";

const GiB = 1024 ** 3;

const sampleModel: LocalModel = {
  key: "google/gemma-4-12b-qat",
  display_name: "Gemma 4 12B QAT",
  type: "llm",
  size_bytes: Math.round(7.15 * GiB),
  params_string: "12B",
  max_context_length: 262_144,
  quantization: { name: "Q4_0" },
};

describe("localModelRuntime.logic", () => {
  it("detects local LM Studio providers and models", () => {
    expect(isLocalProviderOrModel("opencode_lm_studio", "anything")).toBe(true);
    expect(isLocalProviderOrModel("acp_open_interpreter_lm_studio", null)).toBe(true);
    expect(isLocalProviderOrModel("codex", "lmstudio/google/gemma-4-12b-qat")).toBe(true);
    expect(isLocalProviderOrModel("codex", "gpt-5")).toBe(false);
    expect(isLocalProviderOrModel("antigravity", "gemini-4-hydrogen")).toBe(false);
  });

  it("normalizes lmstudio/ prefixes cleanly", () => {
    expect(normalizeLmStudioModelKey("lmstudio/google/gemma-4-12b-qat")).toBe(
      "google/gemma-4-12b-qat",
    );
    expect(normalizeLmStudioModelKey("google/gemma-4-12b-qat")).toBe("google/gemma-4-12b-qat");
    expect(normalizeLmStudioModelKey(null)).toBeNull();
  });

  it("caps safe context length by system RAM and model max", () => {
    expect(safeLocalContextCap(8 * GiB, 262_144)).toBe(16_384);
    expect(safeLocalContextCap(16 * GiB, 262_144)).toBe(32_768);
    expect(safeLocalContextCap(32 * GiB, 262_144)).toBe(65_536);
    expect(safeLocalContextCap(64 * GiB, 8_192)).toBe(8_192);
    expect(resolveInitialContextPreset(8 * GiB, 262_144)).toBe(16_384);
    expect(resolveInitialContextPreset(32 * GiB, 262_144)).toBe(32_768);
  });

  it("summarizes standby, unloaded, loaded, and other-loaded states", () => {
    expect(
      summarizeLocalRuntime({
        reachable: false,
        models: [],
        selectedModel: "lmstudio/google/gemma-4-12b-qat",
      }).value,
    ).toBe("Standby");

    const unloaded = summarizeLocalRuntime({
      reachable: true,
      models: [sampleModel],
      ramBytes: 36 * GiB,
      selectedModel: "lmstudio/google/gemma-4-12b-qat",
    });
    expect(unloaded.state).toBe("unloaded");
    expect(unloaded.value).toBe("Ready · 7.2 GB");
    expect(unloaded.loadedInstanceId).toBeNull();

    const loaded = summarizeLocalRuntime({
      reachable: true,
      models: [
        {
          ...sampleModel,
          loaded_instances: [{ id: "inst-1", config: { context_length: 16_384 } }],
        },
      ],
      ramBytes: 36 * GiB,
      selectedModel: "lmstudio/google/gemma-4-12b-qat",
    });
    expect(loaded.state).toBe("loaded");
    expect(loaded.value).toBe("12B · 16k ctx · 7.2 GB");
    expect(loaded.loadedInstanceId).toBe("inst-1");
    expect(loaded.details.some((line) => line.includes("Q4_0"))).toBe(true);
  });
});
