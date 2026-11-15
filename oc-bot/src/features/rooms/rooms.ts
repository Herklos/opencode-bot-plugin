// Rooms: one session per team, run by the team's chief. A prompt in a room that @mentions
// a member gets a short instruction telling the lead to delegate to that member.
import type { RoomOpen } from "../../model.ts"
import type { SessionPort, StoragePort } from "../../sessions.ts"
import { buildTree } from "../../org/tree.ts"
import { FeatureError } from "../errors.ts"
import type { FeatureDeps, PluginSetupCtx } from "../deps.ts"
import { findOrCreateRoom, ROOM_STORAGE_PREFIX } from "./room-session.ts"
import { matchMembers, mentionInstruction } from "./mentions.ts"

// Key of the session instruction entry that carries the mentions of the current prompt.
export const MENTION_ENTRY_KEY = "room-mentions"

// The part of the session API the hook needs. Kept small so tests can fake it.
export interface RoomInstructionPort {
  put(input: { sessionID: string; key: string; value: string }): Promise<void>
  list(input: { sessionID: string }): Promise<ReadonlyArray<{ key: string }>>
  remove(input: { sessionID: string; key: string }): Promise<void>
}

interface RoomState {
  // Room session id -> team id. Rebuilt from storage at registration, kept up to date by openRoom.
  rooms: Map<string, string>
}

const states = new WeakMap<object, RoomState>()
const registrations = new WeakMap<object, Promise<() => void>>()

function stateOf(key: object): RoomState {
  let s = states.get(key)
  if (!s) {
    s = { rooms: new Map() }
    states.set(key, s)
  }
  return s
}

function sessionPort(ctx: PluginSetupCtx): SessionPort {
  return {
    async get(sessionID) {
      try {
        const s = await ctx.session.get({ sessionID: sessionID as never })
        return { id: String(s.id), title: s.title ?? null, agent: s.agent ? String(s.agent) : null, updated: toMs(s.time?.updated) }
      } catch {
        return undefined
      }
    },
    async page({ directory, cursor }) {
      const page = await ctx.session.list({
        directory: directory as never,
        limit: 100,
        cursor: cursor as never,
      })
      return {
        data: page.data.map((s) => ({
          id: String(s.id),
          title: s.title ?? null,
          agent: s.agent ? String(s.agent) : null,
          updated: toMs(s.time?.updated),
        })),
        next: page.cursor.next,
      }
    },
    async create({ title, agent, directory }) {
      const s = await ctx.session.create({
        title,
        agent: agent as never,
        location: { directory: directory as never },
      })
      return { id: String(s.id), title: s.title ?? null }
    },
  }
}

function storagePort(ctx: PluginSetupCtx): StoragePort {
  return {
    get: (key) => ctx.storage.get(key),
    set: (key, value) => ctx.storage.set(key, value),
  }
}

// Opens (or reuses) the room of one team. The lead is the team's chief.
export async function openRoom(deps: FeatureDeps, teamID: string): Promise<RoomOpen> {
  const model = await deps.org()
  const team = model.teams.find((t) => t.id === teamID)
  if (!team) throw new FeatureError("not_found", `No team "${teamID}" in the org`, { team: teamID })

  const lead = team.chief
  if (!lead) {
    throw new FeatureError("agent_unavailable", `Team "${teamID}" has no chief`, {
      id: teamID,
      reason: "the team has no chief",
    })
  }

  // The repo's agents are loaded for the repo's location, not the plugin's.
  const loaded = await deps.ctx.agent.list({ location: { directory: deps.repo as never } })
  if (!loaded.data.some((a) => String(a.id) === lead)) {
    throw new FeatureError("agent_unavailable", `No agent "${lead}" in OpenCode`, {
      id: lead,
      reason: "OpenCode has no agent with this id (its file may be invalid)",
    })
  }

  const r = await findOrCreateRoom(
    { session: sessionPort(deps.ctx), storage: storagePort(deps.ctx) },
    { teamID, lead, directory: deps.repo },
  )
  stateOf(deps.ctx).rooms.set(r.sessionID, teamID)
  return { sessionID: r.sessionID, created: r.created, title: r.title, team: teamID, lead }
}

// Member ids of a team: direct members and the members of its subteams.
function memberIDs(tree: ReturnType<typeof buildTree>, teamID: string): string[] {
  const team = tree.teams.find((t) => t.id === teamID)
  if (!team) return []
  return [...team.agents, ...team.subteams.flatMap((s) => s.agents)].map((a) => a.id)
}

// Handles one prompt in a session. Only room sessions are affected. The user's text is never changed,
// and the session's agent is never switched: the instruction entry is the only thing written.
export async function handleRoomPrompt(
  input: {
    port: RoomInstructionPort
    teamOf(sessionID: string): string | undefined
    members(teamID: string): Promise<string[]>
  },
  sessionID: string,
  text: string,
): Promise<void> {
  const teamID = input.teamOf(sessionID)
  if (!teamID) return

  const ids = matchMembers(text, await input.members(teamID))
  if (ids.length > 0) {
    await input.port.put({ sessionID, key: MENTION_ENTRY_KEY, value: mentionInstruction(ids) })
    return
  }
  const entries = await input.port.list({ sessionID })
  if (entries.some((e) => e.key === MENTION_ENTRY_KEY)) {
    await input.port.remove({ sessionID, key: MENTION_ENTRY_KEY })
  }
}

// Registers the prompt hook that turns @mentions in a room into a delegation hint.
// Idempotent per plugin context: a second call returns the same cleanup. Called from setup in index.ts.
export function registerRoomHooks(deps: FeatureDeps): Promise<() => void> {
  const key = deps.ctx as object
  const existing = registrations.get(key)
  if (existing) return existing

  const registration = register(deps)
  registrations.set(key, registration)
  return registration
}

async function register(deps: FeatureDeps): Promise<() => void> {
  const ctx = deps.ctx
  const state = stateOf(ctx)

  // Rebuild the room map from storage, so rooms opened before a restart still get their hint.
  let cursor: string | undefined = undefined
  do {
    const page: { entries: ReadonlyArray<{ key: string; value: unknown }>; next?: string } = await ctx.storage.scan({
      prefix: ROOM_STORAGE_PREFIX,
      after: cursor,
      limit: 100,
    })
    for (const e of page.entries) {
      if (typeof e.value === "string" && e.value) state.rooms.set(e.value, e.key.slice(ROOM_STORAGE_PREFIX.length))
    }
    cursor = page.next
  } while (cursor)

  const port: RoomInstructionPort = {
    put: (input) => ctx.session.instructions.entry.put({ ...input, sessionID: input.sessionID as never }),
    list: (input) => ctx.session.instructions.entry.list({ sessionID: input.sessionID as never }),
    remove: (input) => ctx.session.instructions.entry.remove({ ...input, sessionID: input.sessionID as never }),
  }

  const hook = await ctx.session.hook("prompt", async (event) => {
    try {
      await handleRoomPrompt(
        {
          port,
          teamOf: (id) => state.rooms.get(id),
          members: async (teamID) => memberIDs(buildTree(await deps.org()), teamID),
        },
        String(event.sessionID),
        event.prompt.text,
      )
    } catch (err) {
      // A failed hint must not block the user's prompt. Report it in the server log instead.
      console.warn("oc-bot: room mention hint failed", err)
    }
  })

  let disposed: Promise<void> | undefined
  return () => {
    if (!disposed) {
      disposed = hook.dispose().catch((err) => console.error("oc-bot: room hook dispose failed", err))
    }
  }
}

function toMs(value: unknown): number | null {
  const ms = new Date(typeof value === "number" || typeof value === "string" ? value : NaN).getTime()
  return Number.isNaN(ms) ? null : ms
}
