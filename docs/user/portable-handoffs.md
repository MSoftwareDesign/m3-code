# Context in portable handoffs

When you switch providers mid-thread, continue after a portable restart, or fork a thread the provider cannot resume natively, T3 Code transfers a budgeted selection of conversation history to the new provider session.

With **Resume after usage limits** enabled, M3 automatically hands a blocked turn off to another available provider and records the switch in the conversation. It uses the original turn's reasoning level to rank backup models. Low prefers fast models, Medium or unspecified effort prefers general-purpose models, and High or above prefers stronger models. Each backup receives a portable handoff. If a backup also reaches its limit, M3 can try another provider or return to one whose limit has reset. It prefers eligible cloud models and can use a configured LM Studio model for lighter work. When no eligible model is available, M3 waits for a reset. Automatic handoffs use zero banked reset credits.

You can also set an explicit backup for a thread, such as “If Codex hits its usage limit, continue with Gemini Carbon.” The backup applies to the provider selected when you set it. Ask the agent to disable model switching for a thread if you want it to wait for the original provider.

In **Settings → Threads → Usage limits**, you can authorize one banked Codex reset for the next 12 hours. M3 uses it only when automatic recovery is on, Codex reports an exhausted window, a credit is available, and no backup could continue. M3 consumes the authorization before contacting Codex, then resumes after a fresh usage check confirms the reset. You can cancel unused authorization from the same settings row.

## What transfers

- Short conversations transfer intact.
- Longer conversations prioritize the original request, recent user/assistant turns (including partial work from interrupted turns), and key activity like command outcomes.
- Your new prompt is never shortened to make history fit.
- Codex receives historical messages directly when supported; other providers receive attributed conversation context.
- Reasoning traces, raw tool-call state, and attachments are not copied.
- Omitted history is referenced so the agent can retrieve saved messages on demand using T3 Code's thread-reading tool. Still, repeat any critical constraint in your next message if you want to be sure.

## Context limits and configuration

If the target session doesn't have enough context room, T3 Code automatically starts a fresh provider session with a bounded history selection and sends your request—no manual `/compact` needed. If your request and attachments alone exceed the model's window, shorten the message or choose a larger-context model.

- **History budget**: Operators can set `T3CODE_CONTEXT_HANDOFF_TOKEN_CAP` (default `16000`, range `1024`–`64000`) to adjust the initial history allowance. Imported history has a separate 64,000-byte ceiling.
- **Fallback estimates**: When a model doesn't report capacity, T3 Code assumes a 128,000-token window, reserves at least 16,000 tokens (or 25%) for instructions/tools/work, and conservatively estimates 1 token per UTF-8 byte, 8,192 tokens per image, and 4,096 tokens per other attachment.
- Running background work stays intact during recovery—let it finish or stop it before retrying a handoff.
