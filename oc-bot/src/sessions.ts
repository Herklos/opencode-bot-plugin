// Find-or-create the chat session for one agent. Pure logic over small ports so it
// can be tested without a running OpenCode server.

export interface SessionRow {
  id: string
  title?: string | null
}

export interface SessionPort {
  // Returns the session if it still exists, undefined if it does not.
  get(sessionID: string): Promise<SessionRow | undefined>
  // One page of sessions in the directory whose title matches `search`.
  page(input: { directory: string; search: string; cursor?: unknown }): Promise<{
    data: SessionRow[]
    next?: unknown
  }>
  create(input: { title: string; agent: string; directory: string }): Promise<SessionRow>
}

export interface StoragePort {
  get(key: string): Promise<unknown>
  set(key: string, value: string): Promise<void>
}

export interface OpenDeps {
  session: SessionPort
  storage: StoragePort
  agentExists(agentID: string): Promise<boolean>
}

export class AgentUnavailable extends Error {
  readonly agentID: string
  readonly reason: string

  constructor(agentID: string, reason: string) {
    super(`${agentID}: ${reason}`)
    this.agentID = agentID
    this.reason = reason
  }
}

export const MAX_PAGES = 20

export function sessionTitle(agentID: string): string {
  return `agent:${agentID}`
}

export function storageKey(agentID: string): string {
  return `session:${agentID}`
}

export async function openAgentSession(
  deps: OpenDeps,
  input: { agentID: string; directory: string },
): Promise<{ sessionID: string; created: boolean; title: string }> {
  const { agentID, directory } = input
  const title = sessionTitle(agentID)

  if (!(await deps.agentExists(agentID))) {
    throw new AgentUnavailable(agentID, "OpenCode has no agent with this id (its file may be invalid)")
  }

  // 1. The id we stored last time, if the session still exists.
  const stored = await deps.storage.get(storageKey(agentID))
  if (typeof stored === "string" && stored) {
    const existing = await deps.session.get(stored)
    if (existing) return { sessionID: existing.id, created: false, title }
  }

  // 2. A session with this title in the directory (e.g. after storage was cleared).
  const found = await findByTitle(deps.session, directory, title)
  if (found) {
    await deps.storage.set(storageKey(agentID), found.id)
    return { sessionID: found.id, created: false, title }
  }

  // 3. Create it, with the agent already selected.
  const created = await deps.session.create({ title, agent: agentID, directory })
  await deps.storage.set(storageKey(agentID), created.id)
  return { sessionID: created.id, created: true, title }
}

async function findByTitle(port: SessionPort, directory: string, title: string): Promise<SessionRow | undefined> {
  let cursor: unknown = undefined
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await port.page({ directory, search: title, cursor })
    const hit = page.data.find((s) => s.title === title)
    if (hit) return hit
    if (!page.next) return undefined
    cursor = page.next
  }
  return undefined
}
