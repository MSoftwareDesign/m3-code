## What's New

- **Popped-Out Chat Windows Reliably Survive Auto-Updates**: Fixed two update-time race conditions (`closeAllThreadPopouts` wiping `localStorage` on shell unmount and macOS `autoUpdater`'s `before-quit-for-update` firing before `before-quit`), plus guarded multi-window restoration so every detached chat reopens in its exact position and monitor after installing an update.
- **Smooth Responsive Shared Chat Header**: On narrow/popped-out windows (`< 34rem`), the project prefix folds cleanly and participant pills animate smoothly into initial circles so titles and action buttons never clip at any window size.
- **Faster Consecutive Local AI Turns**: Added a 15-second warm-model fast-path cache in LM Studio pre-flight so back-to-back local messages skip redundant HTTP round-trips.
