import { test } from "node:test"
import assert from "node:assert/strict"
import { chatInfo, parseChatTitle, type Live } from "../src/features/chats/chats.ts"
import type { OrgModel } from "../src/org/load.ts"
import type { FeatureDeps } from "../src/features/deps.ts"

const org: OrgModel = {
  repo: "/repo",
  repoExists: true,
  loadedAt: "2026-11-15T00:00:00.000Z",
  teams: [
    { id: "growth", path: "org/teams/growth.md", name: "Growth HQ", kind: "HQ", chief: "growth/chief", mission: "" },
  ],
  subteams: [],
  agents: new Map([
    ["growth/chief", { id: "growth/chief", org: { path: "org/agents/growth/chief.yaml", fields: { name: "Growth chief" } }, workers: [] }],
    ["growth/specialist-a", { id: "growth/specialist-a", org: { path: "x", fields: { name: "Specialist A" } }, workers: [] }],
  ]),
  errors: [],
}

const live: Live = (id) =>
  id === "growth/chief" ? { state: "working", workers: 2 } : { state: "idle", workers: 0 }

function deps(sessions: { id: string; title?: string; updated?: string | number }[], getThrows = false): FeatureDeps {
  return {
    repo: "/repo",
    org: async () => org,
    ctx: {
      session: {
        list: async () => ({
          data: sessions.map((s) => ({ id: s.id, title: s.title, time: { updated: s.updated } })),
          cursor: {},
        }),
        get: async ({ sessionID }: { sessionID: string }) => {
          if (getThrows) throw new Error("not found")
          const s = sessions.find((x) => x.id === sessionID)
          if (!s) throw new Error("not found")
          return { id: s.id, title: s.title }
        },
      },
    } as unknown as FeatureDeps["ctx"],
  } as FeatureDeps
}

test("parseChatTitle reads agent and room titles and rejects others", () => {
  assert.deepEqual(parseChatTitle("agent:growth/chief"), { kind: "agent", target: "growth/chief" })
  assert.deepEqual(parseChatTitle("room:growth"), { kind: "room", target: "growth" })
  assert.equal(parseChatTitle("Greeting"), null)
  assert.equal(parseChatTitle("agent:"), null)
  assert.equal(parseChatTitle("room:"), null)
  assert.equal(parseChatTitle(undefined), null)
})

test("chatInfo describes an agent chat with workers, and a room by its lead", async () => {
  const agent = await chatInfo(deps([{ id: "s2", title: "agent:growth/chief" }]), live, "s2")
  assert.deepEqual(agent, {
    sessionID: "s2",
    kind: "agent",
    target: "growth/chief",
    name: "Growth chief",
    state: "working",
    workers: 2,
  })
  const room = await chatInfo(deps([{ id: "s3", title: "room:growth" }]), live, "s3")
  assert.equal(room.kind, "room")
  assert.equal(room.name, "Growth HQ")
  assert.equal(room.state, "working")
})

test("chatInfo returns kind none for a plain or missing session", async () => {
  const plain = await chatInfo(deps([{ id: "s1", title: "Greeting" }]), live, "s1")
  assert.equal(plain.kind, "none")
  const missing = await chatInfo(deps([], true), live, "nope")
  assert.equal(missing.kind, "none")
  assert.equal(missing.sessionID, "nope")
})

test("a chat renamed by OpenCode still belongs to its agent, by the session's agent", async () => {
  const session = { id: "s9", title: "Greeting", agent: "growth/chief" }
  const d = deps([], false)
  d.ctx.session.get = async () => session as never
  const info = await chatInfo(d, live, "s9")
  assert.equal(info.kind, "agent")
  assert.equal(info.target, "growth/chief")
})
