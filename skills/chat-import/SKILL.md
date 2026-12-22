---
name: chat-import
description: Guide users through exporting their chat history from ChatGPT, Claude, Gemini, or local Codex / Claude Code sessions and importing it into M3 Code.
---

# Guided Chat Import for M3 Code

Use this skill whenever a user asks how to export their past conversations from **ChatGPT**, **Claude**, **Google Gemini**, **Codex**, or **Claude Code** and bring them into **M3 Code**.

---

## 1. Local Coding Sessions (Instant — No Email Wait)

- **Codex CLI / Codex app** (`~/.codex/sessions`) and **Claude Code** (`~/.claude/projects`):
  - Open **Settings → General → Import chats → Import local sessions** (or **Settings → About → Welcome page**).
  - M3 automatically scans local sessions on this Mac and imports them directly with full history — no manual export file needed.

---

## 2. Cloud Web Chat Exports (Timeless Approach)

Provider menus occasionally change labels, so prefer official entry points and inspect the live web/help docs if a button moved:

1. **ChatGPT (OpenAI):**
   - Go to `https://chatgpt.com` → account **Settings** → **Data Controls** (or Privacy / Account Data) → **Export data**.
   - OpenAI emails a download link containing a `.zip` with `conversations.json`.
   - Typical wait: minutes to a few hours.
2. **Claude (Anthropic):**
   - Go to `https://claude.ai` → account **Settings** → **Privacy** (or Account Data) → **Export data**.
   - Anthropic emails a download link containing a `.zip` with `conversations.json`.
   - Typical wait: minutes to a day.
3. **Google Gemini:**
   - Go to `https://takeout.google.com`.
   - Deselect all, select **Gemini Apps**, and create a one-time `.zip` export (JSON format is cleanest; HTML also works).
   - Google emails a download link containing `Takeout/My Activity/Gemini Apps/MyActivity.json` (or `.html`).
   - Typical wait: minutes to a few days.

If the user has requested an export and is waiting for the email:
- Remind them to click **Waiting for email** on that provider card in **Settings → General → Import chats** so M3 keeps a resume bookmark. They can close the dialog and keep using M3 immediately.

---

## 3. Importing the Downloaded Archive into M3 Code

1. Open **Settings → General → Import chats** (or the **Import Your Chats** step in the Setup Tutorial).
2. Click **Choose .zip, .json, or folder** (or paste the path to the downloaded `.zip`, `conversations.json`, or extracted folder).
3. M3 automatically detects **ChatGPT**, **Claude**, **Gemini**, or **mixed** folders, previews the conversation & message count, and imports them into **Imported Chats** grouped by provider (`ChatGPT`, `Claude`, `Gemini`).
4. **Safe to re-run:** Deterministic thread IDs skip already-imported chats automatically, and imported threads keep `historyOrigin: "v1_import"` so the user can continue any imported conversation with any model in M3.
