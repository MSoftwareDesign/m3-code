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

The first signed release requires a one-time installation from GitHub Releases for anyone using an ad-hoc preview. After that, use Check for Updates in M3. Keep the bundle identifier and signing team stable.

Before publishing, configure these Actions secrets in the MSoftwareDesign/m3-code repository.

- M3_DEVELOPER_ID_P12 — base64 of a password-protected Developer ID Application certificate export including its private key
- M3_DEVELOPER_ID_PASSWORD — export password
- M3_NOTARY_API_KEY — base64 App Store Connect team API private key
- M3_NOTARY_KEY_ID and M3_NOTARY_ISSUER — the corresponding key ID and issuer ID

Keep keys outside the checkout. Restrict write access to trusted maintainers. Protect branch m3 and review workflow changes before granting access to signing secrets.

Push a higher numeric version in M3_VERSION on branch m3 to build, sign, notarize and publish the DMG, update ZIP, latest-mac.yml, checksums and Homebrew cask. A source-only push does not publish. For a dry run, use Publish M3 Code for macOS in Actions with publish disabled. Never copy a personal profile, .env file or populated archive index into this checkout.

Verify the first two signed releases on a separate Mac by installing the first DMG, checking for updates, restarting into the second release and verifying chat history and settings.

The source code is available under the [MIT License](LICENSE).
