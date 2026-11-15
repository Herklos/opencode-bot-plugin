// Turns the loaded org model into the shapes the RPC contract returns.
import { stat } from "node:fs/promises"
import { join } from "node:path"
import type { AgentCard, AgentKind, AgentRef, Health, Subteam, Team, Tree } from "../model.ts"
import { str } from "./parse.ts"
import type { AgentRec, OrgModel, TeamRec } from "./load.ts"

export function buildTree(m: OrgModel): Tree {
  const teams: Team[] = m.teams.map((t) => teamNode(m, t))

  const placed = new Set<string>()
  for (const t of teams) {
    for (const a of t.agents) placed.add(a.id)
    for (const s of t.subteams) for (const a of s.agents) placed.add(a.id)
  }
  const unassigned = [...m.agents.values()]
    .filter((rec) => !placed.has(rec.id))
    .map((rec) => agentRef(m, rec, undefined))
    .sort(byName)

  return {
    teams,
    unassigned,
    errors: m.errors,
    loadedAt: m.loadedAt,
  }
}

function teamNode(m: OrgModel, t: TeamRec): Team {
  const teamPath = t.path
  const inTeam = (rec: AgentRec) => str(rec.org?.fields.team) === t.name

  const direct = [...m.agents.values()].filter((rec) => inTeam(rec) && !str(rec.org?.fields.subteam))

  const subteams: Subteam[] = m.subteams
    .filter((s) => s.parentTeamPath === teamPath)
    .map((s) => ({
      id: s.id,
      name: s.name,
      agents: [...m.agents.values()]
        .filter((rec) => inTeam(rec) && str(rec.org?.fields.subteam) === s.name)
        .map((rec) => agentRef(m, rec, t))
        .sort(byName),
    }))

  return {
    id: t.id,
    name: t.name,
    kind: t.kind,
    chief: t.chief,
    mission: t.mission,
    agents: direct.map((rec) => agentRef(m, rec, t)).sort(byName),
    subteams,
  }
}

function agentRef(m: OrgModel, rec: AgentRec, team: TeamRec | undefined): AgentRef {
  const f = rec.org?.fields ?? {}
  const role = str(f.role)
  const isChief = !!team && team.chief === rec.id
  const kind: AgentKind = role === "Primary" ? "primary" : isChief ? "chief" : "specialist"
  return {
    id: rec.id,
    name: str(f.name) ?? rec.id,
    role,
    kind,
    reportsTo: str(f.reports_to),
    workers: rec.workers.length,
    complete: !!rec.org && !!rec.file,
  }
}

export async function buildCard(repo: string, m: OrgModel, id: string): Promise<AgentCard | null> {
  const rec = m.agents.get(id)
  if (!rec || (!rec.org && !rec.file)) return null
  const f = rec.org?.fields ?? {}
  const slug = id.split("/").pop() ?? id
  const folder = `memory/agents/${slug}`
  return {
    id,
    name: str(f.name) ?? id,
    role: str(f.role),
    description: rec.file?.description ?? "",
    mode: rec.file?.mode ?? "unknown",
    model: rec.file?.model ?? null,
    team: str(f.team),
    subteam: str(f.subteam),
    reportsTo: str(f.reports_to),
    autonomy: str(f.autonomy),
    toolProfile: str(f.tool_profile),
    harnessProfile: str(f.harness_profile),
    workers: [...rec.workers],
    memory: { folder, exists: await isDir(join(repo, folder)) },
    source: { agentFile: rec.file?.path ?? "", orgFile: rec.org?.path ?? null },
  }
}

export function buildHealth(m: OrgModel): Health {
  const agents = [...m.agents.values()].filter((r) => r.org || r.file).length
  const workers = [...m.agents.values()].reduce((n, r) => n + r.workers.length, 0)
  return {
    ok: m.repoExists && m.errors.length === 0,
    repo: m.repo,
    repoExists: m.repoExists,
    teams: m.teams.length,
    agents,
    workers,
    errors: m.errors.length,
    loadedAt: m.loadedAt,
  }
}

function byName(a: { name: string; id: string }, b: { name: string; id: string }) {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory()
  } catch {
    return false
  }
}
