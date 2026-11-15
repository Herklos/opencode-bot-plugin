// Agent previews for the roster: each agent's latest chat, its last reply, and when the chat
// last moved. Replies come from the event stream (session.text.ended, see feed.ts) and are
// kept in plugin storage, so a restart keeps them. Chats come from one scan of the repo's
// sessions, the same scan that picks an agent's latest chat.
import type { AgentPreview } from "../../model.ts"
import type { SessionPort, SessionRow, StoragePort } from "../../sessions.ts"

const MAX_PAGES = 20
const MAX_PREVIEW = 140
const MAX_REPLIES = 300
const STORAGE_KEY = "previews"

export interface Reply {
  text: string
  at: number
}

// Makes a reply one line of plain text, cut to the preview length. Code blocks become "code".
export function previewText(raw: string): string {
  const flat = raw
    .replace(/```[\s\S]*?```/g, " code ")
    .replace(/[`*_#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
  if (flat.length <= MAX_PREVIEW) return flat
  return `${flat.slice(0, MAX_PREVIEW - 1).trimEnd()}…`
}

// The last reply per session, persisted as one JSON object. Writes are serialized.
export class ReplyBook {
  private replies = new Map<string, Reply>()
  private loaded: Promise<void> | undefined
  private queue: Promise<void> = Promise.resolve()

  private readonly storage: StoragePort

  constructor(storage: StoragePort) {
    this.storage = storage
  }

  async record(sessionID: string, raw: string, at: number): Promise<void> {
    const text = previewText(raw)
    if (text === "") return
    await this.load()
    const current = this.replies.get(sessionID)
    if (current && current.at > at) return
    this.replies.set(sessionID, { text, at })
    this.prune()
    await this.persist()
  }

  async get(sessionID: string): Promise<Reply | undefined> {
    await this.load()
    return this.replies.get(sessionID)
  }

  private prune(): void {
    if (this.replies.size <= MAX_REPLIES) return
    const oldest = [...this.replies.entries()].sort((a, b) => a[1].at - b[1].at)
    for (const [id] of oldest.slice(0, this.replies.size - MAX_REPLIES)) this.replies.delete(id)
  }

  private load(): Promise<void> {
    this.loaded ??= this.storage
      .get(STORAGE_KEY)
      .then((raw) => {
        for (const [id, value] of Object.entries(parseStored(raw))) this.replies.set(id, value)
      })
      .catch(() => undefined)
    return this.loaded
  }

  private persist(): Promise<void> {
    const body = JSON.stringify(Object.fromEntries(this.replies))
    this.queue = this.queue.then(() => this.storage.set(STORAGE_KEY, body)).catch(() => undefined)
    return this.queue
  }
}

// Storage may hand back the string we wrote or the parsed value. Anything else is empty.
export function parseStored(raw: unknown): Record<string, Reply> {
  let value: unknown = raw
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw)
    } catch {
      return {}
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const out: Record<string, Reply> = {}
  for (const [id, entry] of Object.entries(value)) {
    if (!entry || typeof entry !== "object") continue
    const { text, at } = entry as { text?: unknown; at?: unknown }
    if (typeof text === "string" && typeof at === "number") out[id] = { text, at }
  }
  return out
}

// The latest chat of each agent in the directory, by the agent the session runs as. This is the
// rule agentOpen uses, so the roster shows the chat a click opens. One newest-first scan.
export async function latestAgentChats(port: SessionPort, directory: string): Promise<Map<string, SessionRow>> {
  const best = new Map<string, SessionRow>()
  let cursor: unknown = undefined
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await port.page({ directory, cursor })
    for (const row of page.data) {
      if (!row.agent) continue
      const seen = best.get(row.agent)
      if (!seen || (row.updated ?? 0) > (seen.updated ?? 0)) best.set(row.agent, row)
    }
    if (!page.next) break
    cursor = page.next
  }
  return best
}

export async function agentPreviews(
  deps: { session: SessionPort; book: ReplyBook },
  input: { agents: readonly string[]; directory: string },
): Promise<AgentPreview[]> {
  const chats = await latestAgentChats(deps.session, input.directory)
  const out: AgentPreview[] = []
  for (const id of input.agents) {
    const row = chats.get(id)
    const reply = row ? await deps.book.get(row.id) : undefined
    out.push({
      id,
      sessionID: row?.id ?? null,
      preview: reply?.text ?? null,
      updated: row?.updated ?? null,
    })
  }
  return out
}
