// Live agent status (feature: status). Derives one state per org agent from session and
// permission events. At start it reads the current sessions fresh, so a restarted server
// shows the real state at once, not an empty map.
//
// Ownership: a chat session belongs to the agent it was created for (session.agent). A
// worker session (one with parentID) counts toward the agent of its root session.
//
// States, highest first: waiting (a pending permission request), working (a busy session
// of the agent or one of its workers), failed (the last run of the chat session failed and
// no later run succeeded), idle.
import type { AgentState, AgentStatus, StatusSnapshot } from "../../model.ts"
import type { FeatureDeps, PluginSetupCtx } from "../deps.ts"

// Re-read the sessions this often, so a dropped event stream cannot leave a stale state.
export const RECONCILE_MS = 30_000
// Wait this long before resubscribing after the event stream fails or ends.
export const RETRY_MS = 5_000
const READY_WAIT_MS = 3_000
const PAGE_LIMIT = 100
const MAX_PAGES = 5
const MAX_PARENT_DEPTH = 16

export const EVENT_TYPES = [
  "session.created",
  "session.deleted",
  "session.agent.selected",
  "session.status",
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "permission.asked",
  "permission.replied",
] as const

// One session as the service needs it. The real adapter fills it from Session.Info.
export interface SessionRow {
  id: string
  agent: string | undefined
  parentID: string | undefined
  // Epoch ms when the current run started, set while the session is running.
  busySince: number | undefined
  // The last run ended in failure (Session.Info.outcome === "failed").
  failed: boolean
}

// The ports the service needs. The plugin context fills them (portsFrom); tests pass fakes.
export interface StatusPorts {
  subscribe(signal: AbortSignal): AsyncIterable<unknown>
  listSessions(directory: string, cursor: unknown): Promise<{ data: SessionRow[]; next?: unknown }>
  getSession(sessionID: string): Promise<SessionRow | undefined>
  listPermissions(sessionID: string): Promise<string[]>
}

interface Rec {
  id: string
  agent: string | undefined
  parentID: string | undefined
  busy: boolean
  busySince: number | undefined
  failed: boolean
  failedAt: number | undefined
  pending: Set<string>
}

interface Agg {
  working: number
  workers: number
  waiting: boolean
  failed: boolean
  failedAt: number | undefined
  since: number | undefined
  chat: string | undefined
  chatBusy: boolean
}

export class StatusService {
  private readonly sessions = new Map<string, Rec>()
  // Sessions changed by an event since the current read began. A read does not overwrite them.
  private readonly touched = new Set<string>()
  // Session ids already looked up, so each unknown session is fetched once.
  private readonly lookups = new Set<string>()
  private readonly deps: FeatureDeps
  private readonly ports: StatusPorts
  private ready: Promise<void> = Promise.resolve()
  private timer: ReturnType<typeof setInterval> | undefined
  private stopper: (() => void) | undefined

  constructor(deps: FeatureDeps, ports?: StatusPorts) {
    this.deps = deps
    this.ports = ports ?? portsFrom(deps.ctx)
  }

  // Starts the event stream, the first fresh read, and the periodic re-read. Returns stop().
  start(): () => void {
    this.stop()
    const controller = new AbortController()
    this.ready = this.read().catch(() => undefined)
    void this.follow(controller.signal)
    this.timer = setInterval(() => void this.read().catch(() => undefined), RECONCILE_MS)
    this.timer.unref?.()
    this.stopper = () => {
      controller.abort()
      if (this.timer) clearInterval(this.timer)
      this.timer = undefined
    }
    return () => this.stop()
  }

  private stop(): void {
    this.stopper?.()
    this.stopper = undefined
  }

  // One state per org agent. Waits for the first fresh read, so the first snapshot is never empty.
  async snapshot(): Promise<StatusSnapshot> {
    // A slow first read must not hang the roster: after READY_WAIT_MS, answer with what is known.
    await Promise.race([this.ready, sleep(READY_WAIT_MS)])
    const org = await this.deps.org()
    const aggs = this.aggregate()
    const agents: Record<string, AgentStatus> = {}
    const live = { working: 0, waiting: 0, idle: 0, failed: 0 }
    for (const id of org.agents.keys()) {
      const a = aggs.get(id)
      const state = stateOf(a)
      // The start of the current condition: the oldest running session, else the failure.
      const since = a?.since ?? (state === "failed" ? a?.failedAt : undefined)
      agents[id] = {
        state,
        workers: a?.workers ?? 0,
        since: since !== undefined ? new Date(since).toISOString() : null,
        sessionID: a?.chat ?? null,
      }
      live[state]++
    }
    return { agents, live, updatedAt: new Date().toISOString() }
  }

  // Synchronous read of one agent's current state, for other features. Never waits for a read.
  liveOf(agentID: string): { state: ReturnType<typeof stateOf>; workers: number } {
    const a = this.aggregate().get(agentID)
    return { state: stateOf(a), workers: a?.workers ?? 0 }
  }

  // Reads every recent session of the repo directory, and the permission requests of the running ones.
  async read(): Promise<void> {
    this.touched.clear()
    const seen = new Set<string>()
    let cursor: unknown = undefined
    let complete = false
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await this.ports.listSessions(this.deps.repo, cursor)
      for (const row of res.data) {
        seen.add(row.id)
        this.merge(row)
      }
      if (!res.next) {
        complete = true
        break
      }
      cursor = res.next
    }
    if (complete) {
      for (const id of [...this.sessions.keys()]) {
        if (!seen.has(id) && !this.touched.has(id)) this.sessions.delete(id)
      }
    }
    for (const id of seen) {
      const rec = this.sessions.get(id)
      if (!rec || !rec.busy || this.touched.has(id)) continue
      const requests = await this.ports.listPermissions(id).catch(() => [] as string[])
      if (this.touched.has(id)) continue
      rec.pending = new Set(requests)
    }
  }

  // Keeps the state current from the event stream. After a failure, waits and reads again.
  private async follow(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        for await (const raw of this.ports.subscribe(signal)) {
          if (signal.aborted) return
          this.apply(raw)
        }
      } catch {
        // Stream failed. Fall through to the retry below.
      }
      if (signal.aborted) return
      await delay(RETRY_MS, signal)
      if (signal.aborted) return
      await this.read().catch(() => undefined)
    }
  }

  private apply(raw: unknown): void {
    const ev = parseEvent(raw)
    if (!ev) return
    const id = str(ev.data.sessionID)
    if (!id) return
    this.touched.add(id)
    if (ev.type === "session.deleted") {
      this.sessions.delete(id)
      return
    }
    const rec = this.ensure(id)
    switch (ev.type) {
      case "session.created":
        rec.parentID = str(ev.data.parentID) ?? rec.parentID
        rec.agent = str(ev.data.agent) ?? rec.agent
        break
      case "session.agent.selected":
        rec.agent = str(ev.data.agent) ?? rec.agent
        break
      case "session.status": {
        const type = (ev.data.status as { type?: unknown } | undefined)?.type
        if (type === "busy" || type === "retry") setBusy(rec, true)
        else if (type === "idle") setBusy(rec, false)
        break
      }
      case "session.execution.started":
        setBusy(rec, true)
        break
      case "session.execution.succeeded":
        setBusy(rec, false)
        clearFailed(rec)
        break
      case "session.execution.failed":
        setBusy(rec, false)
        rec.failed = true
        rec.failedAt = Date.now()
        break
      case "session.execution.interrupted":
        setBusy(rec, false)
        break
      case "permission.asked": {
        const requestID = str(ev.data.id)
        if (requestID) rec.pending.add(requestID)
        break
      }
      case "permission.replied": {
        const requestID = str(ev.data.requestID)
        if (requestID) rec.pending.delete(requestID)
        break
      }
      default:
        return
    }
    if (rec.parentID && !this.sessions.has(rec.parentID)) this.lookup(rec.parentID)
    if (rec.agent === undefined && rec.parentID === undefined) this.lookup(id)
  }

  private merge(row: SessionRow): void {
    const rec = this.ensure(row.id)
    rec.agent = row.agent ?? rec.agent
    rec.parentID = row.parentID
    if (this.touched.has(row.id)) return
    if (row.busySince !== undefined) {
      rec.busy = true
      rec.busySince = row.busySince
    } else {
      setBusy(rec, false)
    }
    if (!row.parentID) {
      rec.failed = row.failed
      rec.failedAt = row.failed ? (rec.failedAt ?? Date.now()) : undefined
    }
  }

  private ensure(id: string): Rec {
    let rec = this.sessions.get(id)
    if (!rec) {
      rec = { id, agent: undefined, parentID: undefined, busy: false, busySince: undefined, failed: false, failedAt: undefined, pending: new Set() }
      this.sessions.set(id, rec)
    }
    return rec
  }

  // Learns the agent and parent of a session the events did not describe.
  private lookup(id: string): void {
    if (this.lookups.has(id)) return
    this.lookups.add(id)
    void this.ports
      .getSession(id)
      .then((row) => {
        if (!row) return
        const rec = this.ensure(id)
        rec.agent = rec.agent ?? row.agent
        rec.parentID = rec.parentID ?? row.parentID
        if (rec.parentID && !this.sessions.has(rec.parentID)) this.lookup(rec.parentID)
      })
      .catch(() => undefined)
  }

  private rootOf(rec: Rec): Rec | undefined {
    let cur = rec
    for (let i = 0; i < MAX_PARENT_DEPTH; i++) {
      if (!cur.parentID) return cur
      const parent = this.sessions.get(cur.parentID)
      if (!parent) return undefined
      cur = parent
    }
    return undefined
  }

  // Groups sessions by the agent that owns them.
  private aggregate(): Map<string, Agg> {
    const out = new Map<string, Agg>()
    for (const rec of this.sessions.values()) {
      const root = this.rootOf(rec)
      if (!root?.agent) continue
      const agent = root.agent
      let a = out.get(agent)
      if (!a) {
        a = { working: 0, workers: 0, waiting: false, failed: false, failedAt: undefined, since: undefined, chat: undefined, chatBusy: false }
        out.set(agent, a)
      }
      if (rec.busy) {
        a.working++
        if (rec.parentID) a.workers++
        if (rec.busySince !== undefined) a.since = a.since === undefined ? rec.busySince : Math.min(a.since, rec.busySince)
      }
      if (rec.pending.size > 0) a.waiting = true
      if (!rec.parentID && rec.agent === agent) {
        if (rec.failed) {
          a.failed = true
          if (rec.failedAt !== undefined) a.failedAt = Math.max(a.failedAt ?? 0, rec.failedAt)
        }
        // The chat session the operator opens: a busy one if there is one, else the latest seen.
        if (!a.chat || rec.busy || !a.chatBusy) {
          a.chat = rec.id
          a.chatBusy = rec.busy
        }
      }
    }
    return out
  }
}

function stateOf(a: Agg | undefined): AgentState {
  if (!a) return "idle"
  if (a.waiting) return "waiting"
  if (a.working > 0) return "working"
  if (a.failed) return "failed"
  return "idle"
}

function setBusy(rec: Rec, on: boolean): void {
  if (on) {
    if (!rec.busy) rec.busySince = Date.now()
    rec.busy = true
    return
  }
  rec.busy = false
  rec.busySince = undefined
  rec.pending.clear()
}

function clearFailed(rec: Rec): void {
  rec.failed = false
  rec.failedAt = undefined
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined
}

function parseEvent(raw: unknown): { type: string; data: Record<string, unknown> } | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const r = raw as { type?: unknown; data?: unknown }
  if (typeof r.type !== "string" || !r.data || typeof r.data !== "object") return undefined
  return { type: r.type, data: r.data as Record<string, unknown> }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref?.())
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener("abort", done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener("abort", done, { once: true })
  })
}

// Adapter from the plugin context to the ports. Keeps the SDK types out of the logic above.
export function portsFrom(ctx: PluginSetupCtx): StatusPorts {
  return {
    subscribe: (signal) => ctx.event.subscribe({ types: EVENT_TYPES, signal }) as AsyncIterable<unknown>,
    async listSessions(directory, cursor) {
      const page = await ctx.session.list({ directory: directory as never, limit: PAGE_LIMIT, cursor: cursor as never })
      return { data: page.data.map(toRow), next: page.cursor.next }
    },
    async getSession(sessionID) {
      try {
        return toRow(await ctx.session.get({ sessionID: sessionID as never }))
      } catch {
        return undefined
      }
    },
    async listPermissions(sessionID) {
      const list = await ctx.permission.list({ sessionID: sessionID as never })
      return list.map((r) => String(r.id))
    },
  }
}

// The SDK's Session.Info, reduced to the fields used here.
interface SessionInfoLike {
  id: unknown
  agent?: unknown
  parentID?: unknown
  outcome?: unknown
  time: { busy?: number; idle?: number }
}

function toRow(s: SessionInfoLike): SessionRow {
  const busy = s.time.busy
  const running = busy !== undefined && (s.time.idle === undefined || busy > s.time.idle)
  return {
    id: String(s.id),
    agent: s.agent ? String(s.agent) : undefined,
    parentID: s.parentID ? String(s.parentID) : undefined,
    busySince: running ? busy : undefined,
    failed: s.outcome === "failed",
  }
}
