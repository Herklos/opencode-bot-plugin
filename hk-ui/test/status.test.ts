import { test } from "node:test"
import assert from "node:assert/strict"
import { StatusService, type SessionRow, type StatusPorts } from "../src/features/status/status.ts"
import type { FeatureDeps } from "../src/features/deps.ts"
import type { AgentState } from "../src/model.ts"

const ORG = ["p", "growth/chief", "growth/specialist-a", "growth/specialist-b"]

// A pushable event stream. `push` queues an event for the service; `closeStream` ends it.
function fakeEvents() {
  const queue: unknown[] = []
  let wake: (() => void) | undefined
  return {
    push(event: { type: string; data: Record<string, unknown> }) {
      queue.push(event)
      wake?.()
    },
    subscribe(signal: AbortSignal): AsyncIterable<unknown> {
      return (async function* () {
        while (!signal.aborted) {
          if (queue.length > 0) {
            yield queue.shift()
            continue
          }
          await new Promise<void>((resolve) => {
            wake = resolve
            signal.addEventListener("abort", () => resolve(), { once: true })
          })
          wake = undefined
        }
      })()
    },
  }
}

// Fake ports. `rows` is what a fresh read sees; `pending` maps a session id to its open requests.
function fakes(rows: SessionRow[] = [], pending: Record<string, string[]> = {}) {
  const events = fakeEvents()
  const sessions = new Map<string, SessionRow>(rows.map((r) => [r.id, r]))
  const calls = { list: 0, getSession: 0 }
  const ports: StatusPorts = {
    subscribe: (signal) => events.subscribe(signal),
    async listSessions() {
      calls.list++
      return { data: [...sessions.values()] }
    },
    async getSession(id) {
      calls.getSession++
      return sessions.get(id)
    },
    async listPermissions(id) {
      return pending[id] ?? []
    },
  }
  const deps = {
    repo: "/repo",
    org: async () => ({ agents: new Map(ORG.map((id) => [id, {}])) }),
    ctx: {} as never,
  } as unknown as FeatureDeps
  return { events, sessions, calls, ports, deps }
}

// Lets the queued events reach the service.
const flush = () => new Promise((resolve) => setTimeout(resolve, 10))

function session(id: string, agent: string | undefined, parentID?: string): SessionRow {
  return { id, agent, parentID, busySince: undefined, failed: false }
}

// Starts a service with the fakes and returns it with a stop function.
async function started(f: ReturnType<typeof fakes>) {
  const service = new StatusService(f.deps, f.ports)
  const stop = service.start()
  await service.snapshot()
  return { service, stop }
}

test("every org agent is idle by default, with no workers and no session", async () => {
  const f = fakes()
  const { service, stop } = await started(f)
  try {
    const snap = await service.snapshot()
    assert.deepEqual(Object.keys(snap.agents).sort(), [...ORG].sort())
    for (const id of ORG) {
      assert.deepEqual(snap.agents[id], { state: "idle", workers: 0, since: null, sessionID: null })
    }
    assert.deepEqual(snap.live, { working: 0, waiting: 0, idle: ORG.length, failed: 0 })
  } finally {
    stop()
  }
})

test("a busy event makes the agent working, and idle returns it to idle", async () => {
  const f = fakes()
  const { service, stop } = await started(f)
  try {
    f.events.push({ type: "session.created", data: { sessionID: "s1", agent: "growth/chief" } })
    f.events.push({ type: "session.status", data: { sessionID: "s1", status: { type: "busy" } } })
    await flush()
    let snap = await service.snapshot()
    assert.equal(snap.agents["growth/chief"].state, "working")
    assert.equal(snap.agents["growth/chief"].sessionID, "s1")
    assert.notEqual(snap.agents["growth/chief"].since, null)

    f.events.push({ type: "session.status", data: { sessionID: "s1", status: { type: "idle" } } })
    await flush()
    snap = await service.snapshot()
    assert.equal(snap.agents["growth/chief"].state, "idle")
    assert.equal(snap.agents["growth/chief"].since, null)
  } finally {
    stop()
  }
})

test("worker sessions count toward the parent agent, even when the parent is not busy", async () => {
  const f = fakes()
  const { service, stop } = await started(f)
  try {
    f.events.push({ type: "session.created", data: { sessionID: "s1", agent: "growth/chief" } })
    f.events.push({ type: "session.created", data: { sessionID: "w1", parentID: "s1", agent: "growth/chief--deep" } })
    f.events.push({ type: "session.status", data: { sessionID: "w1", status: { type: "busy" } } })
    await flush()
    let snap = await service.snapshot()
    assert.equal(snap.agents["growth/chief"].workers, 1)
    assert.equal(snap.agents["growth/chief"].state, "working")
    assert.equal(snap.agents["growth/specialist-a"].workers, 0)

    f.events.push({ type: "session.status", data: { sessionID: "w1", status: { type: "idle" } } })
    await flush()
    snap = await service.snapshot()
    assert.equal(snap.agents["growth/chief"].workers, 0)
    assert.equal(snap.agents["growth/chief"].state, "idle")
  } finally {
    stop()
  }
})

test("an unknown parent is looked up, so its worker still counts", async () => {
  const f = fakes([session("s1", "growth/specialist-a")])
  const { service, stop } = await started(f)
  try {
    f.events.push({ type: "session.created", data: { sessionID: "w9", parentID: "s1", agent: "x" } })
    f.events.push({ type: "session.status", data: { sessionID: "w9", status: { type: "busy" } } })
    await flush()
    const snap = await service.snapshot()
    assert.equal(snap.agents["growth/specialist-a"].workers, 1)
    assert.equal(snap.agents["growth/specialist-a"].state, "working")
  } finally {
    stop()
  }
})

test("a pending permission request makes the agent waiting until it is replied to", async () => {
  const f = fakes()
  const { service, stop } = await started(f)
  try {
    f.events.push({ type: "session.created", data: { sessionID: "s1", agent: "growth/specialist-b" } })
    f.events.push({ type: "session.status", data: { sessionID: "s1", status: { type: "busy" } } })
    f.events.push({ type: "permission.asked", data: { sessionID: "s1", id: "per_1", action: "bash", resources: [] } })
    await flush()
    let snap = await service.snapshot()
    assert.equal(snap.agents["growth/specialist-b"].state, "waiting")

    f.events.push({ type: "permission.replied", data: { sessionID: "s1", requestID: "per_1", reply: "once" } })
    await flush()
    snap = await service.snapshot()
    assert.equal(snap.agents["growth/specialist-b"].state, "working")
  } finally {
    stop()
  }
})

test("a failed run shows failed, and the next successful run clears it", async () => {
  const f = fakes()
  const { service, stop } = await started(f)
  try {
    f.events.push({ type: "session.created", data: { sessionID: "s1", agent: "growth/specialist-a" } })
    f.events.push({ type: "session.execution.started", data: { sessionID: "s1" } })
    f.events.push({ type: "session.execution.failed", data: { sessionID: "s1", error: {} } })
    await flush()
    let snap = await service.snapshot()
    assert.equal(snap.agents["growth/specialist-a"].state, "failed")
    assert.equal(snap.live.failed, 1)

    f.events.push({ type: "session.execution.started", data: { sessionID: "s1" } })
    await flush()
    snap = await service.snapshot()
    assert.equal(snap.agents["growth/specialist-a"].state, "working")

    f.events.push({ type: "session.execution.succeeded", data: { sessionID: "s1" } })
    await flush()
    snap = await service.snapshot()
    assert.equal(snap.agents["growth/specialist-a"].state, "idle")
    assert.equal(snap.live.failed, 0)
  } finally {
    stop()
  }
})

test("a fresh read at start shows the running state, with no events needed", async () => {
  const busySince = Date.now() - 60_000
  const f = fakes(
    [
      { id: "s1", agent: "growth/chief", parentID: undefined, busySince, failed: false },
      { id: "s2", agent: "p", parentID: undefined, busySince: undefined, failed: true },
    ],
    { s1: ["per_9"] },
  )
  const { service, stop } = await started(f)
  try {
    const snap = await service.snapshot()
    assert.equal(snap.agents["growth/chief"].state, "waiting")
    assert.equal(snap.agents["growth/chief"].since, new Date(busySince).toISOString())
    assert.equal(snap.agents.p.state, "failed")
    assert.equal(snap.agents["growth/specialist-a"].state, "idle")
  } finally {
    stop()
  }
})

test("snapshot counts equal the agents in each state", async () => {
  const f = fakes([session("s1", "growth/chief"), session("s2", "p")])
  const { service, stop } = await started(f)
  try {
    f.events.push({ type: "session.status", data: { sessionID: "s1", status: { type: "busy" } } })
    f.events.push({ type: "permission.asked", data: { sessionID: "s2", id: "per_2" } })
    await flush()
    const snap = await service.snapshot()
    const counted: Record<AgentState, number> = { idle: 0, working: 0, waiting: 0, failed: 0 }
    for (const a of Object.values(snap.agents)) counted[a.state]++
    assert.deepEqual(snap.live, counted)
    assert.equal(Object.values(snap.live).reduce((n, v) => n + v, 0), ORG.length)
    assert.equal(snap.live.working, 1)
    assert.equal(snap.live.waiting, 1)
  } finally {
    stop()
  }
})

test("stop ends the event stream, and later events are not applied", async () => {
  const f = fakes()
  const { service, stop } = await started(f)
  stop()
  f.events.push({ type: "session.created", data: { sessionID: "late", agent: "p" } })
  f.events.push({ type: "session.status", data: { sessionID: "late", status: { type: "busy" } } })
  await flush()
  const snap = await service.snapshot()
  assert.equal(snap.agents.p.state, "idle")
})
