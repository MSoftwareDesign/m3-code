## What's New

- **True At-Rest Encryption for Private Chats (AES-256-GCM + scrypt)**: Inside any Private Mode chat's lock menu, click **Encrypt with Password / Touch ID…** to seal the chat's messages, events, and optional title into an AES-256-GCM encrypted `.vault` file and wipe plaintext from `statev2.sqlite` while locked — unreadable even from shell or direct SQLite inspection.
- **Native macOS Touch ID Unlock & Apple Passwords Helper**: Enable **Touch ID unlock** to store the chat's key encrypted in macOS Keychain and unlock with your fingerprint in one tap, generate a strong passphrase, copy it, or jump straight into **Apple Passwords** with one click. Unlocked keys stay strictly in process memory and automatically re-encrypt when you click **Lock now** or quit M3 Code.
