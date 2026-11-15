// Agenda of scheduled work. Reads schedules/**/*.md in the agents repository and never writes.
// File format: skills/docs/opencode/09-schedules.md (frontmatter; body after it is the prompt).
//
// Choices, kept here so the view and the tests agree:
// - A file that fails to parse, or has no valid kind or agent, is a problem. It is not an
//   item. Every other file still loads. A missing schedules/ folder is an empty agenda.
// - nextRun is computed only for:
//   - cron: five fields (minute hour day-of-month month day-of-week). Supports *, lists (1,3),
//     ranges (1-5), and steps (*/15, 1-10/2). Day-of-week 7 is Sunday. Names (mon, jan) and
//     macros (@daily) are not supported and give null. When both day fields are restricted,
//     a day matches if either one does (standard cron). Otherwise both must match.
//   - every: now + the interval (s, m, h, d, w). This is an estimate, not a schedule.
//   - at: the value, when it is in the future. Without an explicit offset it is read in the
//     schedule's zone.
//   - in, event, and missing timing: null.
// - Zone: cron and at use the schedule's tz when Intl accepts it. Otherwise (no tz, or an
//   unknown zone) they use UTC, silently. The item's tz field keeps the value as written.
// - Paused and draft files (lifecycle: draft) never get nextRun. A draft is reported with
//   lifecycle "draft" and paused true.
// - lastOutcome is "never" for every item. Run logs are not read in this version.
// - zone is the operator's zone from Intl. The view shows times in it.
import { readdir, readFile } from "node:fs/promises"
import { basename, join, relative, sep } from "node:path"
import type { Agenda, FileError, ScheduleItem } from "../../model.ts"
import { bool, splitFrontmatter, str, type Fields } from "../../org/parse.ts"
import type { FeatureDeps } from "../deps.ts"

const KINDS = ["recurring", "oneshot", "event"] as const

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
// Cron search horizon, in hours. A rule with no match in this range (for example Feb 30)
// gives null. Rules that match only on a leap-day weekday can need more, and get null too.
const SEARCH_HOURS = 400 * 24

const UNIT_MS: Record<string, number> = {
  s: 1_000,
  m: MINUTE_MS,
  h: HOUR_MS,
  d: 24 * HOUR_MS,
  w: 7 * 24 * HOUR_MS,
}

export async function agenda(deps: FeatureDeps): Promise<Agenda> {
  return scanAgenda(deps.repo, new Date())
}

// The work behind agenda(), with the clock and the repo passed in (tests use it directly).
export async function scanAgenda(repo: string, now: Date): Promise<Agenda> {
  const problems: FileError[] = []
  const items: ScheduleItem[] = []

  if (repo) {
    const files = await findScheduleFiles(repo, join(repo, "schedules"), problems)
    for (const abs of files) {
      const path = relPath(repo, abs)
      let src: string
      try {
        src = await readFile(abs, "utf8")
      } catch (err) {
        problems.push({ path, message: errorMessage(err) })
        continue
      }
      const parsed = parseSchedule(src, path, now)
      if ("error" in parsed) problems.push({ path, message: parsed.error })
      else items.push(parsed.item)
    }
  }

  items.sort(compareItems)
  problems.sort((a, b) => a.path.localeCompare(b.path))
  return { items, problems, zone: operatorZone(), loadedAt: now.toISOString() }
}

// ---- files ----

async function findScheduleFiles(repo: string, root: string, problems: FileError[]): Promise<string[]> {
  const found: string[] = []

  const visit = async (folder: string): Promise<void> => {
    const listed = await readdir(folder, { withFileTypes: true }).then(
      (entries) => ({ entries }),
      (err: unknown) => ({ err }),
    )
    if ("err" in listed) {
      // No schedules/ folder yet: an empty agenda, not an error.
      if (folder === root && errorCode(listed.err) === "ENOENT") return
      problems.push({ path: relPath(repo, folder), message: errorMessage(listed.err) })
      return
    }
    const entries = [...listed.entries].sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue
      const abs = join(folder, entry.name)
      if (entry.isDirectory()) await visit(abs)
      else if (entry.isFile() && entry.name.endsWith(".md")) found.push(abs)
    }
  }

  await visit(root)
  return found
}

type Parsed = { item: ScheduleItem } | { error: string }

function parseSchedule(src: string, path: string, now: Date): Parsed {
  let data: Fields
  try {
    data = splitFrontmatter(src).data
  } catch (err) {
    return { error: errorMessage(err) }
  }

  const kindText = str(data.kind)
  if (kindText === null) return { error: 'missing "kind" (recurring, oneshot or event)' }
  if (!(KINDS as readonly string[]).includes(kindText)) {
    return { error: `unknown kind "${kindText}" (recurring, oneshot or event)` }
  }
  const kind = kindText as (typeof KINDS)[number]

  const agentID = str(data.agent)
  if (agentID === null) return { error: 'missing "agent"' }

  const key = basename(path, ".md")
  const title = str(data.title) ?? key.replace(/-/g, " ")
  const tz = str(data.tz)
  const draft = str(data.lifecycle) === "draft"
  const paused = bool(data.paused)
  // Paused and draft schedules do not run, so they have no next run.
  const noRun = paused || draft

  const timing = readTiming(data, tz, now)
  return {
    item: {
      id: path.replace(/\.md$/, ""),
      agentID,
      title,
      kind,
      when: timing.when,
      tz,
      paused: paused || draft,
      lifecycle: draft ? "draft" : "live",
      lastOutcome: "never",
      nextRun: noRun ? null : timing.nextRun,
      path,
    },
  }
}

interface Timing {
  when: string | null
  nextRun: string | null
}

function readTiming(data: Fields, tz: string | null, now: Date): Timing {
  const zone = validZone(tz) ?? "UTC"
  const cron = scalar(data.cron)
  if (cron !== null) return { when: cron, nextRun: nextCron(cron, zone, now) }
  const every = scalar(data.every)
  if (every !== null) return { when: `every ${every}`, nextRun: nextEvery(every, now) }
  const at = scalar(data.at)
  if (at !== null) return { when: at, nextRun: nextAt(at, zone, now) }
  const inValue = scalar(data.in)
  if (inValue !== null) return { when: `in ${inValue}`, nextRun: null }
  return { when: null, nextRun: null }
}

function scalar(v: unknown): string | null {
  if (v instanceof Date) return v.toISOString()
  if (typeof v === "string") return str(v)
  if (typeof v === "number") return String(v)
  return null
}

// ---- next run: every, at ----

export function nextEvery(text: string, now: Date): string | null {
  const m = /^(\d+)\s*(s|m|h|d|w)$/i.exec(text.trim())
  if (!m) return null
  const amount = Number(m[1])
  const unit = UNIT_MS[m[2].toLowerCase()]
  if (amount <= 0 || unit === undefined) return null
  return new Date(now.getTime() + amount * unit).toISOString()
}

export function nextAt(text: string, zone: string, now: Date): string | null {
  const local = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text.trim())
  let instant: number
  if (local) {
    instant = zonedToInstant(
      Number(local[1]),
      Number(local[2]),
      Number(local[3]),
      Number(local[4]),
      Number(local[5]),
      Number(local[6] ?? 0),
      zone,
    )
  } else {
    instant = Date.parse(text.trim())
    if (Number.isNaN(instant)) return null
  }
  return instant > now.getTime() ? new Date(instant).toISOString() : null
}

// ---- next run: cron ----

interface CronField {
  values: Set<number>
  // The field starts with "*". Matters for the day-of-month / day-of-week rule.
  star: boolean
}

interface Cron {
  minute: CronField
  hour: CronField
  dayOfMonth: CronField
  month: CronField
  dayOfWeek: CronField
}

export function parseCron(expr: string): Cron | null {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) return null
  const [m, h, dom, mon, dow] = parts
  const minute = parseField(m, 0, 59)
  const hour = parseField(h, 0, 23)
  const dayOfMonth = parseField(dom, 1, 31)
  const month = parseField(mon, 1, 12)
  const dayOfWeek = parseField(dow, 0, 7)
  if (!minute || !hour || !dayOfMonth || !month || !dayOfWeek) return null
  // 7 is Sunday too.
  const weekdays = new Set([...dayOfWeek.values].map((v) => (v === 7 ? 0 : v)))
  return { minute, hour, dayOfMonth, month, dayOfWeek: { values: weekdays, star: dayOfWeek.star } }
}

function parseField(text: string, min: number, max: number): CronField | null {
  const values = new Set<number>()
  for (const item of text.split(",")) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(item)
    if (!m) return null
    const step = m[2] === undefined ? 1 : Number(m[2])
    if (step < 1) return null

    let lo: number
    let hi: number
    if (m[1] === "*") {
      lo = min
      hi = max
    } else if (m[1].includes("-")) {
      const [a, b] = m[1].split("-").map(Number)
      lo = a
      hi = b
    } else {
      lo = Number(m[1])
      // "5/15" means from 5 up to the maximum, every 15.
      hi = m[2] === undefined ? lo : max
    }
    if (lo < min || hi > max || lo > hi) return null
    for (let v = lo; v <= hi; v += step) values.add(v)
  }
  return { values, star: text.startsWith("*") }
}

export function nextCron(expr: string, zone: string, now: Date): string | null {
  const cron = parseCron(expr)
  if (!cron) return null

  // Scan from the next whole minute. Each hour window is checked at its first and last
  // minute for the day rule (the local date can change inside the window); only windows
  // that can hold a matching day are scanned minute by minute.
  const start = Math.ceil(now.getTime() / MINUTE_MS) * MINUTE_MS
  for (let h = 0; h < SEARCH_HOURS; h++) {
    const windowStart = start + h * HOUR_MS
    const dayAtStart = dayMatches(cron, wallClock(windowStart, zone))
    const dayAtEnd = dayMatches(cron, wallClock(windowStart + 59 * MINUTE_MS, zone))
    if (!dayAtStart && !dayAtEnd) continue
    for (let m = 0; m < 60; m++) {
      const t = windowStart + m * MINUTE_MS
      const w = wallClock(t, zone)
      if (cron.minute.values.has(w.minute) && cron.hour.values.has(w.hour) && dayMatches(cron, w)) {
        return new Date(t).toISOString()
      }
    }
  }
  return null
}

function dayMatches(cron: Cron, w: Wall): boolean {
  if (!cron.month.values.has(w.month)) return false
  const domOk = cron.dayOfMonth.values.has(w.day)
  const dowOk = cron.dayOfWeek.values.has(w.weekday)
  // Standard cron: when both day fields are restricted, either one may match.
  if (cron.dayOfMonth.star || cron.dayOfWeek.star) return domOk && dowOk
  return domOk || dowOk
}

// ---- zones ----

interface Wall {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  weekday: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()

// Wall-clock fields of an instant in a zone. "UTC" needs no Intl.
function wallClock(instant: number, zone: string): Wall {
  if (zone === "UTC") {
    const d = new Date(instant)
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
      weekday: d.getUTCDay(),
    }
  }
  let formatter = formatters.get(zone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
    formatters.set(zone, formatter)
  }
  const got: Record<string, number> = {}
  for (const part of formatter.formatToParts(instant)) {
    if (part.type !== "literal") got[part.type] = Number(part.value)
  }
  const weekday = new Date(Date.UTC(got.year, got.month - 1, got.day)).getUTCDay()
  return {
    year: got.year,
    month: got.month,
    day: got.day,
    hour: got.hour,
    minute: got.minute,
    second: got.second,
    weekday,
  }
}

// Instant of a wall-clock time in a zone. Two passes handle the offset change at DST edges.
function zonedToInstant(y: number, mo: number, d: number, h: number, mi: number, s: number, zone: string): number {
  const wall = Date.UTC(y, mo - 1, d, h, mi, s)
  const offsetAt = (instant: number): number => {
    const w = wallClock(instant, zone)
    const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
    return asUtc - Math.floor(instant / 1000) * 1000
  }
  const guess = wall - offsetAt(wall)
  return wall - offsetAt(guess)
}

// The zone as written, when Intl accepts it. Null otherwise.
function validZone(tz: string | null): string | null {
  if (tz === null) return null
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz })
    return tz
  } catch {
    return null
  }
}

function operatorZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
}

// ---- ordering ----

// Items with a next run come first, earliest first. Then the rest, by id.
function compareItems(a: ScheduleItem, b: ScheduleItem): number {
  if (a.nextRun !== null && b.nextRun !== null) {
    const diff = Date.parse(a.nextRun) - Date.parse(b.nextRun)
    if (diff !== 0) return diff
    return a.id.localeCompare(b.id)
  }
  if (a.nextRun !== null) return -1
  if (b.nextRun !== null) return 1
  return a.id.localeCompare(b.id)
}

// ---- helpers ----

function relPath(repo: string, abs: string): string {
  return relative(repo, abs).split(sep).join("/")
}

function errorCode(err: unknown): string | undefined {
  return err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : undefined
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
