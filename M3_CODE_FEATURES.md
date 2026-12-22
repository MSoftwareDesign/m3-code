# M3 Code Custom Features vs. Upstream T3 Code

This document summarizes what is custom to **M3 Code** (`com.msoftwaredesign.m3code`) versus upstream **T3 Code**, so any linked agent or developer can quickly explain features and make safe changes.

## Added in M3 Code (Custom Build)
- **M3 Code Branding & Setup Guide:**
  - Orange/black M3 app icon and splash screen (`apps/web/index.html` → `/m3-app-icon.png`).
  - Consistent **M3 Code** UI branding across Settings, dialogs, and notifications.
  - First-run **M3 Code Setup Tutorial** (`M3SetupTutorial.tsx`) that opens after initial onboarding completes (never covering `/welcome`), with 1-click links into Settings, Mac permission checks, and replay in **Settings → General → Setup tutorial**.
- **Multi-Window Support (Notability-style):**
  - Right-click any sidebar thread → **`Open in new window`** (`threadPopoutWindowsEnabled` defaults to `true`).
  - Drag a thread horizontally past the sidebar edge to pop it out (`Sidebar.tsx`), or use **Show window** (orange border flash).
  - **Dock right-click → `New Window`** and **File → `New Window` (`⌘⇧N`)**.
- **Upgraded Side Chats:**
  - Open in split-pane inside both the main window and popped-out windows (`/side`).
  - **`From <parent title>`** header above an inline-renamable side-chat title, colored with customizable **`Side chat color`** (`Settings → Appearance`).
  - Background **`Refresh context`** syncs new parent messages on send (never spamming the composer) with a live subtle indicator.
  - Drag a side-chat tab away from the tab strip (or click the pop-out icon) to open it in its own window, and **`Dock back`** to return it to the parent split pane.
  - Optional close confirmation (`confirmSideChatClose`, default `true`) before closing a side chat across `X`, middle-click, and close actions.
- **Unified 30-Day Recently Deleted:**
  - Deleting any chat or side chat with messages moves it to **Recently deleted** for 30 days with an **Undo** toast, countdown, **Restore**, permanent delete (with confirmation), **Empty**, and automatic expiry cleanup (`sideChatTrashStore.ts`, `SidebarRecentlyDeletedShelf.tsx`). Empty chats delete immediately.
- **Smart Usage-Limit Recovery & Multi-Account Switching:**
  - `Settings → Threads`: drag-and-reorder backup providers (`@dnd-kit`), exclude/skip toggles, **`Try another account of the same provider first`**, ordered fallback chain, and **Max task complexity for local fallback**.
  - Isolated multi-account Antigravity storage (`AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true`, server-side in `antigravityAuthSupport.ts`).
- **Notifications & Completion Chimes:**
  - Synthesized macOS-style completion sounds (`Glass`, `Ping`, `Chime`, `Subtle tap`, `Default (M3)`) with **Test** button and `localStorage` persistence (`m3.completionSound.v1`). Sound plays for the open chat too when sound is enabled in `Thread notifications`.
- **Smooth 24 fps Live Screen Preview (`Screen view`):**
  - Electron `desktopCapturer` stream (`getLiveScreenPreviewSource`) with Peekaboo JPEG fallback, matching both Codex Computer Use and Peekaboo commands.
- **Local AI Runtime Strip & LM Studio Automation:**
  - Loaded model state, context length, quantization, memory footprint, quick `Unload`, auto-start, RAM-capped context presets (`16k`/`32k`/`64k`), and idle auto-unload TTL.
- **Inline Peekaboo Health & Permissions Check:**
  - **Settings → Providers → GUI control permissions (Peekaboo)** (`PeekabooPermissionsSection.tsx`).
- **Curated Defaults & Persistent Sidebar Folders:**
  - `glassOpacity: 40`, `diffColorScheme: "blue-orange"`, `snapShotEnabled: true`, `threadPopoutWindowsEnabled: true`, `confirmSideChatClose: true`, and **`No project`** pinned at top when sorting.

## Safe Deployment Checklist
- Live web frontend comes from `desktop-settings.json` → `customFrontend.directory` (`t3code-custom/apps/web/dist`). Always rebuild `t3code-custom/apps/web/dist` for UI changes.
- Desktop app bundles (`M3 Code.app`) are built with `T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR=1` and `VITE_T3_LOCAL_MODEL_KEY`, ad-hoc signed, and swapped safely only when idle.
- GitHub releases on `MSoftwareDesign/m3-code` should include `M3-Code-<ver>-arm64.dmg`, `M3-Code-<ver>-arm64-mac.zip`, and `latest-mac.yml` so in-app updates work automatically from `0.1.34+`.
