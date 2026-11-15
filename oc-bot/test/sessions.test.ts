import { test } from "node:test"
import assert from "node:assert/strict"
import { AgentUnavailable, latestByAgent, openAgentSession, type SessionRow } from "../src/sessions.ts"

// Fake ports. `rows` is every session the server knows; `page` returns them for one
// directory, in pages of `pageSize`, the way the real list does.
function fakes(rows: SessionRow[] = [], agents: string[] = ["growth/chief"], pageSize = 100) {
  const sessions = new Map<string, SessionRow & { directory: string }>()
  for (const r of rows) sessions.set(r.id, { ...r, directory: (r as { directory?: string }).directory ?? "/repo" })
  const store = new Map<string, unknown>()
  let counter = 0
  const calls = { create: 0 }
  return {
    sessions,
    store,
    calls,
    deps: {
      session: {
        async get(id: string) {
          return sessions.get(id)
        },
        async page({ directory, cursor }: { directory: string; cursor?: unknown }) {
          const all = [...sessions.values()].filter((s) => s.directory === directory)
          const start = typeof cursor === "number" ? cursor : 0
          const data = all.slice(start, start + pageSize)
          const next = start + pageSize < all.length ? start + pageSize : undefined
          return { data, next }
        },
        async create({ title, agent, directory }: { title: string; agent: string; directory: string }) {
          calls.create++
          const row = { id: `ses_${++counter}`, title, agent, updated: 1_000_000 + counter, directory }
          sessions.set(row.id, row)
          return row
        },
      },
      storage: {
        async get(key: string) {
          return store.get(key)
        },
        async set(key: string, value: string) {
          store.set(key, value)
        },
      },
      agentExists: async (id: string) => agents.includes(id),
    },
  }
}

const DIR = "/repo"

test("first open creates a chat with the agent selected and remembers it", async () => {
  const f = fakes()
  const r = await openAgentSession(f.deps, { agentID: "growth/chief", directory: DIR })
  assert.equal(r.created, true)
  assert.equal(r.title, "agent:growth/chief")
  const row = f.sessions.get(r.sessionID)!
  assert.equal(row.agent, "growth/chief")
  assert.equal(row.directory, DIR)
  assert.equal(f.store.get("session:growth/chief"), r.sessionID)
})

test("second open reuses the latest chat instead of creating one", async () => {
  const f = fakes()
  const first = await openAgentSession(f.deps, { agentID: "growth/chief", directory: DIR })
  const second = await openAgentSession(f.deps, { agentID: "growth/chief", directory: DIR })
  assert.equal(second.sessionID, first.sessionID)
  assert.equal(second.created, false)
  assert.equal(f.calls.create, 1)
})

test("opens the most recently updated chat with the agent, not the first one", async () => {
  const f = fakes([
    { id: "old", title: "agent:growth/chief", agent: "growth/chief", updated: 100, directory: DIR } as SessionRow,
    { id: "new", title: "Some renamed thread", agent: "growth/chief", updated: 900, directory: DIR } as SessionRow,
    { id: "mid", title: "agent:growth/chief", agent: "growth/chief", updated: 500, directory: DIR } as SessionRow,
  ])
  const r = await openAgentSession(f.deps, { agentID: "growth/chief", directory: DIR })
  assert.equal(r.sessionID, "new")
  assert.equal(r.created, false)
  assert.equal(r.title, "Some renamed thread")
  assert.equal(f.calls.create, 0)
})

test("chats of other agents and other directories are ignored", async () => {
  const f = fakes([
    { id: "other-agent", title: "agent:growth/specialist-a", agent: "growth/specialist-a", updated: 999, directory: DIR } as SessionRow,
    { id: "other-dir", title: "agent:growth/chief", agent: "growth/chief", updated: 999, directory: "/elsewhere" } as SessionRow,
  ])
  const r = await openAgentSession(f.deps, { agentID: "growth/chief", directory: DIR })
  assert.equal(r.created, true)
  assert.notEqual(r.sessionID, "other-agent")
  assert.notEqual(r.sessionID, "other-dir")
})

test("latestByAgent follows the cursor across pages", async () => {
  const rows: SessionRow[] = []
  for (let i = 0; i < 7; i++) {
    rows.push({ id: `s${i}`, title: "x", agent: "growth/chief", updated: i, directory: DIR } as SessionRow)
  }
  const f = fakes(rows, ["growth/chief"], 3)
  const best = await latestByAgent(f.deps.session, DIR, "growth/chief")
  assert.equal(best?.id, "s6")
})

test("an agent OpenCode does not load is refused, and no chat is created", async () => {
  const f = fakes([], [])
  await assert.rejects(
    openAgentSession(f.deps, { agentID: "growth/chief", directory: DIR }),
    (err: unknown) => err instanceof AgentUnavailable && err.agentID === "growth/chief",
  )
  assert.equal(f.calls.create, 0)
})
