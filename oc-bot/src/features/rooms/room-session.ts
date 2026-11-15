// Find-or-create the room session for one team. Same shape as sessions.ts (agent chats),
// with the room title and storage key. Pure logic over small ports, testable without OpenCode.
import type { SessionPort, SessionRow, StoragePort } from "../../sessions.ts"

const MAX_PAGES = 20

export function roomTitle(teamID: string): string {
  return `room:${teamID}`
}

// Storage key for the room's session id. Rooms are found again by scanning this prefix.
export const ROOM_STORAGE_PREFIX = "room:"

export function roomStorageKey(teamID: string): string {
  return `${ROOM_STORAGE_PREFIX}${teamID}`
}

export interface RoomSessionResult {
  sessionID: string
  created: boolean
  title: string
}

export async function findOrCreateRoom(
  ports: { session: SessionPort; storage: StoragePort },
  input: { teamID: string; lead: string; directory: string },
): Promise<RoomSessionResult> {
  const { teamID, lead, directory } = input
  const title = roomTitle(teamID)
  const key = roomStorageKey(teamID)

  // 1. The most recently updated room session in the repo, so the button reopens the latest thread.
  const latest = await latestByTitle(ports.session, directory, title)
  if (latest) {
    await ports.storage.set(key, latest.id)
    return { sessionID: latest.id, created: false, title }
  }

  // 2. None yet: create it with the lead selected as the session agent.
  const created = await ports.session.create({ title, agent: lead, directory })
  await ports.storage.set(key, created.id)
  return { sessionID: created.id, created: true, title }
}

// The most recently updated session with exactly this title. Ties keep the first seen.
async function latestByTitle(port: SessionPort, directory: string, title: string) {
  let best: SessionRow | undefined
  let cursor: unknown = undefined
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await port.page({ directory, cursor })
    for (const s of page.data) {
      if (s.title !== title) continue
      if (!best || (s.updated ?? 0) > (best.updated ?? 0)) best = s
    }
    if (!page.next) break
    cursor = page.next
  }
  return best
}
