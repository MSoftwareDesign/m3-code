# Guest links

Share a chat or selected chats from one project. Your guest needs only a browser. Guests see messages and agent activity stream live, and any message they send waits for your approval before running.

## Prerequisites and sharing

- Enable **Settings → Labs → Guest links** on the host machine (turning it off pauses all active guest links on that machine).
- Link the host to [T3 Connect](./remote-access.md) and keep it online while the guest uses the link.

1. On desktop or web, open a chat and choose **Share chat → Live link**. For **This chat**, create a live link. For **Project**, select up to 20 chats, create the project link and copy it before closing the dialog. Mobile supports individual guest links.
2. Send the copied link to one person (works in one browser and expires after 24 hours).
3. Guest messages appear at the end of the thread (**Request** in the sidebar). Choose **Send** to run as a normal turn (in the thread's current permission mode—review text and files first) or **Dismiss**.

Choose **Stop sharing** anytime to revoke immediately. Archiving the thread, generating a new link, or unlinking T3 Connect also ends the link.

## Sharing a project

Your guest enters their name once and switches chats using the tabs. You approve each request in its own chat. Approved requests use the host’s provider allowance and permissions. Review requests carefully, especially if the agent can run commands or use apps.

Only the chats you select are included. Private chats and chats with existing links are excluded. New chats and chats moved into the project stay unshared until you send a new invitation for them. Moving a chat out immediately ends its project access, even if the guest has it open. Moving it back requires another invitation. Separate individual links stay active across moves.

To remove one chat, open **Share chat → Live link → Project** and choose **Stop sharing** beside it. To revoke the whole invitation, stop sharing each included chat. Revocation cannot remove copies the guest already saved.

Use **Hand off** to send an independent copy that the recipient can continue with their own provider. **Link Macs** opens machine access and connection settings. Only use it if you intend to grant broader access to a computer.

## What guests can see and attach

- **Visible**: Thread messages, files, agent replies, images, reasoning, plans, questions, and command output. Anything the agent printed is visible—only share threads you're comfortable exposing.
- **Restricted**: No diffs, file browser, model switching, forking, reverting, or answering approvals/questions.
- **Attachments**: Up to 4 files (10 MB total) per message (PNG, JPEG, GIF, WebP images + other files), up to 20 MB total across pending unapproved messages. Dismissing or ending the link deletes pending files.
