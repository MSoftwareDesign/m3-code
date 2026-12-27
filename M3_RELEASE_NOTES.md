## What's New

- **Always-Visible High-Contrast PiP Controls**: Added a subtle top scrim and dark high-contrast button pills (`bg-black/82` → `hover:bg-black`) so the Focus arrow (`↗`), Enlarge, Minimize, and Dock buttons stay crisp over both bright white and dark windows—and never disappear on hover.
- **Z-Index & Fast-Drag Polish**: Raised the Dynamic Island preview to `z-[60]` so header toolbar icons never poke through it, and switched drag tracking to a synchronous ref so quick trackpad flicks and minimized-pill drags snap reliably across all window sizes.
