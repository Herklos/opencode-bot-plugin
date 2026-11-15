// Open the chat with one agent: the most recently updated session whose agent is that
// agent in the repo directory; a new session only when there is none. Pure logic over
// small ports so it can be tested without a running OpenCode server.

export interface SessionRow {
  id: string
  title?: string | null
  agent?: string | null
  // Last update, in milliseconds since the epoch, when the port knows it.
  updated?: number | null
}

export interface SessionPort {
  // Returns the session if it still exists, undefined if it does not.
  get(sessionID: string): Promise<SessionRow | undefined>
  // One page of sessions in the directory, newest first when the port supports it.
  page(input: { directory: string; cursor?: unknown }): Promise<{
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

// How many pages of sessions to scan for an agent's latest chat.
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

  // 1. The latest chat with this agent, whatever its title.
  const latest = await latestByAgent(deps.session, directory, agentID)
  if (latest) {
    await deps.storage.set(storageKey(agentID), latest.id)
    return { sessionID: latest.id, created: false, title: latest.title ?? title }
  }

  // 2. None yet: create the chat with the agent already selected.
  const created = await deps.session.create({ title, agent: agentID, directory })
  await deps.storage.set(storageKey(agentID), created.id)
  return { sessionID: created.id, created: true, title }
}

// The most recently updated session whose agent is `agentID`. Ties keep the first seen.
export async function latestByAgent(
  port: SessionPort,
  directory: string,
  agentID: string,
): Promise<SessionRow | undefined> {
  let best: SessionRow | undefined
  let cursor: unknown = undefined
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await port.page({ directory, cursor })
    for (const s of page.data) {
      if (s.agent !== agentID) continue
      if (!best || (s.updated ?? 0) > (best.updated ?? 0)) best = s
    }
    if (!page.next) break
    cursor = page.next
  }
  return best
}
