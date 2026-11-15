import { test } from "node:test"
import assert from "node:assert/strict"
import { agentPreviews, latestAgentChats, parseStored, previewText, ReplyBook } from "../src/features/previews/previews.ts"
import { replyOf, startReplyFeed } from "../src/features/previews/feed.ts"
import type { SessionPort, SessionRow, StoragePort } from "../src/sessions.ts"

function memoryStorage(): StoragePort & { raw: Map<string, string> } {
  const raw = new Map<string, string>()
  return {
    raw,
    async get(key) {
      return raw.get(key)
    },
    async set(key, value) {
      raw.set(key, value)
    },
  }
}

// A port over fixed rows, paged by `pageSize`, the way the real list is.
function sessionsPort(rows: SessionRow[], pageSize = 100): SessionPort {
  return {
    async get(id) {
      return rows.find((r) => r.id === id)
    },
    async page({ cursor }) {
      const start = typeof cursor === "number" ? cursor : 0
      const data = rows.slice(start, start + pageSize)
      return { data, next: start + pageSize < rows.length ? start + pageSize : undefined }
    },
    async create() {
      throw new Error("not used")
    },
  }
}

const row = (id: string, title: string | null, updated: number | null, agent: string | null = null): SessionRow => ({
  id,
  title,
  agent,
  updated,
})

test("previewText flattens markdown, folds code and cuts long text", () => {
  assert.equal(previewText("**Hi** `there`\n\n- one"), "Hi there - one")
  assert.equal(previewText("see\n```ts\nconst a = 1\n```\ndone"), "see code done")
  assert.equal(previewText("   "), "")
  const long = previewText("word ".repeat(100))
  assert.ok(long.endsWith("…"))
  assert.ok(long.length <= 140)
})

test("replyOf reads only session.text.ended events", () => {
  const ok = replyOf({ type: "session.text.ended", created: 5, data: { sessionID: "ses_1", text: "Yes." } })
  assert.deepEqual(ok, { sessionID: "ses_1", text: "Yes.", at: 5 })
  assert.equal(replyOf({ type: "session.status", data: { sessionID: "ses_1" } }), undefined)
  assert.equal(replyOf({ type: "session.text.ended", data: { sessionID: 3, text: "x" } }), undefined)
  assert.equal(replyOf(null), undefined)
})

test("the book keeps the newest reply per session and persists it", async () => {
  const storage = memoryStorage()
  const book = new ReplyBook(storage)
  await book.record("ses_1", "first", 1)
  await book.record("ses_1", "second", 2)
  await book.record("ses_1", "older", 1.5)
  assert.equal((await book.get("ses_1"))?.text, "second")

  // A fresh book reads the stored replies back.
  const again = new ReplyBook(storage)
  assert.equal((await again.get("ses_1"))?.text, "second")
})

test("the book ignores empty replies and bounds its size", async () => {
  const storage = memoryStorage()
  const book = new ReplyBook(storage)
  await book.record("ses_empty", "   ", 1)
  assert.equal(await book.get("ses_empty"), undefined)
  for (let i = 0; i < 305; i++) await book.record(`ses_${i}`, `r${i}`, i + 1)
  assert.equal(await book.get("ses_0"), undefined)
  assert.equal((await book.get("ses_304"))?.text, "r304")
})

test("parseStored accepts a string or an object and drops bad entries", () => {
  const good = { a: { text: "hi", at: 1 } }
  assert.deepEqual(parseStored(JSON.stringify(good)), good)
  assert.deepEqual(parseStored(good), good)
  assert.deepEqual(parseStored({ a: { text: 1, at: 1 }, b: null }), {})
  assert.deepEqual(parseStored("not json"), {})
  assert.deepEqual(parseStored(undefined), {})
})

test("latestAgentChats keeps the newest agent chat across pages and skips other titles", async () => {
  // Matched by the session's agent, whatever its title: OpenCode renames a chat after its first message.
  const rows = [
    row("old", "agent:p", 100, "p"),
    row("room", "room:growth", 999, null),
    row("renamed", "Greeting", 998, "p"),
    row("new", "agent:p", 500, "p"),
    row("kleber", "agent:growth/kleber", 300, "growth/kleber"),
  ]
  const chats = await latestAgentChats(sessionsPort(rows, 2), "/repo")
  assert.equal(chats.get("p")?.id, "renamed")
  assert.equal(chats.get("growth/kleber")?.id, "kleber")
  assert.equal(chats.has("growth"), false)
})

test("agentPreviews pairs each agent with its latest chat and last reply", async () => {
  const storage = memoryStorage()
  const book = new ReplyBook(storage)
  await book.record("new", "Research and synthesis", 7)
  const out = await agentPreviews(
    { session: sessionsPort([row("new", "agent:p", 500, "p")]), book },
    { agents: ["p", "growth/kleber"], directory: "/repo" },
  )
  assert.deepEqual(out, [
    { id: "p", sessionID: "new", preview: "Research and synthesis", updated: 500 },
    { id: "growth/kleber", sessionID: null, preview: null, updated: null },
  ])
})

test("startReplyFeed records replies and reopens the stream after it ends", async () => {
  const storage = memoryStorage()
  const book = new ReplyBook(storage)
  let opens = 0
  const subscribe = async function* (signal: AbortSignal) {
    opens++
    yield { type: "session.status", data: {} }
    yield { type: "session.text.ended", created: 10, data: { sessionID: "ses_9", text: "Hello there" } }
    if (opens === 1) return
    // Second open: wait until the feed is stopped.
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()))
  }
  const stop = startReplyFeed(subscribe, book)
  // Let the first stream finish, the retry pause elapse, and the second stream record its reply.
  for (let i = 0; i < 50 && opens < 2; i++) await new Promise((r) => setTimeout(r, 60))
  stop()
  assert.equal(opens >= 1, true)
  assert.equal((await book.get("ses_9"))?.text, "Hello there")
})
