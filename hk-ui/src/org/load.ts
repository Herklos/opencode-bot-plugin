// Reads the agents repository into one in-memory model. Read-only: nothing here
// writes to disk. Every problem with a single file becomes an error entry, and the
// rest of the org still loads.
import { readFile, readdir, stat } from "node:fs/promises"
import { join, relative, basename, sep } from "node:path"
import type { FileError } from "../model.ts"
import { bool, parseYamlFile, splitFrontmatter, str, type Fields } from "./parse.ts"

export interface TeamRec {
  id: string // file slug, e.g. "growth"
  path: string // repo-relative
  name: string
  kind: string
  chief: string | null // agent id
  mission: string
}

export interface SubteamRec {
  id: string
  path: string
  name: string
  parentTeamPath: string | null // repo-relative path of the parent team file
}

export interface AgentRec {
  id: string // "growth/chief"
  org?: { path: string; fields: Fields }
  file?: { path: string; description: string; mode: string; model: string | null; hidden: boolean }
  workers: string[] // ids of hidden subagent files, "growth/chief--deep"
}

export interface OrgModel {
  repo: string
  repoExists: boolean
  loadedAt: string
  teams: TeamRec[]
  subteams: SubteamRec[]
  agents: Map<string, AgentRec>
  errors: FileError[]
}

export async function loadOrg(repo: string): Promise<OrgModel> {
  const model: OrgModel = {
    repo,
    repoExists: false,
    loadedAt: new Date().toISOString(),
    teams: [],
    subteams: [],
    agents: new Map(),
    errors: [],
  }
  if (!repo) {
    model.errors.push({ path: "(options)", message: "orgRepo option is not set" })
    return model
  }
  if (!(await isDir(repo))) {
    model.errors.push({ path: repo, message: "orgRepo does not exist or is not a directory" })
    return model
  }
  model.repoExists = true

  await loadTeams(model)
  await loadSubteams(model)
  await loadOrgAgents(model)
  await loadAgentFiles(model)
  reconcileAgents(model)
  return model
}

async function loadTeams(m: OrgModel) {
  for (const path of await listFiles(m.repo, "org/teams", ".md")) {
    const id = basename(path, ".md")
    await guard(m, path, async () => {
      const { data } = splitFrontmatter(await readFile(join(m.repo, path), "utf8"))
      const name = str(data.name)
      if (!name) throw new Error("team has no name")
      m.teams.push({
        id,
        path,
        name,
        kind: str(data.kind) ?? "HQ",
        chief: str(data.chief),
        mission: str(data.mission) ?? "",
      })
    })
  }
  m.teams.sort((a, b) => a.name.localeCompare(b.name))
}

async function loadSubteams(m: OrgModel) {
  for (const path of await listFiles(m.repo, "org/subteams", ".md")) {
    const id = basename(path, ".md")
    await guard(m, path, async () => {
      const { data } = splitFrontmatter(await readFile(join(m.repo, path), "utf8"))
      const name = str(data.name)
      if (!name) throw new Error("subteam has no name")
      m.subteams.push({ id, path, name, parentTeamPath: str(data.parent_team) })
    })
  }
  m.subteams.sort((a, b) => a.name.localeCompare(b.name))
}

async function loadOrgAgents(m: OrgModel) {
  for (const path of await listFiles(m.repo, "org/agents", ".yaml")) {
    const id = idFromPath(path, "org/agents", ".yaml")
    await guard(m, path, async () => {
      const fields = parseYamlFile(await readFile(join(m.repo, path), "utf8"))
      const declared = str(fields.id)
      if (declared !== id) {
        throw new Error(`id "${declared ?? ""}" does not match the file path "${id}"`)
      }
      const rec = getOrCreate(m, id)
      rec.org = { path, fields }
    })
  }
}

async function loadAgentFiles(m: OrgModel) {
  for (const path of await listFiles(m.repo, ".opencode/agents", ".md")) {
    const id = idFromPath(path, ".opencode/agents", ".md")
    await guard(m, path, async () => {
      const { data } = splitFrontmatter(await readFile(join(m.repo, path), "utf8"))
      const workerSep = id.indexOf("--")
      if (workerSep >= 0) {
        // Hidden worker, e.g. "growth/chief--deep": belongs to its parent agent.
        const parent = id.slice(0, workerSep)
        getOrCreate(m, parent).workers.push(id)
        return
      }
      const rec = getOrCreate(m, id)
      rec.file = {
        path,
        description: str(data.description) ?? "",
        mode: str(data.mode) ?? "primary",
        model: str(data.model),
        hidden: bool(data.hidden),
      }
    })
  }
}

// An agent known from only one side is an error row, not a crash.
function reconcileAgents(m: OrgModel) {
  for (const rec of m.agents.values()) {
    rec.workers.sort()
    if (!rec.file && rec.org) {
      m.errors.push({ path: rec.org.path, message: "org record has no agent file in .opencode/agents" })
    }
    if (rec.file && !rec.org) {
      m.errors.push({ path: rec.file.path, message: "agent file has no org record in org/agents" })
    }
  }
}

function getOrCreate(m: OrgModel, id: string): AgentRec {
  let rec = m.agents.get(id)
  if (!rec) {
    rec = { id, workers: [] }
    m.agents.set(id, rec)
  }
  return rec
}

async function guard(m: OrgModel, path: string, fn: () => Promise<void>) {
  try {
    await fn()
  } catch (err) {
    m.errors.push({ path, message: err instanceof Error ? err.message : String(err) })
  }
}

// Lists files under a directory with the given extension, repo-relative and sorted.
// A missing directory is an empty list, not an error.
async function listFiles(repo: string, dir: string, ext: string): Promise<string[]> {
  const out: string[] = []
  async function walk(abs: string) {
    let entries
    try {
      entries = await readdir(abs, { withFileTypes: true })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return
      throw err
    }
    for (const e of entries) {
      const p = join(abs, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.isFile() && e.name.endsWith(ext)) out.push(relative(repo, p).split(sep).join("/"))
    }
  }
  await walk(join(repo, dir))
  return out.sort()
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory()
  } catch {
    return false
  }
}

// "org/agents/growth/chief.yaml" under "org/agents" -> "growth/chief"
function idFromPath(path: string, dir: string, ext: string): string {
  return path.slice(dir.length + 1, -ext.length)
}
