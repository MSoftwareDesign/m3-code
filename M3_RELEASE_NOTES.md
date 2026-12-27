## What's New

- **Live screen preview toggle in Settings**: Added **Settings → Chat → Activity → Live screen preview** so you can disable or enable the floating Computer Use preview anytime.
- **Zero background GPU capture when minimized**: Fixed a bug where minimizing the Computer Use preview (or hiding/backgrounding M3 Code) kept `ScreenCaptureKit` streaming at 24 fps in the background. Full crisp `960×640 @ 24 fps` quality is preserved when open, with redundant `backdrop-blur-2xl` removed from the opaque video frame.
- **Eliminated remaining 120Hz glass repaints**: Replaced the remaining uncapped `animate-pulse` dots on working chat tabs and the sidebar update badge with stepped GPU-composited animations (`m3-soft-pulse`) to further reduce macOS `WindowServer` and GPU usage while chats are running.
