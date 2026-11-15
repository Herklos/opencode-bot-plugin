// Find-or-create the room session for one team. Same shape as sessions.ts (agent chats),
// with the room title and storage key. Pure logic over small ports, testable without OpenCode.
import type { SessionPort, StoragePort } from "../../sessions.ts"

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

  // 1. The id stored last time, if the session still exists.
  const stored = await ports.storage.get(key)
  if (typeof stored === "string" && stored) {
    const existing = await ports.session.get(stored)
    if (existing) return { sessionID: existing.id, created: false, title }
  }

  // 2. A session with this title in the repo (e.g. after storage was cleared).
  const found = await findByTitle(ports.session, directory, title)
  if (found) {
    await ports.storage.set(key, found.id)
    return { sessionID: found.id, created: false, title }
  }

  // 3. Create it with the lead selected as the session agent.
  const created = await ports.session.create({ title, agent: lead, directory })
  await ports.storage.set(key, created.id)
  return { sessionID: created.id, created: true, title }
}

async function findByTitle(port: SessionPort, directory: string, title: string) {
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
