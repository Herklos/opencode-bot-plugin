# Threebot-style UX for oc-bot

Reference: https://github.com/RokaSwK/threebot (a messaging app for personal bots, built on T3 Code).
Its screens: a left column with search and +, a row of pinned bots as large tiles, a list of chats with
time and last message, a centred name pill over the chat, a "working" line with a pulsing dot, and a
rounded composer with + and a mic.

## What oc-bot now matches

| Threebot | oc-bot |
|---|---|
| Pinned bots as large tiles | Roster top row: P and each team chief, with the open bot highlighted |
| Chat list rows: face, name, time, last message | Roster rows: face, name, time since the chat moved, last reply |
| Search in the list | Search field in the roster, matching name, role or id |
| A bot with a face, colour and state | Face per bot (colour from the id); eyes show the state: closed when idle, blinking when working, wide when waiting, crossed on failure |
| Centred name pill over the chat, with state | `session.header` slot: face, name, state and a pulsing dot while working |
| Group of chats by area | Team groups with the room button |

## What cannot match yet, and why

- **Message bubbles and the composer.** OpenCode owns the session timeline and composer. The plugin SDK
  offers no timeline surface except `session.header`, `CodeBlock` and `CodeBlockAction`. Bubble colours and
  shapes would need `Style` CSS on host class names, which is fragile.
- **The left column.** Threebot's list is the app's own sidebar. The `sidebar.section` slot that would let a
  plugin add a section there is open upstream (anomalyco/opencode#62153) and not in SDK 2.3.0. Until it
  ships, the same content lives in the side panel.
- **Share, mentions, attachments, voice.** Not part of the SDK surface oc-bot uses.
- **Full-screen chat with a bot-only layout.** The SDK has no Home panel and no draft-screen panel
  (anomalyco/opencode#59802, #60883).

## Known gaps in this slice

- Previews are filled from replies the plugin hears after it starts (`session.text.ended`), and kept in
  plugin storage. A bot that has not replied since then shows its role instead of a preview.
- The window was built and checked through the accessibility tree and the live RPC. The screen was not
  captured: Screen Recording is still denied for the desktop automation tool.
- A bot chat is now found by the session's `agent` field, the rule `agentOpen` uses. OpenCode renames a
  chat after its first message, so title matching alone would lose the chat.

## Next steps

1. Watch anomalyco/opencode#62153. When `sidebar.section` ships, move the pinned tiles and the list into
   the sidebar and keep the side panel for the list details.
2. Backfill previews from session messages when the SDK exposes them to plugins, so rows show a last
   message on the first open after a restart.
3. Grant Screen Recording and compare the roster and header with the reference screens.
