# oc-bot

OpenCode plugin: a read-only roster of the agents repository in OpenCode
Desktop, with one chat session per agent. Read-only: it never writes to the
repository.

Pinned to OpenCode 2.3.0 (experimental plugin APIs).

## Layout

```text
src/index.ts       server part: RPC handlers, session logic
src/rpc.ts         RPC contract (shared with the window)
src/model.ts       data shapes (zod, the source of the TypeScript types)
src/org/           read the repo into a model, build tree, card and health
src/sessions.ts    find-or-create the chat session per agent
src/gui.tsx        window part (./gui-experimental): panel, menu, commands, settings
src/gui/roster.tsx roster and agent card components
test/              node:test unit tests with temporary repos
```

## Commands

```sh
npm install
npm test          # unit tests
npm run typecheck # tsc
npm run build     # builds dist/gui-experimental.cjs (required for the window part)
```

Rebuild after any change under `src/gui*`: the window loads `dist/`, and the
server part loads `src/` directly.

## Install

The plugin is listed in the global `~/.config/opencode/opencode.json` (GUI parts
load only from the global config):

```jsonc
{
  "plugins": [
    {
      "package": "<absolute path to>/opencode-bots/oc-bot",
      "options": { "orgRepo": "<absolute path to>/agents" }
    }
  ]
}
```

Check it loaded with `opencode api get /api/plugin` (look for `oc-bot`, status
`active`, features `server`, `rpc`, `gui`).

## Use

- In a session, open the **+** menu of the side panel and choose **HK agents
  roster**, or run the command **HK: open agents roster**.
- Expand an agent row to see its card. **Chat** finds or creates the session
  `agent:<id>`; find it in the session list.
- **Reload** rereads the repo files. A broken file shows as a problem row; the
  rest still loads.

See `../docs/v0-plan.md` for the design, and §13 for what was verified.

## Avatars

Put an image at `avatars/<agent-id>.<ext>` in the agents repo, for example
`avatars/growth/chief.png`. Supported: png, jpg, jpeg, webp, gif, svg. Keep
files under 512 KB. Press **Reload** in the roster to show a new avatar. Agents
without a file show their initials.

## Chats

- **Open chat** on an agent opens its most recently updated chat. A new chat
  starts only when the agent has none yet.
- **Open room** on a team does the same for the team's room.
- **Recent chats** lists the latest agent and room chats, newest first.
- The pill above the composer shows the agent or room behind an open chat,
  with its state, running workers, and waiting approvals.
