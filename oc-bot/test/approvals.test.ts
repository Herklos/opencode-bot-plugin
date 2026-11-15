import { test } from "node:test"
import assert from "node:assert/strict"
import { listApprovals, replyApproval, SESSION_SCAN_CAP } from "../src/features/approvals/approvals.ts"
import { FeatureError } from "../src/features/errors.ts"
import type { FeatureDeps } from "../src/features/deps.ts"

interface FakeSession {
  id: string
  agent?: string
}

interface FakeRequest {
  id: string
  sessionID: string
  action: string
  resources: string[]
}

// In-memory fake of the session and permission ports. `requests` are the pending ones.
// `raceOnReply` removes the request during the reply call, as if answered elsewhere in between.
function fakes(
  opts: { sessions?: FakeSession[]; requests?: FakeRequest[]; agents?: string[]; raceOnReply?: string } = {},
) {
  const sessions = opts.sessions ?? []
  const requests = new Map<string, FakeRequest>()
  for (const r of opts.requests ?? []) requests.set(r.id, r)
  const replies: Array<{ sessionID: string; requestID: string; decision: string }> = []
  const notFound = (requestID: string) => ({ _tag: "PermissionNotFoundError", requestID, message: "gone" })

  const session = {
    async list({ limit, cursor }: { limit?: number; cursor?: string }) {
      const start = cursor ? Number(cursor) : 0
      const size = limit ?? 100
      const data = sessions.slice(start, start + size).map((s) => ({ id: s.id, agent: s.agent, title: null }))
      const next = start + size < sessions.length ? String(start + size) : null
      return { data, cursor: { next } }
    },
  }

  const permission = {
    async list({ sessionID }: { sessionID: string }) {
      return [...requests.values()]
        .filter((r) => r.sessionID === sessionID)
        .map((r) => ({ id: r.id, sessionID: r.sessionID, action: r.action, resources: r.resources }))
    },
    async get({ requestID }: { sessionID: string; requestID: string }) {
      const r = requests.get(requestID)
      if (!r) throw notFound(requestID)
      return { id: r.id, sessionID: r.sessionID, action: r.action, resources: r.resources }
    },
    async reply({ sessionID, requestID, decision }: { sessionID: string; requestID: string; decision: string }) {
      if (opts.raceOnReply === requestID) requests.delete(requestID)
      if (!requests.has(requestID)) throw notFound(requestID)
      replies.push({ sessionID, requestID, decision })
      requests.delete(requestID)
    },
  }

  const agents = new Set(opts.agents ?? ["growth/chief", "growth/specialist-b"])
  const deps = {
    repo: "/repo",
    org: async () => ({ agents }),
    ctx: { session, permission },
  } as unknown as FeatureDeps

  return { deps, requests, replies }
}

async function errorOf(p: Promise<unknown>): Promise<FeatureError> {
  try {
    await p
  } catch (err) {
    assert.ok(err instanceof FeatureError, `expected FeatureError, got ${String(err)}`)
    return err
  }
  assert.fail("expected the call to throw")
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test("empty list when no org session has a pending request", async () => {
  const f = fakes({ sessions: [{ id: "ses_1", agent: "growth/chief" }] })
  assert.deepEqual(await listApprovals(f.deps), { items: [] })
})

test("maps requests of org sessions and skips other agents' sessions", async () => {
  const f = fakes({
    sessions: [
      { id: "ses_1", agent: "growth/chief" },
      { id: "ses_2", agent: "not/in-org" },
      { id: "ses_3" },
    ],
    requests: [
      { id: "per_1", sessionID: "ses_1", action: "bash", resources: ["npm publish", "--tag latest"] },
      { id: "per_2", sessionID: "ses_2", action: "edit", resources: ["x.md"] },
      { id: "per_3", sessionID: "ses_3", action: "edit", resources: ["y.md"] },
    ],
  })
  const { items } = await listApprovals(f.deps)
  assert.equal(items.length, 1)
  const [item] = items
  assert.equal(item.id, "per_1")
  assert.equal(item.sessionID, "ses_1")
  assert.equal(item.agentID, "growth/chief")
  assert.equal(item.action, "bash")
  assert.equal(item.resource, "npm publish, --tag latest")
  assert.ok(!Number.isNaN(Date.parse(item.requestedAt)), "requestedAt is an ISO time")
})

test("sorts oldest first by the time the server first saw each request", async () => {
  const f = fakes({
    sessions: [{ id: "ses_1", agent: "growth/chief" }],
    requests: [{ id: "per_old", sessionID: "ses_1", action: "edit", resources: ["a"] }],
  })
  const first = await listApprovals(f.deps)
  assert.deepEqual(first.items.map((i) => i.id), ["per_old"])

  await wait(5)
  f.requests.set("per_new", { id: "per_new", sessionID: "ses_1", action: "edit", resources: ["b"] })
  const second = await listApprovals(f.deps)
  assert.deepEqual(second.items.map((i) => i.id), ["per_old", "per_new"])
  assert.equal(second.items[0].requestedAt, first.items[0].requestedAt)
})

test("scans at most SESSION_SCAN_CAP sessions", async () => {
  const sessions: FakeSession[] = []
  for (let i = 0; i < SESSION_SCAN_CAP + 50; i++) sessions.push({ id: `ses_${i}`, agent: "growth/chief" })
  // The request sits in a session past the cap, so it is not seen.
  const f = fakes({
    sessions,
    requests: [{ id: "per_far", sessionID: `ses_${SESSION_SCAN_CAP + 10}`, action: "edit", resources: ["z"] }],
  })
  assert.deepEqual(await listApprovals(f.deps), { items: [] })
})

test("reply once answers the request and removes it from the list", async () => {
  const f = fakes({
    sessions: [{ id: "ses_1", agent: "growth/chief" }],
    requests: [{ id: "per_1", sessionID: "ses_1", action: "edit", resources: ["a"] }],
  })
  const result = await replyApproval(f.deps, { sessionID: "ses_1", requestID: "per_1", decision: "once" })
  assert.deepEqual(result, { ok: true, decision: "once" })
  assert.deepEqual(f.replies, [{ sessionID: "ses_1", requestID: "per_1", decision: "once" }])
  assert.deepEqual(await listApprovals(f.deps), { items: [] })
})

test("deny is sent to the API as reject", async () => {
  const f = fakes({
    sessions: [{ id: "ses_1", agent: "growth/chief" }],
    requests: [{ id: "per_1", sessionID: "ses_1", action: "edit", resources: ["a"] }],
  })
  const result = await replyApproval(f.deps, { sessionID: "ses_1", requestID: "per_1", decision: "deny" })
  assert.deepEqual(result, { ok: true, decision: "deny" })
  assert.equal(f.replies[0].decision, "reject")
})

test("unknown request is not_found with the request id", async () => {
  const f = fakes({ sessions: [{ id: "ses_1", agent: "growth/chief" }] })
  const err = await errorOf(replyApproval(f.deps, { sessionID: "ses_1", requestID: "per_nope", decision: "once" }))
  assert.equal(err.type, "not_found")
  assert.deepEqual(err.data, { requestID: "per_nope" })
  assert.equal(f.replies.length, 0)
})

test("a second reply to the same request is already_answered", async () => {
  const f = fakes({
    sessions: [{ id: "ses_1", agent: "growth/chief" }],
    requests: [{ id: "per_1", sessionID: "ses_1", action: "edit", resources: ["a"] }],
  })
  await replyApproval(f.deps, { sessionID: "ses_1", requestID: "per_1", decision: "once" })
  const err = await errorOf(replyApproval(f.deps, { sessionID: "ses_1", requestID: "per_1", decision: "deny" }))
  assert.equal(err.type, "already_answered")
  assert.deepEqual(err.data, { requestID: "per_1" })
  assert.equal(f.replies.length, 1, "the second reply is not sent")
})

test("a request removed during the reply is already_answered", async () => {
  const f = fakes({
    sessions: [{ id: "ses_1", agent: "growth/chief" }],
    requests: [{ id: "per_1", sessionID: "ses_1", action: "edit", resources: ["a"] }],
    raceOnReply: "per_1",
  })
  const err = await errorOf(replyApproval(f.deps, { sessionID: "ses_1", requestID: "per_1", decision: "once" }))
  assert.equal(err.type, "already_answered")
  assert.deepEqual(err.data, { requestID: "per_1" })
})
