// Listens for finished assistant text and records it as the session's latest reply.
// The stream is reopened after it ends or fails, with a pause, until the feed is stopped.
import type { ReplyBook } from "./previews.ts"

export const RETRY_MS = 2000

export interface ReplyEvent {
  sessionID: string
  text: string
  at: number
}

// Reads one event. Only session.text.ended carries a whole reply; everything else is ignored.
export function replyOf(event: unknown): ReplyEvent | undefined {
  if (!event || typeof event !== "object") return undefined
  const ev = event as { type?: unknown; created?: unknown; data?: unknown }
  if (ev.type !== "session.text.ended" || !ev.data || typeof ev.data !== "object") return undefined
  const data = ev.data as { sessionID?: unknown; text?: unknown }
  if (typeof data.sessionID !== "string" || typeof data.text !== "string") return undefined
  const at = typeof ev.created === "number" ? ev.created : Date.now()
  return { sessionID: data.sessionID, text: data.text, at }
}

export function startReplyFeed(
  subscribe: (signal: AbortSignal) => AsyncIterable<unknown>,
  book: ReplyBook,
): () => void {
  const abort = new AbortController()
  void (async () => {
    while (!abort.signal.aborted) {
      try {
        for await (const event of subscribe(abort.signal)) {
          const reply = replyOf(event)
          if (reply) await book.record(reply.sessionID, reply.text, reply.at)
        }
      } catch {
        // The stream failed; the pause below retries it.
      }
      if (abort.signal.aborted) break
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, RETRY_MS)
        abort.signal.addEventListener("abort", () => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
  })()
  return () => abort.abort()
}
