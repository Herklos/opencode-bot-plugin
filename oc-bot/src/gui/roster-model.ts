// Pure helpers of the roster: which bots are pinned, and which match a search. No UI here, so
// they can be tested without a window.
import type { AgentRef, Tree } from "../model.ts"

// Bots pinned to the top row: the Primary bot, then each team's chief, in tree order.
export function pinnedAgents(tree: Tree): AgentRef[] {
  const all = new Map<string, AgentRef>()
  for (const team of tree.teams) {
    for (const agent of team.agents) all.set(agent.id, agent)
    for (const sub of team.subteams) for (const agent of sub.agents) all.set(agent.id, agent)
  }
  for (const agent of tree.unassigned) all.set(agent.id, agent)
  const out: AgentRef[] = []
  const primary = all.get("p")
  if (primary) out.push(primary)
  for (const team of tree.teams) {
    if (!team.chief || team.chief === "p") continue
    const chief = all.get(team.chief)
    if (chief && !out.some((a) => a.id === chief.id)) out.push(chief)
  }
  return out
}

// Whether a bot matches the search text: its name, role or id.
export function matchesQuery(agent: AgentRef, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (q === "") return true
  return [agent.name, agent.role ?? "", agent.id].some((field) => field.toLowerCase().includes(q))
}
