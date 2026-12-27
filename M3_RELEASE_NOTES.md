## What's New

- **Click-to-focus on Peekaboo Live Screen Preview**: Resolved `app_target` / `appTarget` in Peekaboo tool calls so clicking the floating preview (or its Focus button) brings the viewed app (e.g. Bambu Studio) straight to the front—just like Codex Computer Use.
- **Lower GPU cost during live video preview**: Removed 4 redundant `backdrop-blur-md` overlays sitting directly on top of the 24 fps `<video>` stream so Chromium no longer runs 4 per-frame video-readback GPU blur passes while the preview is open.
