// The chat open in a session, for the composer pill, and the title rules for oc-bot chats. Chats are sessions titled "agent:<id>"
// (one per agent) or "room:<team-id>" (one per team), created by agentOpen and roomOpen.
import type { AgentState, ChatInfo } from "../../model.ts"
import type { OrgModel } from "../../org/load.ts"
import type { FeatureDeps } from "../deps.ts"

// Live status of one org agent, from the status service.
export type Live = (agentID: string) => { state: AgentState; workers: number }

export interface ParsedTitle {
  kind: "agent" | "room"
  target: string
}

// Titles are the identity of a chat. Anything else is not an oc-bot chat.
export function parseChatTitle(title: string | null | undefined): ParsedTitle | null {
  if (!title) return null
  if (title.startsWith("agent:") && title.length > "agent:".length) {
    return { kind: "agent", target: title.slice("agent:".length) }
  }
  if (title.startsWith("room:") && title.length > "room:".length) {
    return { kind: "room", target: title.slice("room:".length) }
  }
  return null
}

// A room is led by its team's chief; its state is the chief's state.
function roomLead(m: OrgModel, teamID: string): string | null {
  return m.teams.find((t) => t.id === teamID)?.chief ?? null
}

function displayName(m: OrgModel, parsed: ParsedTitle): string {
  if (parsed.kind === "agent") {
    const name = m.agents.get(parsed.target)?.org?.fields.name
    return typeof name === "string" && name.trim() !== "" ? name : parsed.target
  }
  return m.teams.find((t) => t.id === parsed.target)?.name ?? parsed.target
}

export async function chatInfo(deps: FeatureDeps, live: Live, sessionID: string): Promise<ChatInfo> {
  const none: ChatInfo = { sessionID, kind: "none", target: null, name: null, state: "idle", workers: 0 }
  let title: string | null | undefined
  try {
    title = (await deps.ctx.session.get({ sessionID: sessionID as never })).title
  } catch {
    return none
  }
  const parsed = parseChatTitle(title)
  if (!parsed) return none
  const m = await deps.org()
  const liveAgent = parsed.kind === "agent" ? parsed.target : roomLead(m, parsed.target)
  const info = liveAgent ? live(liveAgent) : { state: "idle" as AgentState, workers: 0 }
  return {
    sessionID,
    kind: parsed.kind,
    target: parsed.target,
    name: displayName(m, parsed),
    state: info.state,
    workers: info.workers,
  }
}
