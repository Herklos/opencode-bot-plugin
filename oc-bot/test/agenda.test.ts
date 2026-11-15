import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { nextAt, nextCron, nextEvery, scanAgenda } from "../src/features/agenda/agenda.ts"

// 2026-11-15 is a Sunday.
const SUNDAY_MORNING = new Date("2026-11-15T10:07:00Z")

type Files = Record<string, string>

async function makeRepo(files: Files): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "oc-bot-agenda-"))
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(root, rel)
    await mkdir(join(abs, ".."), { recursive: true })
    await writeFile(abs, body)
  }
  return root
}

function schedule(fields: Record<string, string>, prompt = "Do the thing."): string {
  const lines = Object.entries(fields).map(([k, v]) => `${k}: ${v}`)
  return `---\n${lines.join("\n")}\n---\n## Prompt\n${prompt}\n`
}

const cleanup: string[] = []
async function repo(files: Files): Promise<string> {
  const root = await makeRepo(files)
  cleanup.push(root)
  return root
}

test.after(async () => {
  for (const root of cleanup) await rm(root, { recursive: true, force: true })
})

test("missing schedules folder gives an empty agenda with no problems", async () => {
  const root = await repo({ "AGENTS.md": "# agents\n" })
  const result = await scanAgenda(root, SUNDAY_MORNING)
  assert.deepEqual(result.items, [])
  assert.deepEqual(result.problems, [])
  assert.ok(result.zone.length > 0)
  assert.equal(result.loadedAt, SUNDAY_MORNING.toISOString())
})

test("an empty repo path gives an empty agenda", async () => {
  const result = await scanAgenda("", SUNDAY_MORNING)
  assert.deepEqual(result.items, [])
  assert.deepEqual(result.problems, [])
})

test("a broken file becomes a problem and the others still load", async () => {
  const root = await repo({
    "schedules/household/memory-keeper/daily.md": schedule({
      agent: "household/memory-keeper",
      kind: "recurring",
      cron: '"0 5 * * *"',
      lifecycle: "live",
    }),
    "schedules/household/memory-keeper/broken-yaml.md": "---\nagent: [unclosed\n---\n## Prompt\nx\n",
    "schedules/household/memory-keeper/no-frontmatter.md": "just text\n",
    "schedules/p/no-kind.md": schedule({ agent: "p", cron: '"0 5 * * *"' }),
    "schedules/p/bad-kind.md": schedule({ agent: "p", kind: "weekly", cron: '"0 5 * * *"' }),
    "schedules/p/no-agent.md": schedule({ kind: "recurring", cron: '"0 5 * * *"' }),
  })
  const result = await scanAgenda(root, SUNDAY_MORNING)

  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].id, "schedules/household/memory-keeper/daily")
  assert.equal(result.items[0].agentID, "household/memory-keeper")

  const paths = result.problems.map((p) => p.path)
  assert.deepEqual(paths, [
    "schedules/household/memory-keeper/broken-yaml.md",
    "schedules/household/memory-keeper/no-frontmatter.md",
    "schedules/p/bad-kind.md",
    "schedules/p/no-agent.md",
    "schedules/p/no-kind.md",
  ])
  for (const problem of result.problems) assert.ok(problem.message.length > 0)
  assert.match(result.problems.find((p) => p.path.endsWith("no-kind.md"))!.message, /kind/)
  assert.match(result.problems.find((p) => p.path.endsWith("no-agent.md"))!.message, /agent/)
})

test("draft and paused schedules are shown as paused and get no next run", async () => {
  const root = await repo({
    "schedules/p/live.md": schedule({ agent: "p", kind: "recurring", cron: '"*/15 * * * *"', lifecycle: "live" }),
    "schedules/p/draft.md": schedule({ agent: "p", kind: "recurring", cron: '"*/15 * * * *"', lifecycle: "draft" }),
    "schedules/p/paused.md": schedule({ agent: "p", kind: "recurring", cron: '"*/15 * * * *"', paused: "true" }),
    "schedules/p/event.md": schedule({ agent: "p", kind: "event" }),
  })
  const result = await scanAgenda(root, SUNDAY_MORNING)
  const byId = new Map(result.items.map((i) => [i.id, i]))

  assert.equal(byId.get("schedules/p/live")?.paused, false)
  assert.notEqual(byId.get("schedules/p/live")?.nextRun, null)

  assert.equal(byId.get("schedules/p/draft")?.paused, true)
  assert.equal(byId.get("schedules/p/draft")?.nextRun, null)
  assert.equal(byId.get("schedules/p/paused")?.paused, true)
  assert.equal(byId.get("schedules/p/paused")?.nextRun, null)
  assert.equal(byId.get("schedules/p/event")?.nextRun, null)
  assert.equal(byId.get("schedules/p/event")?.when, null)

  // Scheduled items come before the rest.
  assert.equal(result.items[0].id, "schedules/p/live")
})

test("title falls back to the file name with dashes as spaces, and an explicit title wins", async () => {
  const root = await repo({
    "schedules/p/memory-keeper-daily.md": schedule({ agent: "p", kind: "recurring", cron: '"0 5 * * *"' }),
    "schedules/p/named.md": schedule({ agent: "p", kind: "recurring", cron: '"0 5 * * *"', title: '"Morning brief"' }),
  })
  const result = await scanAgenda(root, SUNDAY_MORNING)
  const byId = new Map(result.items.map((i) => [i.id, i]))
  assert.equal(byId.get("schedules/p/memory-keeper-daily")?.title, "memory keeper daily")
  assert.equal(byId.get("schedules/p/named")?.title, "Morning brief")
})

test("tz and when are read from the file", async () => {
  const root = await repo({
    "schedules/p/a.md": schedule({ agent: "p", kind: "recurring", cron: '"0 5 * * *"', tz: "Europe/Paris" }),
    "schedules/p/b.md": schedule({ agent: "p", kind: "recurring", every: "6h" }),
  })
  const result = await scanAgenda(root, SUNDAY_MORNING)
  const byId = new Map(result.items.map((i) => [i.id, i]))
  assert.equal(byId.get("schedules/p/a")?.tz, "Europe/Paris")
  assert.equal(byId.get("schedules/p/a")?.when, "0 5 * * *")
  assert.equal(byId.get("schedules/p/b")?.tz, null)
  assert.equal(byId.get("schedules/p/b")?.when, "every 6h")
})

test("cron every 15 minutes: next quarter hour", () => {
  assert.equal(nextCron("*/15 * * * *", "UTC", SUNDAY_MORNING), "2026-11-15T10:15:00.000Z")
  // Exactly on a quarter hour: that minute is the next run.
  assert.equal(nextCron("*/15 * * * *", "UTC", new Date("2026-11-15T10:15:00Z")), "2026-11-15T10:15:00.000Z")
})

test("cron daily 05:00 in UTC rolls to the next day", () => {
  assert.equal(nextCron("0 5 * * *", "UTC", SUNDAY_MORNING), "2026-11-16T05:00:00.000Z")
})

test("cron daily 05:00 in Europe/Paris is evaluated in that zone", () => {
  // Paris is UTC+1 in November, so 05:00 local is 04:00Z.
  assert.equal(nextCron("0 5 * * *", "Europe/Paris", SUNDAY_MORNING), "2026-11-16T04:00:00.000Z")
})

test("cron weekday-only 09:00 skips the Sunday", () => {
  assert.equal(nextCron("0 9 * * 1-5", "UTC", SUNDAY_MORNING), "2026-11-16T09:00:00.000Z")
})

test("cron day-of-week 7 means Sunday", () => {
  assert.equal(nextCron("0 9 * * 7", "UTC", new Date("2026-11-16T10:00:00Z")), "2026-11-22T09:00:00.000Z")
})

test("cron lists and step ranges", () => {
  // Hours 8 and 20. At 10:07 the 08:30 run has passed, so the next one is 20:30 the same day.
  assert.equal(nextCron("30 8,20 * * *", "UTC", SUNDAY_MORNING), "2026-11-15T20:30:00.000Z")
  // Hours 1, 4, 7, 10. At 10:07 the 10:00 run has passed, so the next one is 01:00 the next day.
  assert.equal(nextCron("0 1-10/3 * * *", "UTC", SUNDAY_MORNING), "2026-11-16T01:00:00.000Z")
})

test("invalid cron gives null", () => {
  assert.equal(nextCron("0 5 * *", "UTC", SUNDAY_MORNING), null)
  assert.equal(nextCron("61 * * * *", "UTC", SUNDAY_MORNING), null)
  assert.equal(nextCron("*/0 * * * *", "UTC", SUNDAY_MORNING), null)
  assert.equal(nextCron("@daily", "UTC", SUNDAY_MORNING), null)
  assert.equal(nextCron("0 5 30 2 *", "UTC", SUNDAY_MORNING), null)
})

test("an invalid cron in a file gives a null next run but keeps the item", async () => {
  const root = await repo({
    "schedules/p/bad.md": schedule({ agent: "p", kind: "recurring", cron: '"0 5 * *"' }),
  })
  const result = await scanAgenda(root, SUNDAY_MORNING)
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].nextRun, null)
  assert.equal(result.items[0].when, "0 5 * *")
  assert.deepEqual(result.problems, [])
})

test("an unknown tz keeps its text but computes in UTC", async () => {
  const root = await repo({
    "schedules/p/a.md": schedule({ agent: "p", kind: "recurring", cron: '"0 5 * * *"', tz: "Mars/Olympus" }),
  })
  const result = await scanAgenda(root, SUNDAY_MORNING)
  assert.equal(result.items[0].tz, "Mars/Olympus")
  assert.equal(result.items[0].nextRun, "2026-11-16T05:00:00.000Z")
  assert.deepEqual(result.problems, [])
})

test("every uses the interval from now", () => {
  assert.equal(nextEvery("6h", SUNDAY_MORNING), "2026-11-15T16:07:00.000Z")
  assert.equal(nextEvery("30m", SUNDAY_MORNING), "2026-11-15T10:37:00.000Z")
  assert.equal(nextEvery("soon", SUNDAY_MORNING), null)
  assert.equal(nextEvery("0h", SUNDAY_MORNING), null)
})

test("at in the past gives null, in the future gives the instant", () => {
  assert.equal(nextAt("2026-11-01T09:00:00Z", "UTC", SUNDAY_MORNING), null)
  assert.equal(nextAt("2026-12-01T09:00:00Z", "UTC", SUNDAY_MORNING), "2026-12-01T09:00:00.000Z")
  // Without an offset, the value is read in the schedule's zone.
  assert.equal(nextAt("2026-12-01T09:00", "Europe/Paris", SUNDAY_MORNING), "2026-12-01T08:00:00.000Z")
  assert.equal(nextAt("not a date", "UTC", SUNDAY_MORNING), null)
})

test("items are sorted by next run, then the ones with no next run by id", async () => {
  const root = await repo({
    "schedules/p/late.md": schedule({ agent: "p", kind: "recurring", cron: '"0 9 * * *"' }),
    "schedules/p/early.md": schedule({ agent: "p", kind: "recurring", cron: '"*/15 * * * *"' }),
    "schedules/p/no-run-b.md": schedule({ agent: "p", kind: "event" }),
    "schedules/p/no-run-a.md": schedule({ agent: "p", kind: "event" }),
    "schedules/p/paused-z.md": schedule({ agent: "p", kind: "recurring", cron: '"0 5 * * *"', paused: "true" }),
  })
  const result = await scanAgenda(root, SUNDAY_MORNING)
  assert.deepEqual(
    result.items.map((i) => i.id),
    [
      "schedules/p/early",
      "schedules/p/late",
      "schedules/p/no-run-a",
      "schedules/p/no-run-b",
      "schedules/p/paused-z",
    ],
  )
})

test("lastOutcome is never until run logs are read", async () => {
  const root = await repo({
    "schedules/p/a.md": schedule({ agent: "p", kind: "recurring", cron: '"0 5 * * *"' }),
  })
  const result = await scanAgenda(root, SUNDAY_MORNING)
  assert.equal(result.items[0].lastOutcome, "never")
})
