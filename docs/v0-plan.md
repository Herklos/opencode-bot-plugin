# Bot UI v0: `oc-bot` OpenCode plugin

Status: plan, not started. Written 2026-11-15 against OpenCode v2.3.0.
Scope: a read-only roster and one-to-one chat with each agent, inside OpenCode
Desktop. Everything else in the earlier migration plan (rooms, approvals,
voice, schedules, fallback) comes after v0.

## 1. Goal and success criteria

v0 lets the human, in OpenCode Desktop:

1. See the org as a tree (Board, HQs, subteams, agents) in a side panel.
2. Open any live agent and get a chat session with it, reusing the same
   session on every click.
3. See each agent's card: description, reports-to, autonomy, model, tool
   profile, subagents, and whether its memory folder exists.
4. Open the repo's `AGENTS.md` and the org roster from a command.

Done when all of these hold on the Growth slice and on the primary agent:

- The roster lists the primary agent and the Growth HQ with the right parents and subteams.
- Clicking the Growth chief opens a session titled `agent:growth/chief` with that agent
  selected. A second click reuses that session, even after restarting Desktop.
- The agent card matches `org/agents/growth/chief.yaml` and the agent file.
- The plugin survives an OpenCode server restart and a Desktop restart.
- A malformed org file shows an error row in the panel and does not break the
  rest of the roster.
- `opencode run`, the TUI, and existing sessions are unaffected.

Out of scope for v0: rooms and multi-agent chat, approvals pill, voice,
schedules and the agenda, memory browsing and search, fallback status, Anytype
(read-only export is separate), mobile and web, writing to the repo from the UI.

## 2. Where it lives

This repository (`opencode-bots`) is the plugin's home. The plugin reads the
agents repo through its `orgRepo` option, so UI and file layout are versioned
separately but tested together:

```text
opencode-bots/
├── docs/
└── oc-bot/
    ├── package.json            exports: ".", "./rpc", "./gui-experimental"
        ├── src/
        │   ├── index.ts            server part: Plugin.define, RPC handlers, session logic
        │   ├── rpc.ts              typed RPC contract (shared by server and GUI)
        │   ├── org/
        │   │   ├── load.ts         read org/ and .opencode/agents/ into one model
        │   │   ├── parse.ts        YAML and frontmatter, with per-file error capture
        │   │   └── model.ts        Team, Subteam, Agent types and the tree builder
        │   ├── sessions.ts         find-or-create agent sessions, storage mapping
        │   ├── gui.tsx             ./gui-experimental entry (Plugin.define)
        │   └── gui/
        │       ├── definition.ts   os, stores, i18n (en)
        │       ├── contract.ts     tokens other plugins may import (none in v0)
        │       ├── roster.tsx      Panel "HK" and its tree view
        │       ├── card.tsx        agent card view
        │       ├── settings.tsx    SettingsPage with repo path and health
        │       └── commands.ts     Command entries
        ├── test/                   unit tests (node:test) with fixture org files
        ├── vite.config.ts          gui() preset from @opencode/plugin/gui/vite
        └── README.md
```

Loading: the GUI part only loads from the **global** `opencode.json`, so the
entry goes there with an absolute path. The repo's `opencode.jsonc` is not used
for this, since Desktop does not read it for GUI parts:

```jsonc
// ~/.config/opencode/opencode.json
{
  "plugins": [
    { "package": "~/path/to/opencode-bots/oc-bot",
      "options": { "orgRepo": "<agents-repo>" } }
  ]
}
```

`orgRepo` is passed as an option so the plugin does not guess the path. The
server part reads it in `setup` from `ctx.options`. Changing the option reloads
the plugin. Note that this file currently holds a plaintext secret; that is a separate
cleanup item.

## 3. Architecture

Two processes, one contract:

```
Desktop window (GUI setup)           OpenCode server (server part)
  roster.tsx / card.tsx   ── RPC ──►  index.ts handlers
  commands / settings                   ├─ org/load.ts  (reads repo files)
                                        ├─ sessions.ts  (ctx.session.*)
                                        └─ ctx.storage   (agent → session id)
```

- **Server part** owns all file reads and all session calls. The window never
  reads the repo directly, so the same code works for the TUI later.
- **RPC contract** (`src/rpc.ts`) is the only shared type between server and
  window. The window imports it from `./rpc`, which exports the contract
  without the implementation.
- **Window** renders what RPC returns. It holds no org state beyond what the
  panel needs to render.

## 4. RPC contract (v0)

| Method | Input | Output | Notes |
|---|---|---|---|
| `org.tree` | `{}` | `{ teams: TeamNode[], errors: FileError[] }` | Board, HQs, subteams, agents. Sorted by name. |
| `agent.card` | `{ id }` | `AgentCard` or `NotFound` | Frontmatter, org YAML, subagent list, memory-folder flag. |
| `agent.open` | `{ id }` | `{ sessionID, created: boolean }` | Find or create the `agent:<id>` session, then switch its agent. |
| `repo.info` | `{}` | `{ path, exists, dirty, head }` | For the settings page. Read-only git status. |
| `health` | `{}` | `{ ok, orgFiles, agentFiles, loadedAt }` | Counts for the settings page. |

Shapes (abridged):

```ts
type AgentCard = {
  id: string            // "growth/chief"
  name: string          // "the Growth chief – Chief of Growth"
  description: string
  mode: "primary" | "all" | "subagent"
  model: string         // "mistral/zai-glm-5-3-flash"
  team: string          // "Growth HQ"
  subteam?: string
  reportsTo?: string    // agent id
  autonomy: string
  toolProfile?: string
  harnessProfile?: string
  subagents: string[]   // hidden worker ids
  memory: { folder: string; exists: boolean }
  source: { agentFile: string; orgFile: string }  // repo-relative
}
```

Errors are data, not exceptions: a bad file becomes a `FileError` with its path
and message, and the tree still returns.

## 5. Server part details

### 5.1 Org loading

- Read `org/teams/*.md`, `org/subteams/**/*.md`, `org/agents/**/*.yaml`, and
  `.opencode/agents/**/*.md` (skip the `--` workers in the tree; keep them for
  the card's subagent list).
- Frontmatter: split on `---`, parse YAML. Use the `yaml` package (pin the
  version). Do not hand-roll YAML.
- Join by id. Agent id = path under `.opencode/agents/` without `.md`. An org
  YAML whose `id` disagrees with its path is an error row.
- Cache the result in memory. Reload on the `file.watcher.updated` event
  (verify this event name against the event list before relying on it), and
  on a manual `org.tree` call with `{ force: true }` as a fallback.
- Never write. The plugin has no write path in v0.

### 5.2 Agent sessions

- Session title: `agent:<agent-id>`. The title is the identity; it is what the
  user sees in the session list, so it must be readable.
- Mapping: store `agent:<id> → sessionID` in `ctx.storage` as a backup. On
  `agent.open`, first look up by the stored id with `ctx.session.get`; if it
  is gone, search `ctx.session.list` by title; only then create one. This
  survives a deleted or moved session.
- Create: `ctx.session.create({ title })`, then
  `ctx.session.switchAgent({ sessionID, agent: id })`. The agent must exist in
  `ctx.agent.list()`. If the agent is missing (for example its file has an
  error), return an error row, not a session.
- Directory: sessions use the plugin's location. Open the repo as the project
  directory in Desktop; document that the sessions appear under that project.
- `agent.open` returns the id. The window navigates with the layout API (see
  §6.3).

### 5.3 Hooks in v0

None. v0 does not change prompts, models, or permissions. Adding hooks is a
separate decision after the roster works.

### 5.4 Permissions

The plugin never edits files, runs shell commands, or calls Anytype. The repo
config's permission rules still apply to the agents it opens.

## 6. GUI part details

### 6.1 Definition

- `os`: omit (runs everywhere Desktop runs).
- `stores`: `ui.collapsed` (Schema.Record of team id to boolean), kept per
  user with `Store.global`. Persists tree collapse state.
- `i18n.en`: all strings. No other locales in v0.

### 6.2 Panel "HK"

```tsx
ctx.add(Panel, {
  id: "roster",
  region: "side",
  mobile: { title: "HK", order: 45, kind: "menu", icon: "file-tree" },
  list: (input) => (input.open.includes("roster") ? [rosterTab] : []),
  render: (props) => <Roster session={props.session} tab={props.tab} />,
})
```

- The roster renders the `org.tree` result: Board, HQs, subteams, agents.
- Agent rows show a status dot. v0 uses only "has a session" (from
  `agent.open` results cached per agent); live busy/idle is v0.1, because the
  status API needs verification.
- Clicking an agent row calls `agent.open`, then navigates to that session.
- Error rows render with the file path and message, styled as warnings.
- Read `props.session` and `props.tab` only inside render (per the docs, they
  update in place when the user switches sessions).
- Launcher: the `MenuItem` for `session.panel` opens the roster tab (so the
  user can find it from the **+** menu).

### 6.3 Navigation

The roster must open a session. Verify these names before coding (they came
from the GUI docs but I have not run them):

- `ctx.layout.open(panelKey, session)` opens a panel tab.
- A way to navigate to a session by id (look for `ctx.sessions` or a route
  helper in the GUI reference).

If no navigation API exists in v2.3.0, v0 falls back to showing the session
id and a copy button, and the gap goes into the report.

### 6.4 Agent card

- A panel tab `agent` with `file` set to the agent's `.opencode/agents/...md`,
  so it shows up among the session's open files.
- Shows the fields of `AgentCard`, a **Chat** button (calls `agent.open`), and
  an **Open file** link that opens the agent's source file.
- The card is opened from the roster row's context menu or by double-click.
  Use `ctx.add(Command)` for "HK: show agent card" with an id argument if the
  palette supports arguments; otherwise a single-agent picker.

### 6.5 Commands

| Command id | Title | Action |
|---|---|---|
| `roster` | HK: open roster | Opens the roster panel tab. |
| `org-reload` | HK: reload org | Calls `org.tree` with `force: true`. |
| `open-agents-md` | HK: open AGENTS.md | Opens `AGENTS.md` in the repo. |

Keybinds: none by default.

### 6.6 Settings page

`SettingsPage` with id `oc-bot`, title "HK agents", showing:

- Repo path (from the option) and whether it exists.
- `health`: counts of teams, agents, and errors.
- Button: reload org.

Built with the app's `ui.SettingsLayout` and `ui.SettingsSection` components.

## 7. Repo changes needed first

These are small edits in `<agents-repo>`, done before the plugin:

- Add the Growth-slice `org/agents/growth/*.yaml` `id` field so the YAML id
  matches its path. (Today the YAML has `id`; verify it matches `growth/...`
  paths, and fix the generator if not.)
- Add `drafts/` and `memory/agents/` placeholders with a `.gitkeep` each, so
  the card's memory flag has something real to check. Keep them out of
  generation.
- Generate `org/roster.md` with the same ids the tree uses.

## 8. Testing

| Level | What | How |
|---|---|---|
| Unit | Org parsing, tree building, error capture, id/path check | `node:test` with fixture org folders (copy a small set into `test/fixtures/`; do not read the real repo in tests). |
| Unit | Session find-or-create logic | Fake `ctx.session` and `ctx.storage` objects; cases: first open, second open, session deleted, agent missing. |
| Contract | RPC shapes | Type-check `src/rpc.ts` against the handler return types; one JSON-schema snapshot per method. |
| Integration | Server part loads in OpenCode | `opencode run --agent growth/chief "ping"` with the plugin in config; check `opencode mcp list` is unaffected. |
| GUI smoke | Desktop shows the panel and opens a session | Manual checklist (below); repeat after each OpenCode upgrade. |
| Regression | Export idempotence | Run the generator twice; the plugin test fixtures must stay green. |

Manual GUI checklist (run in Desktop, record the result in the plugin README):

1. Restart Desktop. The **HK** tab appears in the side panel.
2. Roster shows the primary agent under Board and Growth HQ with the Growth chief, Growth specialist A, Growth specialist B,
   Growth specialist C, Growth specialist D under it, and the three subteams.
3. Click the Growth chief. A session `agent:growth/chief` opens with the Growth chief selected.
4. Click the Growth chief again. The same session opens; no duplicate in the list.
5. Rename a file in `org/` to break its id. The roster shows one error row and
   the other agents still load.
6. Restart the OpenCode server (`opencode service restart`). Click the Growth chief
   again: the same session is reused.

## 9. Milestones

| Milestone | Content | Exit |
|---|---|---|
| M0 | Repo prep (§7), plugin skeleton, both builds run, plugin loads in Desktop with a "hello" panel | Panel visible in Desktop |
| M1 | Org loader and `org.tree` with tests | Tree matches the Growth slice; malformed-file test passes |
| M2 | `agent.open` with find-or-create and tests | Manual checklist items 3, 4, 6 pass |
| M3 | Roster panel, navigation, error rows | Manual checklist items 1–2, 5 pass |
| M4 | Agent card, commands, settings page | Card matches YAML; commands run |
| M5 | Documentation, upgrade notes, first daily use | README has the checklist results; one week of use without a blocker |

Rough effort: M0 1 day, M1 1–2 days, M2 1 day, M3 2 days, M4 1–2 days, M5 1 day,
plus time to verify the open APIs (§10). About a week of focused work.

## 10. Open questions to verify first (spike, half a day)

These are needed before M2 and M3. Verify each against the live app and write
the answer into this file.

1. **Session navigation.** Which call routes Desktop to a session id? (§6.3)
2. **Agent at create time.** Does `ctx.session.create` accept `agent`, or must
   `switchAgent` follow? The plan assumes the latter.
3. **Session list filter.** Does `ctx.session.list` filter by title? If not,
   search client-side; the cost is acceptable for a few hundred sessions.
4. **File watcher event name.** Confirm the event that signals repo file
   changes before using it for reload. The fallback is a manual reload command.
5. **Panel key.** Confirm `ctx.layout.open` takes `${id}:${tab}` as the plugin
   doc shows, using the real plugin id.
6. **Status dot.** Is there a session-status event or API usable in v0? If not,
   v0 ships without live status (§6.2).
7. **Global config path.** Confirm Desktop accepts an absolute path in
   `plugins` and reloads when `orgRepo` changes.

## 11. Risks

- **Experimental GUI API.** It may change between OpenCode releases. Mitigation:
  pin OpenCode 2.3.0 in the README, test after each upgrade, and keep the
  window code thin so the change is local.
- **Global config only.** GUI parts load from the global config, so every
  project on this machine gets the HK panel. Acceptable for v0; mention it in
  the README.
- **Plaintext secret in global config.** A plaintext API key sits in
  `opencode.json` next to the plugin entry. Rotate it and move it out (for
  example to a `{file:}` reference) before the plugin ships.
- **Org drift.** The UI shows the files, so it is only as current as the repo.
  The export is still the way the repo is updated from Anytype, until cutover.
- **No write path.** A user may expect to edit an agent from the card. v0 shows
  the source file and does not edit it.

## 12. After v0

In priority order, each as its own plan:

1. Live status (busy/idle, subagents running) from session status events.
2. Rooms: a session per group with the lead agent and `@mention` routing.
3. Approvals pill from `ctx.permission.list`, with reply buttons.
4. Agenda panel from `schedules/` once the schedules backend is chosen.
5. Memory browser on `memory/agents/<id>/`.
6. TUI part (`./tui`) with `/hk-agent` and `/hk-roster`.

## 13. Implementation notes (built 2026-11-15)

Status: v0 built and installed. Verified on OpenCode 2.3.0 by calling the RPC
methods through the server API. The Desktop window was not checked visually;
see "Not verified" below.

### Spike answers (§10)

1. **Navigation to a session:** no documented API. v0 does not navigate. Chat
   shows the session title (`agent:<id>`) and the session appears in the list.
2. **Agent at create time:** yes. `session.create` accepts `agent`, so there is no
   separate `switchAgent` call.
3. **Session list filter:** `session.list` accepts `search` and `directory`. The
   code still matches the exact title on the page it gets back.
4. **File watcher event:** not used. The server reloads plugin source on save
   (observed in the log); org data reloads via the Reload button or the
   `reload` RPC.
5. **Panel key:** `ctx.layout.open(`${ctx.id}:roster`, session)` as documented.
6. **Status dot:** not in v0.
7. **Global config path:** the absolute path in `plugins` is accepted and the
   plugin is listed as active.

### Changes from the plan

- **Agents are checked in the repo's location.** The plugin's own `ctx.agent.list()`
  reads the plugin's location, which does not contain the repo's agents. The
  check uses `{ location: { directory: orgRepo } }`. Found by testing, not from the
  plan.
- **RPC schemas are JSON Schema,** generated from zod with `z.toJSONSchema`. zod
  objects did not satisfy the RPC typings in OpenCode 2.3.0. zod stays the source
  of the TypeScript types.
- **The agent card is shown inline** under the agent row, not as its own panel tab.
  It needs no extra tab state; a tab per agent can come later.
- **Card and org data are read per request from a cache.** Reload refreshes it.
- **No `org.tree` `force` option.** `reload` replaces it.
- **Settings page** is plain elements, not the app's `ui.Settings*` components.

### Verified by calls

- `health`: 2 teams, 6 agents, 18 workers, 0 errors on the real agents repo.
- `orgTree`: Board with the primary agent; Growth with the chief and three
  subteams.
- `agentCard` for the Growth chief: description, model, reports-to, workers,
  memory folder (missing, as expected), source files.
- `agentOpen`: first call creates `agent:growth/chief` in the repo directory with
  that agent; second call reuses it (`created: false`).
- Unknown id: `not_found`. Agent OpenCode does not load: `agent_unavailable`.
- Plugin state: `server`, `rpc`, `gui` features, status `active`.

### Not verified

- The Desktop side panel, the settings page, and the commands. The GUI bundle
  is served to the app, but nobody has looked at it in Desktop yet.
- The session list in Desktop showing the session with the agent selected.

### Known gaps and follow-ups

- No way to open the chat from the roster; the user finds `agent:<id>` in the
  session list.
- zod is bundled into the GUI file (about 100 KB). Precompute the JSON Schemas
  at build time to drop it.
- `opencode plugin list` does not show local plugins, only `opencode api get /api/plugin`
  does.
- The global config holds a plaintext API key next to this plugin entry.
