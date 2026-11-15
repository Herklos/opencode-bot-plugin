import { test } from "node:test"
import assert from "node:assert/strict"
import { AgentUnavailable, openAgentSession, sessionTitle, storageKey, type SessionRow } from "../src/sessions.ts"

// In-memory fake of the three ports. `sessions` is the set of sessions that exist.
function fakes(initial: SessionRow[] = [], agents: string[] = ["growth/chief"]) {
  const sessions = new Map<string, SessionRow & { agent?: string; directory?: string }>()
  for (const s of initial) sessions.set(s.id, s)
  const store = new Map<string, unknown>()
  let counter = 0
  const calls = { create: 0, page: 0 }
  return {
    sessions,
    store,
    calls,
    deps: {
      session: {
        async get(id: string) {
          return sessions.get(id)
        },
        async page({ directory, search }: { directory: string; search: string }) {
          calls.page++
          const data = [...sessions.values()].filter((s) => s.directory === directory && s.title?.includes(search))
          return { data, next: undefined }
        },
        async create({ title, agent, directory }: { title: string; agent: string; directory: string }) {
          calls.create++
          const row = { id: `ses_${++counter}`, title, agent, directory }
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

test("first open creates a titled session with the agent selected", async () => {
  const f = fakes()
  const r = await openAgentSession(f.deps, { agentID: "growth/chief", directory: DIR })
  assert.equal(r.created, true)
  assert.equal(r.title, "agent:growth/chief")
  const row = f.sessions.get(r.sessionID)!
  assert.equal(row.agent, "growth/chief")
  assert.equal(row.directory, DIR)
  assert.equal(f.store.get(storageKey("growth/chief")), r.sessionID)
})

test("second open reuses the same session", async () => {
  const f = fakes()
  const first = await openAgentSession(f.deps, { agentID: "growth/chief", directory: DIR })
  const second = await openAgentSession(f.deps, { agentID: "growth/chief", directory: DIR })
  assert.equal(second.sessionID, first.sessionID)
  assert.equal(second.created, false)
  assert.equal(f.calls.create, 1)
})

test("a stored id that no longer exists is replaced by a search by title", async () => {
  const f = fakes([{ id: "ses_old", title: sessionTitle("growth/chief"), directory: DIR } as SessionRow])
  f.store.set(storageKey("growth/chief"), "ses_gone")
  const r = await openAgentSession(f.deps, { agentID: "growth/chief", directory: DIR })
  assert.equal(r.sessionID, "ses_old")
  assert.equal(r.created, false)
  assert.equal(f.calls.create, 0)
  assert.equal(f.store.get(storageKey("growth/chief")), "ses_old")
})

test("only sessions in the same directory are reused", async () => {
  const f = fakes([{ id: "ses_other", title: sessionTitle("growth/chief"), directory: "/elsewhere" } as SessionRow])
  const r = await openAgentSession(f.deps, { agentID: "growth/chief", directory: DIR })
  assert.notEqual(r.sessionID, "ses_other")
  assert.equal(r.created, true)
})

test("an agent OpenCode does not load is refused, and no session is created", async () => {
  const f = fakes([], [])
  await assert.rejects(
    openAgentSession(f.deps, { agentID: "growth/chief", directory: DIR }),
    (err: unknown) => err instanceof AgentUnavailable && err.agentID === "growth/chief",
  )
  assert.equal(f.calls.create, 0)
})
