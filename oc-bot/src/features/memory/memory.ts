// Memory and logs (feature: memory). Read-only: nothing here writes to disk.
// Memory: memory/agents/<slug>/INDEX.md. Logs: logs/YYYY/MM/<date>-<agent>-<slug>.md.
// A missing folder is an empty state, never an error.
import { open, readFile, readdir, realpath, stat, type FileHandle } from "node:fs/promises"
import { basename, isAbsolute, join, posix, relative, resolve, sep } from "node:path"
import type { LogBody, LogEntry, LogList, MemoryIndex } from "../../model.ts"
import { splitFrontmatter, str, type Fields } from "../../org/parse.ts"
import type { FeatureDeps } from "../deps.ts"
import { FeatureError } from "../errors.ts"

const INDEX_CAP = 2000 // characters: INDEX.md is at most 2000 characters
const LOG_BODY_CAP = 8000 // characters
const LOG_LIST_CAP = 10
const HEAD_BYTES = 4096
const HEAD_LINES = 20
const FRONTMATTER = /^﻿?---\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/

export async function memoryIndex(deps: FeatureDeps, agentID: string): Promise<MemoryIndex> {
  const slug = safeSlug(agentID)
  if (!slug) throw new FeatureError("not_found", `Agent id "${agentID}" has no memory folder`, { id: agentID })
  const folder = posix.join("memory/agents", slug)
  const root = rootOf(deps)
  const empty: MemoryIndex = { agentID, folder, exists: false, text: "", truncated: false, bytes: 0 }
  if (!root) return empty

  const agentsRoot = join(root, "memory/agents")
  const dir = join(root, folder)
  if (!within(agentsRoot, dir) || !(await isDirInside(root, dir))) return empty

  const raw = await readInside(root, join(dir, "INDEX.md"))
  if (!raw) return { agentID, folder, exists: true, text: "", truncated: false, bytes: 0 }
  const capped = capChars(raw.toString("utf8"), INDEX_CAP)
  return { agentID, folder, exists: true, text: capped.text, truncated: capped.truncated, bytes: raw.byteLength }
}

export async function logsRecent(deps: FeatureDeps, agentID: string): Promise<LogList> {
  const root = rootOf(deps)
  if (!root) return { items: [] }
  const slug = slugOf(agentID)

  const found: LogEntry[] = []
  for (const abs of await listLogFiles(join(root, "logs"))) {
    const stem = basename(abs, ".md")
    const data = await headFields(abs)
    const owned = [data.agent, data.owner].some((v) => str(v) === agentID)
    if (!owned && !nameMentions(stem, slug)) continue
    found.push({
      path: relative(root, abs).split(sep).join("/"),
      title: str(data.title) ?? stem,
      date: dateOf(data.date) ?? dateOf(stem),
    })
  }
  found.sort(newestFirst)
  return { items: found.slice(0, LOG_LIST_CAP) }
}

export async function logsRead(deps: FeatureDeps, input: string): Promise<LogBody> {
  const rel = logPath(input)
  if (!rel) {
    throw new FeatureError("outside_logs", `Only markdown files under logs/ can be read: "${input}"`, { path: input })
  }
  const root = rootOf(deps)
  const notFound = () => new FeatureError("not_found", `No log at "${rel}"`, { path: input })
  if (!root) throw notFound()

  const logsRoot = resolve(root, "logs")
  const abs = resolve(root, rel)
  const outside = () => new FeatureError("outside_logs", `"${input}" is outside logs/`, { path: input })
  if (!within(logsRoot, abs)) throw outside()

  const place = await locate(logsRoot, abs)
  if (place.kind === "outside") throw outside()
  if (place.kind === "missing") throw notFound()

  const raw = await readInside(logsRoot, abs)
  if (!raw) throw notFound()
  const capped = capChars(stripFrontmatter(raw.toString("utf8")), LOG_BODY_CAP)
  return { path: rel, text: capped.text, truncated: capped.truncated }
}

// ---- paths ----

function rootOf(deps: FeatureDeps): string | null {
  return deps.repo ? resolve(deps.repo) : null
}

// The folder name for an agent id ("growth/chief" -> "chief"). Null when the id
// could leave memory/agents.
function safeSlug(agentID: string): string | null {
  if (agentID.includes("..") || agentID.includes("\\") || agentID.includes("\0")) return null
  const slug = agentID.split("/").pop() ?? ""
  return slug === "" || slug === "." ? null : slug
}

function slugOf(agentID: string): string {
  return agentID.split("/").pop() ?? agentID
}

// A logs/ path from the caller, normalized, or null when it is not a markdown file under logs/.
function logPath(input: unknown): string | null {
  if (typeof input !== "string" || input === "" || isAbsolute(input)) return null
  if (input.includes("\\") || input.includes("\0")) return null
  const norm = posix.normalize(input)
  return norm.startsWith("logs/") && norm.endsWith(".md") ? norm : null
}

function within(root: string, abs: string): boolean {
  const rel = relative(root, abs)
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel))
}

type Place = { kind: "inside"; real: string } | { kind: "outside" } | { kind: "missing" }

// Where a path really is, following symlinks. Anything unreadable counts as missing.
async function locate(root: string, abs: string): Promise<Place> {
  try {
    const realRoot = await realpath(root)
    const real = await realpath(abs)
    return within(realRoot, real) ? { kind: "inside", real } : { kind: "outside" }
  } catch {
    return { kind: "missing" }
  }
}

async function isDirInside(root: string, abs: string): Promise<boolean> {
  const place = await locate(root, abs)
  if (place.kind !== "inside") return false
  try {
    return (await stat(place.real)).isDirectory()
  } catch {
    return false
  }
}

// File contents when the path is a regular file inside the root; otherwise null.
async function readInside(root: string, abs: string): Promise<Buffer | null> {
  const place = await locate(root, abs)
  if (place.kind !== "inside") return null
  try {
    if (!(await stat(place.real)).isFile()) return null
    return await readFile(place.real)
  } catch {
    return null
  }
}

// ---- logs ----

// Markdown files under a directory, absolute and sorted. A missing or unreadable
// directory is an empty list.
async function listLogFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (d: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = join(d, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.isFile() && e.name.endsWith(".md")) out.push(p)
    }
  }
  await walk(dir)
  return out.sort()
}

// Frontmatter of a log, read from its first lines only. Empty when there is none.
async function headFields(abs: string): Promise<Fields> {
  try {
    return splitFrontmatter(await readHead(abs)).data
  } catch {
    return {}
  }
}

async function readHead(abs: string): Promise<string> {
  let file: FileHandle | undefined
  try {
    file = await open(abs, "r")
    const buf = Buffer.alloc(HEAD_BYTES)
    const { bytesRead } = await file.read(buf, 0, HEAD_BYTES, 0)
    return buf.toString("utf8", 0, bytesRead).split(/\r?\n/).slice(0, HEAD_LINES).join("\n")
  } catch {
    return ""
  } finally {
    await file?.close().catch(() => undefined)
  }
}

// Matches the agent slug as a whole segment of the file name, so slug "p" does not
// match "pricing". Names look like "2026-11-04-chief-ci-gate".
function nameMentions(stem: string, slug: string): boolean {
  if (!slug) return false
  return `-${stem}-`.includes(`-${slug}-`)
}

// "YYYY-MM-DD" from a frontmatter value or a leading date; null otherwise.
function dateOf(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10)
  if (typeof v === "string") {
    const m = /^\d{4}-\d{2}-\d{2}/.exec(v.trim())
    return m ? m[0] : null
  }
  return null
}

// Newest first; entries without a date go last.
function newestFirst(a: LogEntry, b: LogEntry): number {
  const da = a.date ?? ""
  const db = b.date ?? ""
  if (da !== db) return da < db ? 1 : -1
  if (a.path === b.path) return 0
  return a.path < b.path ? 1 : -1
}

// ---- text ----

function stripFrontmatter(text: string): string {
  return text.replace(FRONTMATTER, "").replace(/^\r?\n/, "")
}

function capChars(text: string, cap: number): { text: string; truncated: boolean } {
  if (text.length <= cap) return { text, truncated: false }
  const chars = Array.from(text)
  if (chars.length <= cap) return { text, truncated: false }
  return { text: chars.slice(0, cap).join(""), truncated: true }
}
