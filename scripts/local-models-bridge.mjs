import * as NodeHttp from "node:http";
import * as NodeFS from "node:fs";
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";
import * as NodeStreamPromises from "node:stream/promises";
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";

const origin = "t3code://app";
const token = Buffer.from(
  process.env.M3_LOCAL_MODELS_TOKEN ?? NodeFS.readFileSync(process.argv[2], "utf8").trim(),
);
if (token.length < 32) throw new Error("Local model management requires an authentication token.");

function authorized(value) {
  if (typeof value !== "string") return false;
  const provided = Buffer.from(value);
  return provided.length === token.length && NodeCrypto.timingSafeEqual(provided, token);
}
const managementPort = process.send ? 0 : 12345;
const ramBytes = NodeOS.totalmem();
const supportsMlx = NodeOS.type() === "Darwin" && NodeOS.machine() === "arm64";
const safeContextCapForRam = (bytes) => {
  const GiB = 1024 ** 3;
  if (!Number.isFinite(bytes) || bytes < 16 * GiB) return 16_384;
  if (bytes < 24 * GiB) return 32_768;
  return 65_536;
};
const maxSafeContextLength = safeContextCapForRam(ramBytes);
const lmStudio = "http://127.0.0.1:1234";
const operations = new Set(["download", "load", "unload", "chat"]);
const maxBodyBytes = 4096;

const presetsDirectory = NodePath.join(NodeOS.homedir(), ".lmstudio", "config-presets");
const presetSuffix = ".preset.json";
const maxPresetBytes = 131072;
const run = NodeUtil.promisify(NodeChildProcess.execFile);
let activeLoadProgress = {
  active: false,
  model: null,
  percent: null,
  updatedAt: 0,
};

function parseProgressPercent(chunk) {
  // Strip ANSI escape codes before scanning for progress percentages like "42%" or "42.5%".
  const clean = chunk.replace(/\u001B\[[0-9;?]*[A-Za-z]/g, " ");
  let latest = null;
  for (const match of clean.matchAll(/\b(\d{1,3}(?:\.\d+)?)\s*%/g)) {
    const value = Number(match[1]);
    if (Number.isFinite(value) && value >= 0 && value <= 100) {
      latest = Math.round(value);
    }
  }
  return latest;
}

function runLmsLoadWithProgress(lms, cliArgs, model, timeoutMs = 120_000) {
  return new Promise((resolve, reject) => {
    activeLoadProgress = {
      active: true,
      model,
      percent: 0,
      updatedAt: Date.now(),
    };
    const child = NodeChildProcess.spawn(lms, cliArgs, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let settled = false;
    let stderrText = "";
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      activeLoadProgress = { active: false, model: null, percent: null, updatedAt: Date.now() };
      reject(new Error("Timed out loading model."));
    }, timeoutMs);

    const onChunk = (buf) => {
      const text = buf.toString("utf8");
      const parsed = parseProgressPercent(text);
      if (parsed !== null && activeLoadProgress.active && activeLoadProgress.model === model) {
        activeLoadProgress = {
          active: true,
          model,
          percent: Math.max(activeLoadProgress.percent ?? 0, parsed),
          updatedAt: Date.now(),
        };
      }
    };

    child.stdout?.on("data", onChunk);
    child.stderr?.on("data", (buf) => {
      stderrText += buf.toString("utf8");
      onChunk(buf);
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeLoadProgress = { active: false, model: null, percent: null, updatedAt: Date.now() };
      reject(error);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        activeLoadProgress = { active: false, model, percent: 100, updatedAt: Date.now() };
        resolve();
      } else {
        activeLoadProgress = { active: false, model: null, percent: null, updatedAt: Date.now() };
        reject(new Error(stderrText.trim() || `lms load exited with code ${code}`));
      }
    });
  });
}
const lmsCandidates = [
  NodePath.join(NodeOS.homedir(), ".lmstudio", "bin", "lms"),
  "/Applications/LM Studio.app/Contents/Resources/app/.webpack/lms",
  NodePath.join(
    NodeOS.homedir(),
    "Applications",
    "LM Studio.app",
    "Contents",
    "Resources",
    "app",
    ".webpack",
    "lms",
  ),
];
async function resolveLmsBinary() {
  for (const candidate of lmsCandidates) {
    try {
      await NodeFS.promises.access(candidate, NodeFS.constants.X_OK);
      return candidate;
    } catch {
      // Try next candidate.
    }
  }
  throw new Error("LM Studio CLI (lms) is not installed.");
}
let startingServer;
let checkedServerAt = 0;

async function ensureLocalServer() {
  if (Date.now() - checkedServerAt < 5_000) return;
  startingServer ??= (async () => {
    try {
      const response = await fetch(`${lmStudio}/api/v1/models`, {
        signal: AbortSignal.timeout(1_500),
        redirect: "error",
      });
      await response.body?.cancel();
    } catch (error) {
      if (error.cause?.code !== "ECONNREFUSED") throw error;
      const lms = await resolveLmsBinary();
      await run(lms, ["daemon", "up"], { timeout: 25_000 });
      await run(lms, ["server", "start", "--bind", "127.0.0.1", "--port", "1234"], {
        timeout: 15_000,
      });
    }
    checkedServerAt = Date.now();
  })().finally(() => {
    startingServer = undefined;
  });
  await startingServer;
}

/**
 * Unloads any OTHER loaded LLM instances before loading a new model so two large
 * models (e.g. 30 GB + 7 GB) never fight for unified GPU memory.
 */
async function unloadOtherLoadedLlms(targetModelKey) {
  try {
    const response = await fetch(`${lmStudio}/api/v1/models`, {
      signal: AbortSignal.timeout(3_000),
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      return;
    }
    const payload = await response.json();
    const models = Array.isArray(payload?.models) ? payload.models : [];
    const targetLower = String(targetModelKey ?? "")
      .trim()
      .toLowerCase();
    for (const entry of models) {
      if (entry?.type !== "llm") continue;
      if (typeof entry?.key === "string" && entry.key.trim().toLowerCase() === targetLower) {
        continue;
      }
      const instances = Array.isArray(entry?.loaded_instances) ? entry.loaded_instances : [];
      for (const instance of instances) {
        if (typeof instance?.id !== "string" || !instance.id.trim()) continue;
        try {
          const unloadResp = await fetch(`${lmStudio}/api/v1/models/unload`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ instance_id: instance.id }),
            signal: AbortSignal.timeout(15_000),
            redirect: "error",
          });
          await unloadResp.body?.cancel();
        } catch {
          // Best-effort unload of previous model; continue loading the requested one.
        }
      }
    }
  } catch {
    // Ignore inventory probe failures before load.
  }
}

async function readChatPreset(id) {
  if (typeof id !== "string" || !id.endsWith(presetSuffix) || NodePath.basename(id) !== id) {
    throw new Error("Invalid LM Studio preset.");
  }
  const handle = await NodeFS.promises.open(
    NodePath.join(presetsDirectory, id),
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
  );
  let data;
  try {
    if (!(await handle.stat()).isFile()) throw new Error("Invalid LM Studio preset file.");
    const buffer = Buffer.alloc(maxPresetBytes + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > maxPresetBytes) throw new Error("The LM Studio preset is too large.");
    data = JSON.parse(buffer.toString("utf8", 0, bytesRead));
  } finally {
    await handle.close();
  }
  if (!Array.isArray(data?.operation?.fields)) throw new Error("Unsupported LM Studio preset.");
  const fields = new Map(
    data.operation.fields
      .filter((field) => typeof field?.key === "string")
      .map((field) => [field.key, field.value]),
  );
  const system = fields.get("llm.prediction.systemPrompt");
  const options = {};
  for (const [name, field, min, max, integer] of [
    ["temperature", "temperature", 0, 2, false],
    ["top_p", "topPSampling", 0, 1, false],
    ["max_tokens", "maxPredictedTokens", 1, Number.MAX_SAFE_INTEGER, true],
  ]) {
    const entry = fields.get(`llm.prediction.${field}`);
    const value =
      entry && typeof entry === "object"
        ? entry.checked === true
          ? entry.value
          : undefined
        : entry;
    if (
      Number.isFinite(value) &&
      value >= min &&
      value <= max &&
      (!integer || Number.isInteger(value))
    ) {
      options[name] = value;
    }
  }
  const prompt = typeof system === "string" ? system.trim() : "";
  return {
    id,
    name:
      typeof data.name === "string" && data.name.trim()
        ? data.name.trim()
        : id.slice(0, -presetSuffix.length),
    prompt,
    options,
  };
}

async function listChatPresets() {
  const entries = await NodeFS.promises
    .readdir(presetsDirectory, { withFileTypes: true })
    .catch((cause) => {
      if (cause.code === "ENOENT") return [];
      throw cause;
    });
  const results = await Promise.allSettled(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(presetSuffix))
      .map((entry) => readChatPreset(entry.name)),
  );
  return results
    .flatMap((result) => {
      if (result.status !== "fulfilled") return [];
      const { id, name, prompt, options } = result.value;
      return prompt || Object.keys(options).length > 0 ? [{ id, name }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function catalogNextCursor(link) {
  const next = link?.split(",").find((entry) => /rel="next"/.test(entry));
  const url = next?.match(/<([^>]+)>/)?.[1];
  return url ? new URL(url).searchParams.get("cursor") : null;
}

const catalogFields = ["gguf", "safetensors", "pipeline_tag", "tags", "downloads", "gated"];
const publisherMirrors = { gguf: "lmstudio-community", mlx: "mlx-community" };
const modelWords = (value) => value.toLowerCase().match(/[a-z]+|[0-9]+/g) ?? [];

function matchesModelWord(token, word) {
  return /^\d+$/.test(word) ? token === word : token?.startsWith(word);
}

function catalogRank(model, words, mirror) {
  if (words.length === 0) return 0;
  const [owner, name] = model.id.split("/");
  const tokens = modelWords(name);
  const contiguous = tokens.findIndex((_, index) =>
    words.every((word, offset) => matchesModelWord(tokens[index + offset], word)),
  );
  const wordsInId = modelWords(model.id);
  if (!words.every((word) => wordsInId.some((token) => matchesModelWord(token, word)))) return -1;
  const suffix = tokens.slice(words.length);
  const exact =
    contiguous === 0 &&
    suffix.every((word) => /^(gguf|mlx|instruct|chat|it|q|[0-9]+|bit|bf)$/.test(word));
  return (
    (exact ? 100 : contiguous === 0 ? 60 : contiguous > 0 ? 30 : 0) + (owner === mirror ? 8 : 0)
  );
}

async function fetchCatalogPage({ search, format, cursor, author, task }) {
  const url = new URL("/api/models", "https://huggingface.co");
  if (search) url.searchParams.set("search", search);
  if (author) url.searchParams.set("author", author);
  if (cursor) url.searchParams.set("cursor", cursor);
  if (task) url.searchParams.set("pipeline_tag", task);
  url.searchParams.set("filter", format);
  url.searchParams.set("sort", search || !author ? "downloads" : "lastModified");
  url.searchParams.set("direction", "-1");
  url.searchParams.set("limit", "100");
  for (const field of catalogFields) url.searchParams.append("expand[]", field);
  const result = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: "error" });
  if (!result.ok) throw new Error("Hugging Face could not return this catalog.");
  return { entries: await result.json(), cursor: catalogNextCursor(result.headers.get("link")) };
}

async function findCatalogModels(incoming, format) {
  const query = incoming.searchParams.get("search")?.trim().slice(0, 100) ?? "";
  const repoId = query.replace(/^https:\/\/huggingface\.co\//i, "").replace(/\/$/, "");
  const exactRepo = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repoId) ? repoId : null;
  const task = incoming.searchParams.get("task")?.match(/^[a-z-]{1,40}$/)?.[0];
  const words = modelWords(query);
  const search = exactRepo?.split("/")[1] ?? query.replace(/\s+/g, "-");
  const providedCursor = incoming.searchParams.get("cursor");
  const cursor =
    providedCursor && /^[a-zA-Z0-9_+=/-]{1,2048}$/.test(providedCursor) ? providedCursor : null;
  const author = publisherMirrors[format];
  // The community index keeps whole model families visible even when popular conversions fill the public page.
  const [page, community] = await Promise.all([
    fetchCatalogPage({
      search,
      format,
      cursor,
      author: exactRepo?.split("/")[0] ?? (search || task ? undefined : author),
      task,
    }),
    search && !exactRepo && !cursor
      ? fetchCatalogPage({ search, format, author, task }).catch(() => null)
      : null,
  ]);
  const entries = new Map(
    [...page.entries, ...(community?.entries ?? [])].map((model) => [model.id, model]),
  );
  const models = [...entries.values()].flatMap((model) => {
    if (model.gated !== false) return [];
    const rank = exactRepo
      ? model.id.toLowerCase() === exactRepo.toLowerCase()
        ? 100
        : -1
      : catalogRank(model, words, author);
    if (rank < 0) return [];
    return [
      {
        id: model.id,
        downloads: model.downloads ?? 0,
        rank,
        task: model.pipeline_tag,
        architecture: model.gguf?.architecture,
        context: model.gguf?.context_length,
        parameters: model.gguf?.total ?? model.safetensors?.total,
        tags: model.tags,
      },
    ];
  });
  if (search) models.sort((a, b) => b.rank - a.rank || b.downloads - a.downloads);
  return { ramBytes, supportsMlx, nextCursor: exactRepo ? null : page.cursor, models };
}

function respond(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

const server = NodeHttp.createServer(async (request, response) => {
  const requestOrigin = request.headers.origin;
  if (
    (requestOrigin && requestOrigin !== origin && requestOrigin !== "null") ||
    request.headers.host !== `127.0.0.1:${server.address()?.port}`
  ) {
    respond(response, 403, { error: "This service is available from T3 desktop." });
    return;
  }

  response.setHeader("Access-Control-Allow-Origin", requestOrigin ?? "*");
  response.setHeader("Vary", "Origin");

  const incoming = new URL(request.url ?? "/", "http://localhost");
  const path = incoming.pathname;
  const catalog = path === "/models/catalog";
  const presets = path === "/models/chat-presets";
  const loadProgressRoute = path === "/models/load-progress";
  const repo = /^\/models\/catalog\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/.exec(path);
  const statusRoute = /^\/models\/download\/status\/[a-zA-Z0-9_-]{1,128}$/.test(path);
  const operation = path.startsWith("/models/") ? path.slice("/models/".length) : "";
  const method =
    request.method === "OPTIONS"
      ? request.headers["access-control-request-method"]
      : request.method;
  const isRead =
    method === "GET" &&
    (path === "/models" || presets || loadProgressRoute || statusRoute || catalog || repo !== null);
  const isWrite = method === "POST" && operations.has(operation);
  if (!isRead && !isWrite) {
    respond(response, 404, { error: "Unknown model operation." });
    return;
  }

  if (request.method === "OPTIONS") {
    response.writeHead(204, {
      "Access-Control-Allow-Methods": "GET, POST",
      "Access-Control-Allow-Headers": "Content-Type, X-T3-Local-Models",
    });
    response.end();
    return;
  }
  if (!authorized(request.headers["x-t3-local-models"])) {
    respond(response, 403, { error: "Missing model management request header." });
    return;
  }

  let body;
  let loadOptions;
  if (isWrite) {
    try {
      const chunks = [];
      const bodyLimit = operation === "chat" ? 196608 : maxBodyBytes;
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > bodyLimit) throw new Error("Request too large.");
        chunks.push(chunk);
      }

      const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const key = operation === "unload" ? "instance_id" : "model";
      const value = input?.[key];
      if (typeof value !== "string" || value.length > 512 || value.trim() === "") {
        throw new Error("Enter a model name or identifier.");
      }
      if (
        operation === "download" &&
        !/^(?:https:\/\/huggingface\.co\/)?[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+(?:@[a-zA-Z0-9_.-]+)?$/.test(
          value,
        )
      ) {
        throw new Error("Use a model ID or a Hugging Face repository URL.");
      }
      const quantization = input.quantization;
      if (
        quantization !== undefined &&
        (operation !== "download" ||
          typeof quantization !== "string" ||
          !/^[a-z0-9_]+$/i.test(quantization))
      ) {
        throw new Error("Invalid quantization.");
      }
      if (operation === "chat") {
        if (
          !Array.isArray(input.messages) ||
          input.messages.length === 0 ||
          input.messages.length > 48 ||
          input.messages.at(-1)?.role !== "user" ||
          input.messages.some(
            (item) =>
              !["user", "assistant"].includes(item?.role) ||
              typeof item.content !== "string" ||
              !item.content.trim() ||
              item.content.length > 36000,
          )
        ) {
          throw new Error("Invalid local chat messages.");
        }
        const preset =
          input.preset === undefined
            ? null
            : await readChatPreset(input.preset).catch(() => {
                throw new Error(
                  "The selected LM Studio preset could not be read. Refresh presets or choose LM Studio defaults.",
                );
              });
        body = JSON.stringify({
          model: value,
          messages: [
            ...(preset?.prompt ? [{ role: "system", content: preset.prompt }] : []),
            ...input.messages.map(({ role, content }) => ({ role, content })),
          ],
          ...preset?.options,
          stream: true,
        });
      } else if (operation === "load") {
        const loadPayload = { model: value };
        if (input.context_length !== undefined && input.context_length !== null) {
          const ctx = Number(input.context_length);
          if (!Number.isInteger(ctx) || ctx < 1024 || ctx > 262_144) {
            throw new Error("Invalid context_length.");
          }
          loadPayload.context_length = Math.min(ctx, maxSafeContextLength);
        }
        let ttl;
        if (input.ttl !== undefined && input.ttl !== null && input.ttl !== 0) {
          const parsedTtl = Number(input.ttl);
          if (!Number.isInteger(parsedTtl) || parsedTtl < 60 || parsedTtl > 86_400) {
            throw new Error("Invalid idle ttl (must be 60–86400 seconds).");
          }
          ttl = parsedTtl;
        }
        loadOptions = {
          model: value,
          contextLength: loadPayload.context_length,
          ...(ttl !== undefined ? { ttl } : {}),
        };
        // LM Studio's REST /api/v1/models/load rejects `ttl` (strict schema); omit it from JSON body.
        body = JSON.stringify(loadPayload);
      } else {
        body = JSON.stringify({ [key]: value, quantization });
      }
    } catch (error) {
      respond(response, 400, {
        error: error instanceof Error ? error.message : "Invalid model request.",
      });
      return;
    }
  }

  try {
    if (loadProgressRoute) {
      respond(response, 200, activeLoadProgress);
      return;
    }
    if (presets) {
      respond(response, 200, { presets: await listChatPresets() });
      return;
    }
    if (catalog) {
      const format = incoming.searchParams.get("format") === "mlx" ? "mlx" : "gguf";
      respond(response, 200, await findCatalogModels(incoming, format));
      return;
    }
    if (repo) {
      const format = incoming.searchParams.get("format") === "mlx" ? "mlx" : "gguf";
      const hub = new URL(
        `/api/models/${encodeURIComponent(repo[1])}/${encodeURIComponent(repo[2])}/tree/main`,
        "https://huggingface.co",
      );
      hub.searchParams.set("recursive", "true");
      const result = await fetch(hub, { signal: AbortSignal.timeout(15000), redirect: "error" });
      if (!result.ok) {
        respond(response, result.status, {
          error: "Hugging Face could not return this repository.",
        });
        return;
      }
      const entries = await result.json();
      if (format === "mlx") {
        const bytes = entries
          .filter(
            (file) =>
              file.type === "file" && /^model(?:-\d+-of-\d+)?\.safetensors$/i.test(file.path),
          )
          .reduce((sum, file) => sum + file.size, 0);
        respond(response, 200, { variants: bytes > 0 ? [{ name: "MLX", bytes }] : [] });
        return;
      }
      const variants = new Map();
      for (const file of entries) {
        if (file.type !== "file" || /(^|\/)(MTP|draft|mmproj)|(?:dflash|mmproj)/i.test(file.path))
          continue;
        const match =
          /[-_.]((?:I?Q[1-8][A-Z0-9_]*|TQ[12]_0|MXFP4|BF16|F16|F32))(?:-\d+-of-\d+)?\.gguf$/i.exec(
            file.path,
          );
        if (!match) continue;
        const key = match[1].toUpperCase();
        const variant = variants.get(key) ?? { name: key, bytes: 0 };
        variant.bytes += file.size;
        variants.set(key, variant);
      }
      respond(response, 200, {
        variants: [...variants.values()].sort((a, b) => a.bytes - b.bytes),
      });
      return;
    }
    const localPath = operation === "chat" ? "/v1/chat/completions" : `/api/v1${path}`;
    await ensureLocalServer();
    if (operation === "load" && loadOptions) {
      await unloadOtherLoadedLlms(loadOptions.model);
      try {
        const lms = await resolveLmsBinary();
        const cliArgs = ["load", loadOptions.model, "-y", "--gpu", "max"];
        if (loadOptions.contextLength) {
          cliArgs.push("--context-length", String(loadOptions.contextLength));
        }
        if (loadOptions.ttl) {
          cliArgs.push("--ttl", String(loadOptions.ttl));
        }
        await runLmsLoadWithProgress(lms, cliArgs, loadOptions.model, 120_000);
        respond(response, 200, {
          ok: true,
          model: loadOptions.model,
          gpu: "max",
          ...(loadOptions.ttl ? { ttl: loadOptions.ttl } : {}),
          ...(loadOptions.contextLength ? { context_length: loadOptions.contextLength } : {}),
        });
        return;
      } catch {
        // Fall through to REST /api/v1/models/load without `ttl`.
      }
    }
    const controller = new AbortController();
    if (operation === "chat") response.once("close", () => controller.abort());
    const upstream = await fetch(`${lmStudio}${localPath}`, {
      method,
      ...(body === undefined ? {} : { body, headers: { "Content-Type": "application/json" } }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]),
      redirect: "error",
    });
    if (operation === "chat" && upstream.ok && upstream.body) {
      response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      await NodeStreamPromises.pipeline(NodeStream.Readable.fromWeb(upstream.body), response);
      return;
    }
    const payload = await upstream.json();
    respond(
      response,
      upstream.status,
      path === "/models" && upstream.ok ? { ...payload, ramBytes } : payload,
    );
  } catch {
    if (response.destroyed) return;
    if (response.headersSent) {
      response.end();
      return;
    }
    respond(response, 502, {
      error:
        catalog || repo
          ? "The model catalog did not respond."
          : "LM Studio did not respond on this Mac.",
    });
  }
}).listen(managementPort, "127.0.0.1", () => {
  process.send?.({ port: server.address().port });
});
if (process.send) process.once("disconnect", () => process.exit(0));
