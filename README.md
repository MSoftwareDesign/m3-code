# M3 Code

M3 Code is an unofficial macOS desktop fork of [T3 Code](https://github.com/pingdotgg/t3code). It is not affiliated with T3 Tools, Inc.

## Download

[Download the latest M3 Code release](https://github.com/MSoftwareDesign/m3-code/releases/latest)
for Apple Silicon. Open the DMG and drag M3 Code to Applications. Preview releases are
ad-hoc signed. If macOS blocks an app you trust, see
[Apple’s instructions for opening it](https://support.apple.com/guide/mac-help/mh40616/mac).

To install through Homebrew after the first release is published:

```sh
brew tap msoftwaredesign/m3 https://github.com/MSoftwareDesign/m3-code.git
brew install --cask msoftwaredesign/m3/m3-code
```

Update with `brew update` and `brew upgrade --cask msoftwaredesign/m3/m3-code`, or download
the newest DMG. The preview uses its own `~/.m3-code` data directory and connects to accounts
you sign into on that Mac. Personal archive indexes and machine-specific bridge credentials
are excluded from releases.

## Maintaining M3

Run these commands from a clean checkout of the `m3` branch:

```sh
git remote add upstream https://github.com/pingdotgg/t3code.git  # once
git fetch upstream main --tags
git merge upstream/main
```

Review the merge, resolve conflicts, and run the relevant tests before pushing. Keep
upstream publishing and deployment workflows out of the M3 branch. Review the full
diff for private data, especially the archive index, which must remain `[]` in the
shared repository.

From GitHub Actions, run **Publish M3 Code for macOS** on `m3` with a new numeric
version. The workflow builds the desktop shell, server, and web frontend together,
publishes the DMG with its SHA-256 checksum, and advances the Homebrew cask.
Upstream tags are independent of M3 release tags. Use a fresh M3 version for each release.

The source code is available under the [MIT License](LICENSE).
