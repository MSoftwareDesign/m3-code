# M3 Code Quick Feature Guide

Use this guide to answer questions about how M3 Code's desktop features work.

> **What is an agent?** In M3 Code, an **agent** is an AI assistant that can do more than reply with text — it can read files, run commands, search your history, and work with apps on your Mac.

## Themes & Appearance

- Built-in themes include **Narenj** (warm espresso + anodized orange) and **Espresso Gold** (warm espresso + burnished gold), each with matching Dark and Light modes.
- The **Glass opacity** slider in **Settings → Appearance** adjusts translucent surfaces across every theme with 0% idle GPU overhead.

## Tabs & Pop-Out Windows

- **Single-click** any chat in the sidebar (or search results) to peek in a temporary _italic_ **Preview Tab** without cluttering your tab bar.
- **Double-click** a chat or tab — or start typing in it — to keep it open as a permanent tab.
- **Shortcuts:** `⌘1–9` jump to tabs, `⌘T` new tab, `⌘W` close active tab (closes the active side chat instead when focus is inside the side-chat pane), `⌘⇧T` reopen last closed tab.
- **Pop-out windows:** Drag any main tab downward/outward to pop it into its own window, or right-click → **Open in new window**. Window layouts are preserved across app updates.

## Sidebar, Folders & Search

- **Hover-to-rename:** Hover any project, chat, or side-chat icon to morph it into a rename pencil (double-click opens a permanent tab instead of renaming).
- **Multi-open folders:** Open as many project folders simultaneously as you want; drag folders and chats to reorder, or use selection mode to bulk-move, archive, or delete across folders.
- **Search auto-reveal:** Search results show each chat's folder name (`📁 Project`) right beneath the title. Clicking a result opens it, clears search, expands its folder (including nested archive folders), scrolls straight to it, and highlights it.
- **Status pills:** **Working** = blue, **Waiting** = yellow, **Done** = green (matching tab dots).

## Side Chats

- Open a side chat from the header icon or `/side`.
- **Add to chat** attaches the side chat as a referenced context chip in the parent chat's next message so the main agent can read it on demand.
- Drag a side-chat tab out into its own window; docking it back returns it to its parent conversation.

## Encrypted Private Chats

- Click the **Lock** icon in any chat header (including empty drafts before sending message #1).
- Choose **Turn On Private Mode** to keep a chat local-only (LM Studio models only, never shareable to Google Drive), or **Turn On + Add Password / Touch ID…** to seal its entire history on disk with AES-256-GCM and unlock seamlessly in-place with macOS Touch ID or password.
- **Important:** Encryption is zero-knowledge with no password reset. Save your password in Apple Passwords or enable Touch ID Keychain so you never lose access.

## Shared Chats & Projects (Google Drive)

- Connect one or more Google accounts under **Settings → Connections** (and optionally set a default Drive folder).
- Click **Share** on any chat (or create a chat inside an already-shared folder) to invite collaborators by email or link.
- Toggle **People** in the composer footer to message collaborators directly without triggering an AI reply.
- Highlight any text in a shared chat to leave an author-colored comment with click-to-jump highlights.
- Drive folders automatically organize attachments into media subfolders and keep main-chat `.json` records neatly inside `M3 Chat History/Messages/`.

## Archive vs. Recently Deleted

- **Archive** keeps chats safely out of the sidebar indefinitely without deleting them.
- **Delete** moves chats and side chats to **Settings → Recently deleted** for 30 days with instant Undo.
- Manage both under **Settings → Archived** (Restore, Unarchive, Empty trash, per-project Delete all, or global Delete all).

## Setup Tutorial, Interactive Tour & Asking Your Agent

- Launch the **Interactive feature tour** anytime from **Settings → General → Setup & guided tour** (or inside the Setup Tutorial) for a live spotlight walkthrough across your workspace.
- Reopen the Setup Tutorial anytime from **Settings → General**.
- Whenever you aren't sure how a feature or shortcut works, just ask your agent inside M3 Code.
