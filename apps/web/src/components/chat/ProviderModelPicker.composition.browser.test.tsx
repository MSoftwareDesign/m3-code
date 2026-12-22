import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { formatBytes } from "../../lib/formatBytes";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { ModelPickerContent } from "./ModelPickerContent";
import { LocalChatSource } from "./localChatSource";

const instanceId = ProviderInstanceId.make("codex");

function Picker({
  keybindings = [],
  versioned = false,
}: {
  keybindings?: ResolvedKeybindingsConfig;
  versioned?: boolean;
}) {
  const [model, setModel] = useState(versioned ? "gpt-6.2-sol" : "original");
  return (
    <>
      <output aria-label="Selected model">{model}</output>
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model={model}
        lockedProvider={null}
        instanceEntries={deriveProviderInstanceEntries([
          {
            instanceId,
            driver: ProviderDriverKind.make("codex"),
            enabled: true,
            installed: true,
            version: null,
            status: "ready",
            auth: { status: "authenticated" },
            checkedAt: "2026-01-01T00:00:00.000Z",
            models: [],
            slashCommands: [],
            skills: [],
          },
        ])}
        keybindings={keybindings}
        modelOptionsByInstance={
          new Map([
            [
              instanceId,
              versioned
                ? [
                    { slug: "gpt-6.2-sol", name: "GPT-6.2-Sol" },
                    { slug: "gpt-6.2-astra", name: "GPT-6.2-Astra" },
                    { slug: "gpt-6.1-terra", name: "GPT-6.1 Terra", isLegacy: true },
                  ]
                : [
                    { slug: "original", name: "Original model" },
                    { slug: "target", name: "Target model" },
                  ],
            ],
          ])
        }
        triggerAriaLabel="Choose model"
        onInstanceModelChange={(_, selected) => setModel(selected)}
      />
    </>
  );
}

it("keeps composition keys out of model selection and dismissal", async () => {
  await using screen = await render(<Picker />);
  await page.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await search.fill("Target");
  await expect.element(page.getByRole("option", { name: /Target model/ })).toBeVisible();

  for (const nativeEvent of [{ isComposing: true }, { keyCode: 229 }]) {
    for (const key of ["Enter", "Escape"]) {
      const event = new KeyboardEvent("keydown", {
        key,
        ...nativeEvent,
        bubbles: true,
        cancelable: true,
      });
      await act(() => search.element().dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
      await expect.element(search).toBeVisible();
      await expect
        .element(screen.getByRole("status", { name: "Selected model" }))
        .toHaveTextContent("original");
    }
  }

  await userEvent.keyboard("{Enter}");
  await expect.element(search).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("target");
  await page.getByRole("button", { name: "Choose model" }).click();
  await expect.element(search).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
});

it("groups Codex models by version while keeping model jump shortcuts active", async () => {
  await using screen = await render(
    <Picker
      versioned
      keybindings={compileResolvedKeybindingsConfig([
        { key: "mod+3", command: "modelPicker.jump.3", when: "modelPickerOpen" },
      ])}
    />,
  );
  await page.getByRole("button", { name: "Choose model" }).click();
  await expect
    .element(page.getByRole("option", { name: /^GPT-6\.1/ }))
    .toHaveAttribute("aria-expanded", "false");
  await expect.element(page.getByRole("option", { name: /Astra/ })).toBeVisible();
  await userEvent.keyboard(
    /Mac/.test(navigator.platform) ? "{Meta>}3{/Meta}" : "{Control>}3{/Control}",
  );
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("gpt-6.1-terra");
});

function LocalModelsPicker({ onModelChange }: { onModelChange: (model: string) => void }) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const local = ProviderInstanceId.make("opencode_lm_studio");
  return (
    <ModelPickerContent
      environmentId={null}
      activeInstanceId={local}
      model="lmstudio/google/gemma-4-12b-qat"
      lockedProvider={null}
      instanceEntries={deriveProviderInstanceEntries([
        {
          instanceId: local,
          driver: ProviderDriverKind.make("opencode"),
          enabled: true,
          installed: true,
          version: "2.5.1",
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: "2026-01-01T00:00:00.000Z",
          models: [],
          slashCommands: [],
          skills: [],
        },
      ])}
      modelOptionsByInstance={
        new Map([[local, [{ slug: "lmstudio/google/gemma-4-12b-qat", name: "Gemma 4" }]]])
      }
      terminalOpen={false}
      searchInputRef={searchInputRef}
      localModelInstanceId={local}
      localModelsOpen={open}
      onLocalModelsOpenChange={setOpen}
      onInstanceModelChange={(_, model) => onModelChange(model)}
    />
  );
}

it("opens the LM Studio catalog and selects a downloaded model from the picker", async () => {
  const model = {
    key: "google/gemma-4-12b-qat",
    display_name: "Gemma 4",
    type: "llm",
    size_bytes: 7000000000,
  };
  const repo = { id: "example/Example-35B-GGUF", context: 262144, architecture: "example" };
  const large = { id: "unsloth/Nemotron-30B-GGUF" };
  const small = { id: "lmstudio-community/Nemotron-4B-GGUF" };
  const originalFetch = window.fetch.bind(window);
  using fetchMock = vi.spyOn(window, "fetch").mockImplementation(async (input, options) => {
    const url = String(input);
    if (!url.startsWith("http://127.0.0.1:12345/models")) {
      return originalFetch(input, options);
    }
    if (url.includes("/catalog?")) {
      return Response.json({ models: [repo, large, small], ramBytes: 64 * 1024 ** 3 });
    }
    if (url.includes(`/catalog/${repo.id}?`)) {
      return Response.json({
        variants: [
          { name: "Q4_K_M", bytes: 80000000000 },
          { name: "Q2_K", bytes: 8000000000 },
        ],
      });
    }
    if (url.endsWith("/load")) {
      return Response.json({ instance_id: model.key });
    }
    return Response.json({ models: [model], ramBytes: 64 * 1024 ** 3 });
  });
  const onModelChange = vi.fn();
  await using screen = await render(<LocalModelsPicker onModelChange={onModelChange} />);
  await screen.getByRole("button", { name: "LM Studio", exact: true }).click();
  await expect
    .element(screen.getByRole("button", { name: "On this Mac" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByRole("button", { name: /Gemma 4/ })).toBeVisible();
  await expect.element(screen.getByText("2", { exact: true })).toBeVisible();
  await expect.element(screen.getByText(/M3 starts LM Studio automatically/)).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Inference", exact: true }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Load model" }).click();
  await vi.waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/models/load"),
      expect.objectContaining({
        body: JSON.stringify({ model: model.key, context_length: 32768, ttl: 1800 }),
      }),
    ),
  );
  await screen.getByRole("button", { name: "Discover" }).click();
  await expect.element(screen.getByRole("heading", { name: "Nemotron-4B-GGUF" })).toBeVisible();
  const sort = screen.getByRole("combobox", { name: "Sort by" });
  await sort.selectOptions("name");
  await expect.element(screen.getByRole("heading", { name: "Example-35B-GGUF" })).toBeVisible();
  await sort.selectOptions("function");
  await expect.element(sort).toHaveValue("function");
  await sort.selectOptions("fit");
  const example = screen.getByRole("button", { name: /^example · 1$/i });
  await expect.element(example).toHaveAttribute("aria-expanded", "false");
  await example.click();
  await screen.getByRole("button", { name: /Example-35B-GGUF/ }).click();
  await expect.element(screen.getByText("Likely too large for this Mac's memory.")).toBeVisible();
  await expect.element(screen.getByText("15", { exact: true })).toBeVisible();
  await screen.getByRole("combobox", { name: "Download variant" }).selectOptions("Q2_K");
  await expect.element(screen.getByText(/Within the weight budget/)).toBeVisible();
  await expect.element(screen.getByText(formatBytes(8000000000), { exact: true })).toBeVisible();
  const nvidia = screen.getByRole("button", { name: /NVIDIA/ });
  await expect.element(nvidia).toHaveAttribute("aria-expanded", "false");
  await nvidia.click();
  await expect.element(nvidia).toHaveAttribute("aria-expanded", "true");
  const compact = screen.getByRole("button", { name: /Nemotron-4B/ }).element();
  const broad = screen.getByRole("button", { name: /Nemotron-30B/ }).element();
  expect(compact.compareDocumentPosition(broad) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await nvidia.click();
  await expect.element(screen.getByRole("button", { name: /Nemotron-4B/ })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "On this Mac" }).click();
  await expect.element(screen.getByRole("heading", { name: "Gemma 4", exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Selected for this thread" }).click();
  await vi.waitFor(() =>
    expect(onModelChange).toHaveBeenCalledWith("lmstudio/google/gemma-4-12b-qat"),
  );
  expect(fetchMock).toHaveBeenCalled();
});

it("allows selecting a freshly downloaded LM Studio model even before OpenCode catalog refreshes", async () => {
  const qwen = {
    key: "qwen4-35b-a3b-mlx",
    display_name: "Qwen4 35B A3B",
    type: "llm",
    size_bytes: 32000000000,
  };
  const originalFetch = window.fetch.bind(window);
  using _fetchMock = vi.spyOn(window, "fetch").mockImplementation(async (input, options) => {
    if (!String(input).startsWith("http://127.0.0.1:12345/models")) {
      return originalFetch(input, options);
    }
    return Response.json({ models: [qwen], ramBytes: 64 * 1024 ** 3 });
  });
  const onModelChange = vi.fn();
  await using screen = await render(<LocalModelsPicker onModelChange={onModelChange} />);
  await screen.getByRole("button", { name: "LM Studio", exact: true }).click();
  await expect
    .element(screen.getByRole("heading", { name: "Qwen4 35B A3B", exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Use in this thread" }).click();
  await vi.waitFor(() => expect(onModelChange).toHaveBeenCalledWith("lmstudio/qwen4-35b-a3b-mlx"));
});

it("streams directly to the local model with a short thread brief", async () => {
  const originalFetch = window.fetch.bind(window);
  using fetchMock = vi.spyOn(window, "fetch").mockImplementation(async (input, options) => {
    const url = String(input);
    if (!url.startsWith("http://127.0.0.1:12345/models")) return originalFetch(input, options);
    if (url.includes("/chat-presets?")) {
      return Response.json({ presets: [{ id: "focused.preset.json", name: "Focused answers" }] });
    }
    if (url.endsWith("/chat")) {
      return new Response(
        'data: {"choices":[{"delta":{"content":"Local reply"}}]}\n\ndata: [DONE]\n\n',
        { headers: { "Content-Type": "text/event-stream" } },
      );
    }
    return Response.json({
      models: [{ key: "test/gemma-local", display_name: "Gemma test", type: "llm" }],
      ramBytes: 64 * 1024 ** 3,
    });
  });
  const scope = "t3code:direct-local-chat:local-brief-test:test/gemma-local";
  const preference = "t3code:direct-local-chat-preset:test/gemma-local";
  localStorage.removeItem(scope);
  localStorage.removeItem(preference);
  try {
    await using screen = await render(
      <LocalChatSource
        value={() => ({ key: "local-brief-test", brief: "Request: continue the inventory." })}
      >
        <LocalModelsPicker onModelChange={vi.fn()} />
      </LocalChatSource>,
    );
    await screen.getByRole("button", { name: "LM Studio", exact: true }).click();
    await screen.getByRole("button", { name: "Local chat", exact: true }).click();
    await screen
      .getByRole("combobox", { name: "LM Studio preset" })
      .selectOptions("focused.preset.json");
    await screen.getByRole("textbox", { name: "Message the local model" }).fill("What is next?");
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByText("Local reply", { exact: true })).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:12345/models/chat",
      expect.objectContaining({ body: expect.stringContaining('"preset":"focused.preset.json"') }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:12345/models/chat",
      expect.objectContaining({
        body: expect.stringContaining("Request: continue the inventory."),
      }),
    );
  } finally {
    localStorage.removeItem(scope);
    localStorage.removeItem(preference);
  }
});

it("searches on Enter without submitting the composer behind the picker", async () => {
  const onComposerSubmit = vi.fn();
  const originalFetch = window.fetch.bind(window);
  using fetchMock = vi.spyOn(window, "fetch").mockImplementation(async (input, options) => {
    if (!String(input).startsWith("http://127.0.0.1:12345/models")) {
      return originalFetch(input, options);
    }
    return Response.json({ models: [], ramBytes: 64 * 1024 ** 3 });
  });
  await using _screen = await render(
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onComposerSubmit();
      }}
    >
      {createPortal(<LocalModelsPicker onModelChange={vi.fn()} />, document.body)}
    </form>,
  );

  await page.getByRole("button", { name: "LM Studio", exact: true }).click();
  await page.getByRole("button", { name: "Discover" }).click();
  const search = page.getByRole("textbox", { name: "Search Hugging Face models" });
  await search.fill("phi 4");
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/catalog?search=phi%204&format=gguf"),
      expect.anything(),
    ),
  );
  expect(onComposerSubmit).not.toHaveBeenCalled();
});

it("starts the provider rail with Codex and saves keyboard reordering", async () => {
  const key = "t3code:model-picker-provider-order";
  const previous = localStorage.getItem(key);
  localStorage.removeItem(key);
  try {
    await using _screen = await render(<Picker />);
    await page.getByRole("button", { name: "Choose model" }).click();
    const rail = page.getByRole("toolbar", { name: "Providers" }).element();
    const order = () =>
      Array.from(rail.querySelectorAll("[data-model-picker-order-key]")).map((item) =>
        item.getAttribute("data-model-picker-order-key"),
      );
    expect(order()).toEqual(["codex", "favorites"]);
    const favorites = page.getByRole("button", { name: "Favorites", exact: true }).element();
    await act(() => (favorites as HTMLElement).focus());
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await vi.waitFor(() => expect(order()).toEqual(["favorites", "codex"]));
    expect(JSON.parse(localStorage.getItem(key) ?? "null")).toEqual(["favorites", "codex"]);
  } finally {
    if (previous === null) localStorage.removeItem(key);
    else localStorage.setItem(key, previous);
  }
});
