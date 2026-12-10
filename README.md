# opencode-bots


Replaced by https://github.com/Herklos/OpenBoard


OpenCode plugins for running a multi-agent organization: a read-only bot
roster and per-agent chat in OpenCode Desktop (`oc-bot`), with more plugins to
come.

## Status

- `docs/v0-plan.md`: the v0 plan for `oc-bot` (milestones, RPC contract,
  testing, open questions). Written against OpenCode 2.3.0.
- `oc-bot/`: not started. Milestone M0 (skeleton, builds, loads in Desktop) is
  next, after the open API questions in the plan are checked.

## Layout

```text
docs/        plans and design notes (anonymised)
oc-bot/       the plugin (server part, RPC contract, GUI part), once started
```

## Configuration

The plugin reads an agents repository, passed as the `orgRepo` option. It does
not hardcode any path. See `docs/v0-plan.md` §2 for the global config entry.

## Requirements

- OpenCode 2.3.0 (experimental plugin APIs, may change between releases).
- Node.js with the package manager of your choice; versions will be pinned
  when `oc-bot/` is created.
