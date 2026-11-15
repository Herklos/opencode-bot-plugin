import { test } from "node:test"
import assert from "node:assert/strict"
import type { OrgModel } from "../src/org/load.ts"
import type { FeatureDeps, PluginSetupCtx } from "../src/features/deps.ts"
import { FeatureError } from "../src/features/errors.ts"
import { openRoom, registerRoomHooks, MENTION_ENTRY_KEY, handleRoomPrompt, type RoomInstructionPort } from "../src/features/rooms/rooms.ts"
import { matchMembers, mentionInstruction, mentionTokens } from "../src/features/rooms/mentions.ts"
import { roomStorageKey, roomTitle } from "../src/features/rooms/room-session.ts"

const REPO = "/repo"
const AGENTS = ["growth/chief", "growth/specialist-b", "growth/specialist-c", "growth/specialist-a"]

// A small org: Growth HQ with a chief, two direct members and one subteam member.
function model(overrides: Partial<OrgModel["teams"][number]> = {}): OrgModel {
  const agent = (id: string, fields: Record<string, unknown>) => ({
    id,
    org: { path: `org/agents/${id}.yaml`, fields },
    file: { path: `.opencode/agents/${id}.md`, description: "", mode: "primary", model: null, hidden: false },
    workers: [],
  })
  return {
    repo: REPO,
    repoExists: true,
    loadedAt: "2026-11-15T00:00:00Z",
    teams: [
      {
        id: "growth",
        path: "org/teams/growth.md",
        name: "Growth HQ",
        kind: "HQ",
        chief: "growth/chief",
        mission: "Marketing",
        ...overrides,
      },
      { id: "board", path: "org/teams/board.md", name: "Board", kind: "HQ", chief: null, mission: "Board" },
    ],
    subteams: [
      { id: "marketing-hq", path: "org/subteams/growth/marketing-hq.md", name: "Marketing", parentTeamPath: "org/teams/growth.md" },
    ],
    agents: new Map([
      ["growth/chief", agent("growth/chief", { name: "Chief", role: "Chief", team: "Growth HQ" })],
      ["growth/specialist-b", agent("growth/specialist-b", { name: "Specialist-b", role: "Content", team: "Growth HQ", subteam: "Marketing" })],
      ["growth/specialist-c", agent("growth/specialist-c", { name: "Specialist-c", role: "Sales", team: "Growth HQ" })],
      ["growth/specialist-a", agent("growth/specialist-a", { name: "Specialist-a", role: "Social", team: "Growth HQ", subteam: "Marketing" })],
    ]),
    errors: [],
  }
}

// In-memory fake of the parts of the plugin context that rooms use.
function fakeCtx(opts: { agents?: string[]; sessions?: Array<{ id: string; title: string; directory: string }> } = {}) {
  const agents = opts.agents ?? AGENTS
  const sessions = new Map<string, { id: string; title: string; agent?: string; directory: string }>()
  for (const s of opts.sessions ?? []) sessions.set(s.id, s)
  const storage = new Map<string, unknown>()
  const instructions = new Map<string, Map<string, string>>()
  const calls = {
    create: 0,
    put: [] as Array<{ sessionID: string; key: string; value: string }>,
    remove: [] as Array<{ sessionID: string; key: string }>,
    hook: 0,
    disposed: 0,
  }
  let counter = 0
  let prompt: ((event: unknown) => Promise<void> | void) | undefined

  const ctx = {
    agent: {
      async list() {
        return { data: agents.map((id) => ({ id })) }
      },
    },
    session: {
      async get({ sessionID }: { sessionID: string }) {
        const s = sessions.get(sessionID)
        if (!s) throw new Error("not found")
        return s
      },
      async list({ directory, search }: { directory: string; search: string }) {
        const data = [...sessions.values()].filter((s) => s.directory === directory && s.title.includes(search))
        return { data, cursor: { next: undefined } }
      },
      async create({ title, agent, location }: { title: string; agent: string; location: { directory: string } }) {
        calls.create++
        const row = { id: `ses_${++counter}`, title, agent, directory: location.directory }
        sessions.set(row.id, row)
        return row
      },
      async hook(name: string, cb: (event: unknown) => Promise<void> | void) {
        assert.equal(name, "prompt")
        calls.hook++
        prompt = cb
        return {
          async dispose() {
            calls.disposed++
          },
        }
      },
      instructions: {
        entry: {
          async put({ sessionID, key, value }: { sessionID: string; key: string; value: string }) {
            calls.put.push({ sessionID, key, value })
            const m = instructions.get(sessionID) ?? new Map<string, string>()
            m.set(key, value)
            instructions.set(sessionID, m)
          },
          async list({ sessionID }: { sessionID: string }) {
            return [...(instructions.get(sessionID)?.entries() ?? [])].map(([key, value]) => ({ key, value }))
          },
          async remove({ sessionID, key }: { sessionID: string; key: string }) {
            calls.remove.push({ sessionID, key })
            instructions.get(sessionID)?.delete(key)
          },
        },
      },
    },
    storage: {
      async get(key: string) {
        return storage.get(key)
      },
      async set(key: string, value: unknown) {
        storage.set(key, value)
      },
      async scan({ prefix }: { prefix: string }) {
        const entries = [...storage].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value }))
        return { entries, next: undefined }
      },
    },
  }

  return {
    ctx: ctx as unknown as PluginSetupCtx,
    sessions,
    storage,
    instructions,
    calls,
    fire: (sessionID: string, text: string) => Promise.resolve(prompt?.({ sessionID, prompt: { text } })),
  }
}

function deps(f: ReturnType<typeof fakeCtx>, org: OrgModel = model()): FeatureDeps {
  return { repo: REPO, org: async () => org, ctx: f.ctx }
}

async function captureError(p: Promise<unknown>): Promise<FeatureError> {
  try {
    await p
  } catch (err) {
    assert.ok(err instanceof FeatureError, `expected FeatureError, got ${String(err)}`)
    return err
  }
  assert.fail("expected a FeatureError")
}

// ---- openRoom ----

test("openRoom: unknown team is not_found", async () => {
  const f = fakeCtx()
  const err = await captureError(openRoom(deps(f), "nope"))
  assert.equal(err.type, "not_found")
  assert.deepEqual(err.data, { team: "nope" })
})

test("openRoom: a team without a chief is agent_unavailable", async () => {
  const f = fakeCtx()
  const err = await captureError(openRoom(deps(f), "board"))
  assert.equal(err.type, "agent_unavailable")
  assert.deepEqual(err.data, { id: "board", reason: "the team has no chief" })
  assert.equal(f.calls.create, 0)
})

test("openRoom: a chief OpenCode does not load is agent_unavailable", async () => {
  const f = fakeCtx({ agents: ["growth/specialist-b"] })
  const err = await captureError(openRoom(deps(f), "growth"))
  assert.equal(err.type, "agent_unavailable")
  assert.equal(err.data.id, "growth/chief")
  assert.equal(f.calls.create, 0)
})

test("openRoom: creates the room with the chief selected, then reuses it", async () => {
  const f = fakeCtx()
  const first = await openRoom(deps(f), "growth")
  assert.deepEqual(first, { sessionID: "ses_1", created: true, title: "room:growth", team: "growth", lead: "growth/chief" })
  assert.deepEqual(f.sessions.get("ses_1"), { id: "ses_1", title: "room:growth", agent: "growth/chief", directory: REPO })
  assert.equal(f.storage.get("room:growth"), "ses_1")

  const second = await openRoom(deps(f), "growth")
  assert.equal(second.sessionID, "ses_1")
  assert.equal(second.created, false)
  assert.equal(f.calls.create, 1)
})

test("openRoom: finds the room by title when storage is empty", async () => {
  const f = fakeCtx({ sessions: [{ id: "ses_old", title: "room:growth", directory: REPO }] })
  const r = await openRoom(deps(f), "growth")
  assert.equal(r.sessionID, "ses_old")
  assert.equal(r.created, false)
  assert.equal(f.calls.create, 0)
  assert.equal(f.storage.get("room:growth"), "ses_old")
})

test("openRoom: a title match in another directory is not reused", async () => {
  const f = fakeCtx({ sessions: [{ id: "ses_other", title: "room:growth", directory: "/elsewhere" }] })
  const r = await openRoom(deps(f), "growth")
  assert.equal(r.created, true)
  assert.notEqual(r.sessionID, "ses_other")
})

test("openRoom: a stored id whose session was deleted creates a new room", async () => {
  const f = fakeCtx()
  f.storage.set("room:growth", "ses_gone")
  const r = await openRoom(deps(f), "growth")
  assert.equal(r.created, true)
  assert.equal(f.storage.get("room:growth"), r.sessionID)
})

test("room keys", () => {
  assert.equal(roomTitle("growth"), "room:growth")
  assert.equal(roomStorageKey("growth"), "room:growth")
})

// ---- mention matching ----

test("matchMembers: slug, full id, and case-insensitive", () => {
  assert.deepEqual(matchMembers("@specialist-b draft a post", AGENTS), ["growth/specialist-b"])
  assert.deepEqual(matchMembers("@growth/specialist-c please check", AGENTS), ["growth/specialist-c"])
  assert.deepEqual(matchMembers("@SPECIALIST-B and @Specialist-c", AGENTS), ["growth/specialist-b", "growth/specialist-c"])
})

test("matchMembers: unknown mentions are ignored, duplicates collapse, order follows the text", () => {
  assert.deepEqual(matchMembers("@nobody @specialist-b @specialist-b @specialist-c", AGENTS), ["growth/specialist-b", "growth/specialist-c"])
  assert.deepEqual(matchMembers("@specialist-c then @specialist-b", AGENTS), ["growth/specialist-c", "growth/specialist-b"])
  assert.deepEqual(matchMembers("no mention here", AGENTS), [])
  // "a@specialist-b.example" is one token ("specialist-b.example"), not a mention of specialist-b.
  assert.deepEqual(matchMembers("email me at a@specialist-b.example", AGENTS), [])
})

test("matchMembers: trailing punctuation does not stop a match", () => {
  assert.deepEqual(matchMembers("Thanks @specialist-b.", AGENTS), ["growth/specialist-b"])
  assert.deepEqual(matchMembers("(@specialist-c, @specialist-a!)", AGENTS), ["growth/specialist-c", "growth/specialist-a"])
})

test("mentionTokens: lowercases and strips the leading @ and trailing dots", () => {
  assert.deepEqual(mentionTokens("@Specialist-b... @growth/Chief"), ["specialist-b", "growth/chief"])
})

test("mentionInstruction names the members", () => {
  assert.match(mentionInstruction(["growth/specialist-b"]), /growth\/specialist-b.*subagent tool/)
  assert.match(mentionInstruction(["growth/specialist-b", "growth/specialist-c"]), /those members/)
})

// ---- prompt hook ----

test("handleRoomPrompt: a mention puts the instruction; no mention removes it; the text is not touched", async () => {
  const puts: Array<{ sessionID: string; key: string; value: string }> = []
  const removes: Array<{ sessionID: string; key: string }> = []
  let present = false
  const port: RoomInstructionPort = {
    async put(input) {
      puts.push(input)
      present = true
    },
    async list() {
      return present ? [{ key: MENTION_ENTRY_KEY }] : []
    },
    async remove(input) {
      removes.push(input)
      present = false
    },
  }
  const input = {
    port,
    teamOf: (id: string) => (id === "ses_room" ? "growth" : undefined),
    members: async () => AGENTS,
  }
  const text = "@specialist-b write the post"
  await handleRoomPrompt(input, "ses_room", text)
  assert.equal(puts.length, 1)
  assert.equal(puts[0].key, MENTION_ENTRY_KEY)
  assert.equal(puts[0].sessionID, "ses_room")
  assert.match(puts[0].value, /growth\/specialist-b/)
  assert.equal(text, "@specialist-b write the post")

  await handleRoomPrompt(input, "ses_room", "status please")
  assert.deepEqual(removes, [{ sessionID: "ses_room", key: MENTION_ENTRY_KEY }])

  // Nothing to remove now: no call.
  await handleRoomPrompt(input, "ses_room", "still nothing")
  assert.equal(removes.length, 1)
})

test("handleRoomPrompt: a session that is not a room is left alone", async () => {
  let touched = false
  const port: RoomInstructionPort = {
    async put() {
      touched = true
    },
    async list() {
      touched = true
      return []
    },
    async remove() {
      touched = true
    },
  }
  await handleRoomPrompt({ port, teamOf: () => undefined, members: async () => AGENTS }, "ses_chat", "@specialist-b hi")
  assert.equal(touched, false)
})

test("registerRoomHooks: a mention in a room sets the instruction entry on the fake session port", async () => {
  const f = fakeCtx()
  const r = await openRoom(deps(f), "growth")
  await registerRoomHooks(deps(f))

  await f.fire(r.sessionID, "@specialist-b and @specialist-a, draft two posts")
  assert.equal(f.calls.put.length, 1)
  assert.equal(f.calls.put[0].sessionID, r.sessionID)
  assert.equal(f.calls.put[0].key, "room-mentions")
  assert.match(f.calls.put[0].value, /growth\/specialist-b, growth\/specialist-a/)
  assert.equal(f.instructions.get(r.sessionID)?.has("room-mentions"), true)
})

test("registerRoomHooks: unknown mentions set nothing and remove nothing", async () => {
  const f = fakeCtx()
  const r = await openRoom(deps(f), "growth")
  await registerRoomHooks(deps(f))

  await f.fire(r.sessionID, "@nobody please help")
  assert.equal(f.calls.put.length, 0)
  assert.equal(f.calls.remove.length, 0)
})

test("registerRoomHooks: a mention that is later dropped removes the entry", async () => {
  const f = fakeCtx()
  const r = await openRoom(deps(f), "growth")
  await registerRoomHooks(deps(f))

  await f.fire(r.sessionID, "@specialist-c check the pipeline")
  assert.equal(f.instructions.get(r.sessionID)?.has("room-mentions"), true)

  await f.fire(r.sessionID, "any update?")
  assert.deepEqual(f.calls.remove, [{ sessionID: r.sessionID, key: "room-mentions" }])
  assert.equal(f.instructions.get(r.sessionID)?.has("room-mentions"), false)
})

test("registerRoomHooks: prompts in ordinary sessions are ignored", async () => {
  const f = fakeCtx({ sessions: [{ id: "ses_chat", title: "agent:growth/specialist-b", directory: REPO }] })
  await registerRoomHooks(deps(f))
  await f.fire("ses_chat", "@specialist-c hello")
  assert.equal(f.calls.put.length, 0)
})

test("registerRoomHooks: rooms in storage are known after a restart", async () => {
  const f = fakeCtx()
  f.storage.set("room:growth", "ses_saved")
  await registerRoomHooks(deps(f))
  await f.fire("ses_saved", "@specialist-b hi")
  assert.equal(f.calls.put.length, 1)
})

test("registerRoomHooks: idempotent, and cleanup disposes the hook once", async () => {
  const f = fakeCtx()
  const d = deps(f)
  const [a, b] = await Promise.all([registerRoomHooks(d), registerRoomHooks(d)])
  assert.equal(f.calls.hook, 1)
  assert.equal(a, b)

  a()
  a()
  assert.equal(f.calls.disposed, 1)
})
