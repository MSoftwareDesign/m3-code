## What's New

- **Smart T3 Upstream Sync (`Settings → About`)**: Compares `MSoftwareDesign/m3-code` against upstream `pingdotgg/t3code` (combining exact GitHub Actions merge-conflict reports with live GitHub API checks) and clearly classifies updates as **Up to date**, **Clean T3 Upstream Update**, or **Intertwined T3 Updates**.
- **1-Click AI Review & Selective Merge Prompt**: Inspect overlapping M3 files, browse & filter recent notable upstream T3 features/fixes, optionally check specific T3 features you want to port, and copy a ready-to-send AI review & selective-merge prompt in one click.
- **Clear Update Origin Badges (`M3 Code Update` vs. `T3 Upstream Update`)**: **What's New** in **Settings → About**, GitHub Releases, and the macOS **Check for Updates…** dialog now clearly distinguish M3 Code customization releases from clean upstream T3 Code sync updates.
- **Upgraded Automated Upstream Sync Workflow**: Fixed GitHub Actions job permissions, added automatic `T3 Upstream Update` release-note tagging on clean merges, and published live `status.json` snapshots to the lightweight `m3-upstream-status` branch without polluting `m3`.
