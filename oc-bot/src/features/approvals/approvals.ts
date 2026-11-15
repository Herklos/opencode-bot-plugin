// Pending permission requests of the org's agents, and answers to them.
//
// The plugin's permission API is per session: `list` takes a session id. The location-wide
// request list exists in the client but is not part of the plugin's PermissionDomain, so
// this module scans sessions instead. It reads at most SESSION_SCAN_CAP sessions of the repo,
// in the order the API returns them, and keeps the sessions whose agent is an org agent.
//
// A permission request carries no time, so requestedAt is the first time this server saw the
// request. It resets when the server restarts.
import type { Approval, ApprovalList, ApprovalReply } from "../../model.ts"
import { FeatureError } from "../errors.ts"
import type { FeatureDeps } from "../deps.ts"

export const SESSION_SCAN_CAP = 200
const PAGE_SIZE = 100

type Ctx = FeatureDeps["ctx"]
type Decision = ApprovalReply["decision"]

// The plugin names the decision "reject"; the window and RPC contract say "deny".
const DECISION_TO_API: Record<Decision, "once" | "always" | "reject"> = {
  once: "once",
  always: "always",
  deny: "reject",
}

interface Memory {
  firstSeen: Map<string, string>
  answered: Set<string>
}

// Keyed by the deps object, which index.ts creates once per plugin instance.
const memories = new WeakMap<FeatureDeps, Memory>()

function memoryOf(deps: FeatureDeps): Memory {
  let m = memories.get(deps)
  if (!m) {
    m = { firstSeen: new Map(), answered: new Set() }
    memories.set(deps, m)
  }
  return m
}

// Sessions of the org's agents, as sessionID -> agentID. Stops after SESSION_SCAN_CAP sessions.
async function orgSessions(deps: FeatureDeps): Promise<Map<string, string>> {
  const org = await deps.org()
  const found = new Map<string, string>()
  let cursor: string | undefined
  let scanned = 0
  while (scanned < SESSION_SCAN_CAP) {
    const page = await deps.ctx.session.list({
      directory: deps.repo as never,
      limit: Math.min(PAGE_SIZE, SESSION_SCAN_CAP - scanned),
      cursor: cursor as never,
    })
    for (const s of page.data) {
      scanned++
      const agentID = s.agent ? String(s.agent) : undefined
      if (agentID && org.agents.has(agentID)) found.set(String(s.id), agentID)
    }
    cursor = page.cursor.next ?? undefined
    if (!cursor || page.data.length === 0) break
  }
  return found
}

export async function listApprovals(deps: FeatureDeps): Promise<ApprovalList> {
  const memory = memoryOf(deps)
  const sessions = await orgSessions(deps)

  // A session that fails (for example, deleted while scanning) is skipped, not fatal.
  const results = await Promise.allSettled(
    [...sessions].map(async ([sessionID, agentID]) => {
      const requests = await deps.ctx.permission.list({ sessionID: sessionID as never })
      return requests.map((request) => ({ request, sessionID, agentID }))
    }),
  )

  const now = new Date().toISOString()
  const live = new Set<string>()
  const items: Approval[] = []
  let anyFailed = false

  for (const result of results) {
    if (result.status === "rejected") {
      anyFailed = true
      continue
    }
    for (const { request, sessionID, agentID } of result.value) {
      const id = String(request.id)
      live.add(id)
      if (!memory.firstSeen.has(id)) memory.firstSeen.set(id, now)
      items.push({
        id,
        sessionID,
        agentID,
        action: request.action,
        resource: request.resources.join(", "),
        requestedAt: memory.firstSeen.get(id)!,
      })
    }
  }

  // Forget requests that are gone. Skip this when a session failed, because its requests
  // were not seen and would lose their first-seen time.
  if (!anyFailed) {
    for (const id of [...memory.firstSeen.keys()]) if (!live.has(id)) memory.firstSeen.delete(id)
  }

  items.sort((a, b) => (a.requestedAt === b.requestedAt ? a.id.localeCompare(b.id) : a.requestedAt < b.requestedAt ? -1 : 1))
  return { items }
}

function isTagged(err: unknown, tag: string): boolean {
  return typeof err === "object" && err !== null && (err as { _tag?: unknown })._tag === tag
}

export async function replyApproval(
  deps: FeatureDeps,
  input: { sessionID: string; requestID: string; decision: Decision },
): Promise<ApprovalReply> {
  const { sessionID, requestID, decision } = input
  const memory = memoryOf(deps)

  // A request this server already answered is gone from the API; say so rather than "not found".
  const missing = (): FeatureError =>
    memory.answered.has(requestID)
      ? new FeatureError("already_answered", `Request "${requestID}" was already answered`, { requestID })
      : new FeatureError("not_found", `No pending request "${requestID}" in session "${sessionID}"`, { requestID })

  try {
    await deps.ctx.permission.get({ sessionID: sessionID as never, requestID: requestID as never })
  } catch (err) {
    if (isTagged(err, "PermissionNotFoundError")) throw missing()
    throw err
  }

  try {
    await deps.ctx.permission.reply({
      sessionID: sessionID as never,
      requestID: requestID as never,
      decision: DECISION_TO_API[decision],
    })
  } catch (err) {
    // Removed between the get and the reply: answered from the session or another client.
    if (isTagged(err, "PermissionNotFoundError")) {
      throw new FeatureError("already_answered", `Request "${requestID}" was already answered`, { requestID })
    }
    throw err
  }

  memory.answered.add(requestID)
  memory.firstSeen.delete(requestID)
  return { ok: true, decision }
}
