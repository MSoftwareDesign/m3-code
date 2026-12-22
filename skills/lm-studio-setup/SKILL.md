---
name: lm-studio-setup
description: Guide users through installing, hardware-tuning, connecting, and troubleshooting LM Studio as a unified local AI provider in M3 Code based on their Mac's RAM and chip.
---

# LM Studio Setup & Hardware Tuning for M3 Code

Use this skill whenever the user wants to set up LM Studio on macOS, tune context length / token limits for their hardware, connect LM Studio to M3 Code, pick local models like Qwen or Gemma, or troubleshoot why a downloaded model isn't showing up or runs out of context/RAM.

---

## 1. How LM Studio Works in M3 Code (Explain Concisely)

1. **One-time setup:**
   - Install **LM Studio** (`lmstudio.ai` or `brew install --cask lm-studio`) and **OpenCode CLI** (`npm install -g @opencode/cli` — OpenCode gives local models agentic file editing, shell, and MCP tools).
   - Click **Auto-configure for this Mac** in **Settings → Providers → LM Studio (Local AI)** (or in the **LM Studio → Setup** tab of the model picker, or the M3 Setup Tutorial).
   - Download one or more models either inside the **LM Studio** app or in M3's **LM Studio → Discover** tab.
2. **Automatic during everyday use:**
   - Open the model picker → click the **purple LM Studio icon** → **On this Mac** → select a model → **Use in this thread**.
   - When you send a message, M3 automatically starts LM Studio's headless background server (`127.0.0.1:1234` via `lms daemon up` + `lms server start`) and loads the chosen model with a RAM-safe context window and 30-minute idle auto-unload. **You do not need to open or leave the LM Studio GUI window open.**
3. **Overrides & memory management:**
   - Loaded models automatically unload after 30 minutes of inactivity to free unified memory (or click **Unload** in the local runtime strip above the composer).
   - You can override context length or idle timer per model before loading in **LM Studio → On this Mac**, or adjust GPU offload / presets anytime inside the LM Studio app.

---

## 2. Inspect Hardware & Recommend Settings by Mac Specs

Check the user's Mac specs first:

```bash
sysctl -n machdep.cpu.brand_string hw.memsize
uname -m
```

Choose context length, idle unload, and model weight sizes conservatively so the model weights + KV cache + macOS + other apps fit comfortably in unified memory:

| Unified Memory | Safe Default Context | Recommended Model Size (Apple Silicon MLX 4-bit / GGUF Q4) | Examples |
| :--- | :--- | :--- | :--- |
| **8–12 GB** | `16,384` (16k) | 4B–8B (2.5–5 GB weights) | `Qwen3 8B`, `Gemma 4 E4B` |
| **16–24 GB** | `32,768` (32k) | 7B–14B (5–9 GB weights) | `Gemma 4 12B QAT`, `Qwen3 14B` |
| **32–36 GB** | `32,768` (32k, up to 64k for ≤14B) | 12B–27B (7–18 GB weights) | `Gemma 4 12B QAT`, `Qwen3 14B–30B MoE` |
| **48–64 GB** | `65,536` (64k; step to 32k if weights > 55% RAM) | 14B–35B+ (8–34 GB weights) | `Qwen4 35B A3B MLX`, `Gemma 4 12B QAT` |
| **96–128+ GB** | `65,536`–`131,072` (64k–128k) | 30B–70B+ MLX 4-bit/8-bit | `Qwen4 35B A3B MLX`, large MoE/dense models |

**Why context length matters:** Agentic coding threads include tool schemas, system instructions, and file excerpts. LM Studio's out-of-the-box default (`4096` or `8192` tokens) is too small and causes immediate truncation or context-exceeded errors. Setting at least `16,384`–`32,768` (or `65,536` on 48 GB+ Macs) prevents that.

---

## 3. Automated or Manual Setup Steps

Prefer M3's built-in **Auto-configure for this Mac** button first. If configuring from the terminal for the user, verify and apply these exact steps:

1. **Install LM Studio** (if missing):
   ```bash
   brew install --cask lm-studio
   ```
2. **Bootstrap the `lms` CLI** (if `~/.lmstudio/bin/lms` doesn't exist yet):
   ```bash
   "/Applications/LM Studio.app/Contents/Resources/app/.webpack/lms" bootstrap -y
   ```
3. **Tune LM Studio defaults safely** (preserve all existing keys in JSON):
   - `~/.lmstudio/settings.json`:
     - `defaultContextLength`: `{ "type": "custom", "value": <recommended_context> }` (do not downgrade if already larger)
     - `developer.jitModelTTL`: `{ "enabled": true, "ttlSeconds": 1800 }`
     - `developer.unloadPreviousJITModelOnLoad`: `true`
   - `~/.lmstudio/.internal/http-server-config.json`:
     - `port`: `1234`
     - `networkInterface`: `"127.0.0.1"`
     - `justInTimeModelLoading`: `true`
4. **Install OpenCode CLI** (if `which opencode` is empty):
   ```bash
   npm install -g @opencode/cli
   ```
   OpenCode v2+ automatically discovers LM Studio at `127.0.0.1:1234` without extra config files.
5. **Ensure unified `LM Studio` provider in M3** (`~/.m3-code/userdata/settings.json`):
   - Keep a single OpenCode instance named `"LM Studio"` (`opencode_lm_studio`, `driver: "opencode"`, `displayName: "LM Studio"`, `enabled: true`, `config.binaryPath` pointing to `opencode`).
   - Avoid duplicate legacy ACP entries (such as `acp_open_interpreter_lm_studio`) that only expose a single hardcoded model and create a second icon in the picker rail.
6. **Start the local server & verify**:
   ```bash
   ~/.lmstudio/bin/lms daemon up
   ~/.lmstudio/bin/lms server start --bind 127.0.0.1 --port 1234
   curl -s http://127.0.0.1:1234/api/v1/models
   opencode models | grep '^lmstudio/'
   ```

---

## 4. Troubleshooting Quick Reference

- **Downloaded a model in LM Studio (e.g. Qwen) and don't see it in M3:**
  - Always look under the **purple LM Studio icon → On this Mac** (not a separate ACP/Open Interpreter icon).
  - Click **Refresh** in the LM Studio panel (or reopen it — M3 auto-syncs missing downloaded models into `opencode_lm_studio`).
- **Two local icons in the model picker rail:**
  - Check **Settings → Providers** (or `~/.m3-code/userdata/settings.json`) for an old `Open Interpreter · LM Studio` (`acp_open_interpreter_lm_studio`) instance and disable or remove it so everything stays unified inside the purple **LM Studio** tab.
- **Model fails with context length / token limit error:**
  - Check the loaded instance's context length via `curl -s http://127.0.0.1:1234/api/v1/models` and check `defaultContextLength` in `~/.lmstudio/settings.json`. Unload the under-sized instance and reload with a RAM-safe preset (`16k` / `32k` / `64k`).
- **MLX vs GGUF on Apple Silicon:**
  - Prefer **MLX 4-bit** (`lmstudio-community/*-MLX-4bit` or `mlx-community/*`) on Apple Silicon Macs for faster prompt processing and better unified memory efficiency; GGUF Q4_K_M / Q4_0 also works smoothly.
