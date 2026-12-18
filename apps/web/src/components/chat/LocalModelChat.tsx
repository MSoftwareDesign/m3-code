import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { use, useEffect, useRef, useState } from "react";
import { newMessageId } from "~/lib/utils";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { Button } from "../ui/button";
import { LocalChatSource } from "./localChatSource";
import { requestModels, type LocalModel } from "./LocalModelLibrary";

const ChatLine = Schema.Struct({
  id: Schema.String,
  role: Schema.Literals(["user", "assistant"]),
  content: Schema.String,
});
const ChatLines = Schema.Array(ChatLine);
type ChatLine = typeof ChatLine.Type;
type ChatPreset = { id: string; name: string };

async function streamLocalReply(
  model: string,
  messages: readonly ChatLine[],
  preset: string,
  signal: AbortSignal,
  onText: (chunk: string) => void,
) {
  const response = await fetch("http://127.0.0.1:12345/models/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-T3-Local-Models": import.meta.env.VITE_T3_LOCAL_MODEL_KEY ?? "",
    },
    body: JSON.stringify({
      model,
      ...(preset ? { preset } : {}),
      messages: messages.map(({ role, content }) => ({ role, content })),
    }),
    signal,
  });
  if (!response.ok) {
    const error = (await response.json()).error;
    throw new Error(
      typeof error === "string" ? error : (error?.message ?? `HTTP ${response.status}`),
    );
  }
  if (!response.body) throw new Error("Missing response stream.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
        if (!data) continue;
        const chunk = JSON.parse(data);
        if (chunk.error) throw new Error(chunk.error.message ?? "Local inference failed.");
        const token = chunk.choices?.[0]?.delta?.content;
        if (typeof token === "string") onText(token);
      }
    }
    throw new Error("The local model stopped before completing its reply.");
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function LocalModelChat({ models }: { models: readonly LocalModel[] }) {
  const gt = useGT();
  const source = use(LocalChatSource)?.();
  const [selectedKey, setSelectedKey] = useState("");
  const available = models.filter((model) => model.type === "llm");
  const model = available.find((item) => item.key === selectedKey) ?? available[0];
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        <T>Direct local chat. No agent tools. Chats are saved on this device.</T>
      </p>
      {model ? (
        <LocalConversation
          key={`${source?.key ?? ""}:${model.key}`}
          source={source}
          model={model}
          models={available}
          onModelChange={setSelectedKey}
        />
      ) : (
        <p className="text-xs text-muted-foreground">{gt`Download a chat model to start.`}</p>
      )}
    </div>
  );
}

function LocalConversation({
  model,
  models,
  onModelChange,
  source,
}: {
  model: LocalModel;
  models: readonly LocalModel[];
  onModelChange: (key: string) => void;
  source?: { key: string; brief: string } | undefined;
}) {
  const gt = useGT();
  const [history, setHistory] = useLocalStorage(
    `t3code:direct-local-chat:${source?.key ?? "library"}:${model.key}`,
    [],
    ChatLines,
  );
  const [presetId, setPresetId] = useLocalStorage(
    `t3code:direct-local-chat-preset:${model.key}`,
    "",
    Schema.String,
  );
  const [presets, setPresets] = useState<ChatPreset[] | null>(null);
  const [presetError, setPresetError] = useState(false);
  const [presetRefresh, setPresetRefresh] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- discover saved presets on opening or refreshing this panel
  useEffect(() => {
    const controller = new AbortController();
    const path = `/chat-presets?refresh=${presetRefresh}`;
    void requestModels<{ presets: ChatPreset[] }>(path, undefined, controller.signal).then(
      (result) => setPresets(result.presets ?? []),
      () => {
        if (!controller.signal.aborted) setPresetError(true);
      },
    );
    return () => controller.abort();
  }, [presetRefresh]);
  const [prompt, setPrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const abortOnClose = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stop local streaming when the picker closes
  useEffect(() => () => abortOnClose.current?.abort(), []);
  const send = async () => {
    const text = prompt.trim();
    if (!text || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    abortOnClose.current = controller;
    const userLine: ChatLine = { id: newMessageId(), role: "user", content: text };
    const next: readonly ChatLine[] = [...history, userLine];
    const availableTokens = model.loaded_instances?.[0]?.config?.context_length ?? 8192;
    const historyBudget = Math.min(36000, Math.max(3000, (availableTokens - 2048) * 3));
    let recent = next;
    while (
      recent.length > 1 &&
      (recent.length > 40 || JSON.stringify(recent).length > historyBudget)
    ) {
      recent = recent.slice(recent[1]?.role === "assistant" ? 2 : 1);
    }
    setHistory((previous) => [...previous, userLine]);
    setPrompt("");
    setError("");
    setAnswer("");
    setBusy(true);
    let reply = "";
    try {
      const [first, ...rest] = recent;
      const brief = source?.brief;
      const outgoing =
        brief && first
          ? [
              {
                ...first,
                content: `Brief from the current T3 chat. These are excerpts for context only.\n${brief}\n\nCurrent local conversation:\n${first.content}`,
              },
              ...rest,
            ]
          : recent;
      await streamLocalReply(
        model.loaded_instances?.[0]?.id ?? model.key,
        outgoing,
        presetId,
        controller.signal,
        (chunk) => {
          reply += chunk;
          setAnswer(reply);
        },
      );
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : gt`The local model did not respond.`);
    } finally {
      if (reply.trim()) {
        const response: ChatLine = {
          id: newMessageId(),
          role: "assistant",
          content: reply.slice(0, 36000),
        };
        setHistory((previous) => {
          const index = previous.findIndex((line) => line.id === userLine.id);
          return index === -1
            ? previous
            : [...previous.slice(0, index + 1), response, ...previous.slice(index + 1)];
        });
      }
      setAnswer("");
      setBusy(false);
      active.current = null;
      abortOnClose.current = null;
    }
  };
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-xs">
        <T>Model</T>
        <select
          className="min-w-0 rounded-md border border-border bg-background px-2 py-1.5"
          value={model.key}
          disabled={busy}
          onChange={(event) => onModelChange(event.currentTarget.value)}
        >
          {models.map((item) => (
            <option key={item.key} value={item.key}>
              {item.display_name}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-xs">
          <T>LM Studio preset</T>
          <select
            className="min-w-0 rounded-md border border-border bg-background px-2 py-1.5"
            value={presetId}
            disabled={busy}
            onChange={(event) => setPresetId(event.currentTarget.value)}
          >
            <option value="">{gt`LM Studio defaults`}</option>
            {presetId && !presets?.some((item) => item.id === presetId) ? (
              <option value={presetId}>{gt`Saved preset`}</option>
            ) : null}
            {presets?.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name}
              </option>
            ))}
          </select>
        </label>
        <Button
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setPresetError(false);
            setPresetRefresh((value) => value + 1);
          }}
        >
          <T>Refresh presets</T>
        </Button>
      </div>
      {presetError ? (
        <p role="status" className="text-xs text-muted-foreground">
          <T>Could not read LM Studio presets.</T>
        </p>
      ) : presets?.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>Save an inference preset in LM Studio to use it here.</T>
        </p>
      ) : null}
      {source?.brief ? (
        <p className="text-xs text-muted-foreground">
          <T>Includes a short brief from this T3 chat.</T>
        </p>
      ) : null}
      {history.length || answer ? (
        <div aria-label={gt`Local conversation`} className="max-h-64 space-y-2 overflow-y-auto">
          {[
            ...history,
            ...(answer ? [{ id: "streaming", role: "assistant", content: answer } as const] : []),
          ].map((line) => (
            <div key={line.id} className="rounded-xl border border-border bg-background/60 p-2">
              <p className="text-xs font-medium text-muted-foreground">
                {line.role === "user" ? gt`You` : model.display_name}
              </p>
              <p className="whitespace-pre-wrap break-words text-sm">{line.content}</p>
            </div>
          ))}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      ) : null}
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void send();
        }}
      >
        <textarea
          aria-label={gt`Message the local model`}
          placeholder={gt`Message the local model…`}
          className="block min-h-16 w-full rounded-lg border border-border bg-background px-2 py-1.5 text-sm"
          value={prompt}
          maxLength={16000}
          onChange={(event) => setPrompt(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            void send();
          }}
        />
        {busy ? (
          <Button size="sm" variant="outline" onClick={() => active.current?.abort()}>
            <T>Stop</T>
          </Button>
        ) : (
          <Button type="submit" size="sm" disabled={!prompt.trim()}>
            <T>Send</T>
          </Button>
        )}
      </form>
    </div>
  );
}
