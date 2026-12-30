## What's New

- **Instant Focus Wake-Up & Fast Shared Sync**: Switching back to an M3 Code window now cancels background sleep timers and syncs immediately (fixing the ~80s delay when one window was in the background). Active shared-chat polling tightened to 2s (15s hidden) with a 1.5s Drive cache.
- **Live Streaming of Collaborator Agent Replies**: While a collaborator's agent is generating a reply, M3 Code now patches a single live draft in Google Drive every ~1.2s and finalizes it on completion so both Macs watch responses stream in near real-time with zero duplicate files.
- **Link-Joined Collaborators in "People with access"**: Participants who join via an *"Anyone with the link"* share now appear in **People with access** with their name/email, a **Joined via link** badge, and a 1-click **Add** button.
- **Shared Chat Polish & Missing Basics**:
  - **Rename & Auto-Title**: Rename any shared chat inline from the header (`✎`) or sidebar right-click menu (synced to both Macs), and `"New chat"` now auto-titles from the first message.
  - **Edit & Delete Messages**: Edit or delete your own messages in shared chats, synced cleanly across collaborators.
  - **Copy, Timestamps & Clean Model Labels**: Remote collaborator and agent messages now include Copy buttons and timestamps, and model badges display friendly names (e.g. `Qwen4 35B A3B`) instead of raw slugs.
