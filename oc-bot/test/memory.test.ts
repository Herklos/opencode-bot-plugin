import { test, after } from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, mkdir, writeFile, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { logsRead, logsRecent, memoryIndex } from "../src/features/memory/memory.ts"
import { FeatureError } from "../src/features/errors.ts"
import type { FeatureDeps } from "../src/features/deps.ts"

const roots: string[] = []
after(async () => {
  await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })))
})

type Files = Record<string, string>

async function makeRepo(files: Files): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "oc-bot-memory-"))
  roots.push(root)
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(root, rel)
    await mkdir(join(abs, ".."), { recursive: true })
    await writeFile(abs, body)
  }
  return root
}

// Only `repo` is used by the memory feature; the org and plugin context are not.
function deps(repo: string): FeatureDeps {
  return {
    repo,
    org: async () => {
      throw new Error("the memory feature does not read the org")
    },
    ctx: {},
  } as unknown as FeatureDeps
}

function isFeatureError(type: string) {
  return (err: unknown) => err instanceof FeatureError && err.type === type
}

// ---- memory index ----

test("a missing memory folder is an empty state, not an error", async () => {
  const repo = await makeRepo({})
  const idx = await memoryIndex(deps(repo), "growth/chief")
  assert.deepEqual(idx, {
    agentID: "growth/chief",
    folder: "memory/agents/chief",
    exists: false,
    text: "",
    truncated: false,
    bytes: 0,
  })
})

test("a folder without INDEX.md exists, with empty text", async () => {
  const repo = await makeRepo({ "memory/agents/chief/facts/a.md": "x" })
  const idx = await memoryIndex(deps(repo), "growth/chief")
  assert.equal(idx.exists, true)
  assert.equal(idx.text, "")
  assert.equal(idx.truncated, false)
  assert.equal(idx.bytes, 0)
})

test("INDEX.md under the cap is returned whole", async () => {
  const repo = await makeRepo({ "memory/agents/chief/INDEX.md": "# index\n" })
  const idx = await memoryIndex(deps(repo), "growth/chief")
  assert.equal(idx.exists, true)
  assert.equal(idx.text, "# index\n")
  assert.equal(idx.truncated, false)
  assert.equal(idx.bytes, 8)
})

test("INDEX.md over 2000 characters is capped and flagged", async () => {
  const repo = await makeRepo({ "memory/agents/chief/INDEX.md": "a".repeat(2500) })
  const idx = await memoryIndex(deps(repo), "growth/chief")
  assert.equal(idx.text.length, 2000)
  assert.equal(idx.truncated, true)
  assert.equal(idx.bytes, 2500)
})

test("the cap counts characters, not bytes", async () => {
  const repo = await makeRepo({ "memory/agents/chief/INDEX.md": "é".repeat(2500) })
  const idx = await memoryIndex(deps(repo), "growth/chief")
  assert.equal(Array.from(idx.text).length, 2000)
  assert.equal(idx.truncated, true)
  assert.equal(idx.bytes, 5000)
})

test("agent ids that can leave memory/agents are refused", async () => {
  const repo = await makeRepo({ "memory/agents/x/INDEX.md": "x", "secret.md": "s" })
  for (const id of ["../secret", "growth/../../x", "..", "a/.."]) {
    await assert.rejects(memoryIndex(deps(repo), id), isFeatureError("not_found"), id)
  }
})

test("a memory folder that is a symlink outside the repo is not read", async () => {
  const repo = await makeRepo({})
  const outside = await makeRepo({ "INDEX.md": "outside text" })
  await mkdir(join(repo, "memory/agents"), { recursive: true })
  await symlink(outside, join(repo, "memory/agents/evil"))
  const idx = await memoryIndex(deps(repo), "x/evil")
  assert.equal(idx.exists, false)
  assert.equal(idx.text, "")
})

// ---- recent logs ----

test("a missing logs folder gives an empty list", async () => {
  const repo = await makeRepo({})
  assert.deepEqual(await logsRecent(deps(repo), "growth/chief"), { items: [] })
})

test("logs are filtered by frontmatter agent/owner or a whole-segment name match", async () => {
  const repo = await makeRepo({
    "logs/2026/11/2026-11-04-chief-ci-gate.md": "---\nagent: growth/chief\ntitle: CI gate\ndate: 2026-11-04\n---\nBody",
    "logs/2026/11/2026-11-05-other-thing.md": "---\nagent: other/bot\n---\nBody",
    "logs/2026/11/2026-11-06-chief-notes.md": "Plain body, no frontmatter.",
    "logs/2026/11/2026-11-07-owner-log.md": "---\nowner: growth/chief\n---\nBody",
    "logs/2026/11/2026-11-08-chiefly-x.md": "---\nagent: growth/chiefly\n---\nBody",
    "logs/2026/11/notes.txt": "not markdown",
    "logs/2026/10/2026-10-01-chief-old.md": "Body",
  })
  const list = await logsRecent(deps(repo), "growth/chief")
  assert.deepEqual(
    list.items.map((i) => i.path),
    [
      "logs/2026/11/2026-11-07-owner-log.md",
      "logs/2026/11/2026-11-06-chief-notes.md",
      "logs/2026/11/2026-11-04-chief-ci-gate.md",
      "logs/2026/10/2026-10-01-chief-old.md",
    ],
  )
})

test("titles come from frontmatter, else the file name; dates from frontmatter, else the name", async () => {
  const repo = await makeRepo({
    "logs/2026/11/2026-11-04-chief-ci-gate.md": "---\nagent: growth/chief\ntitle: CI gate\ndate: 2026-11-02\n---\nBody",
    "logs/2026/11/2026-11-06-chief-notes.md": "No frontmatter.",
  })
  const { items } = await logsRecent(deps(repo), "growth/chief")
  assert.deepEqual(items, [
    { path: "logs/2026/11/2026-11-06-chief-notes.md", title: "2026-11-06-chief-notes", date: "2026-11-06" },
    { path: "logs/2026/11/2026-11-04-chief-ci-gate.md", title: "CI gate", date: "2026-11-02" },
  ])
})

test("the slug matches a whole name segment, so slug p does not match pricing", async () => {
  const repo = await makeRepo({
    "logs/2026/11/2026-11-02-pricing-review.md": "Body",
    "logs/2026/11/2026-11-03-p-note.md": "Body",
  })
  const { items } = await logsRecent(deps(repo), "p")
  assert.deepEqual(
    items.map((i) => i.path),
    ["logs/2026/11/2026-11-03-p-note.md"],
  )
})

test("logs without a date sort last", async () => {
  const repo = await makeRepo({
    "logs/2026/11/chief-undated.md": "Body",
    "logs/2026/11/2026-11-01-chief-dated.md": "Body",
  })
  const { items } = await logsRecent(deps(repo), "growth/chief")
  assert.deepEqual(
    items.map((i) => i.path),
    ["logs/2026/11/2026-11-01-chief-dated.md", "logs/2026/11/chief-undated.md"],
  )
  assert.equal(items[1].date, null)
})

test("the newest log comes first, using the frontmatter date when present", async () => {
  const repo = await makeRepo({
    "logs/2026/11/2026-11-01-chief-a.md": "---\nagent: growth/chief\ndate: 2026-11-09\n---\nBody",
    "logs/2026/11/2026-11-05-chief-b.md": "Body",
    "logs/2026/10/2026-10-20-chief-c.md": "Body",
  })
  const { items } = await logsRecent(deps(repo), "growth/chief")
  assert.deepEqual(
    items.map((i) => i.date),
    ["2026-11-09", "2026-11-05", "2026-10-20"],
  )
})

test("the list holds the 10 newest logs", async () => {
  const files: Files = {}
  for (let day = 1; day <= 12; day++) {
    const name = `2026-11-${String(day).padStart(2, "0")}-chief-run.md`
    files[`logs/2026/11/${name}`] = "Body"
  }
  const repo = await makeRepo(files)
  const { items } = await logsRecent(deps(repo), "growth/chief")
  assert.equal(items.length, 10)
  assert.equal(items[0].path, "logs/2026/11/2026-11-12-chief-run.md")
  assert.equal(items[9].path, "logs/2026/11/2026-11-03-chief-run.md")
})

// ---- log body ----

test("logsRead refuses paths outside logs/", async () => {
  const repo = await makeRepo({
    "secret.md": "s",
    "logs/2026/11/a.md": "ok",
    "logs/a.txt": "text",
    "memory/agents/x/INDEX.md": "m",
  })
  const bad = [
    "../secret.md",
    "logs/../secret.md",
    "logs/../../secret.md",
    "/etc/passwd.md",
    "memory/agents/x/INDEX.md",
    "logs/a.txt",
    "logs\\..\\secret.md",
    "",
  ]
  for (const p of bad) {
    await assert.rejects(logsRead(deps(repo), p), isFeatureError("outside_logs"), p)
  }
})

test("a log symlink that points outside logs/ is refused", async () => {
  const repo = await makeRepo({ "logs/2026/11/x.md": "ok" })
  const outside = await makeRepo({ "leak.md": "secret" })
  await symlink(join(outside, "leak.md"), join(repo, "logs/2026/11/leak.md"))
  await assert.rejects(logsRead(deps(repo), "logs/2026/11/leak.md"), isFeatureError("outside_logs"))
})

test("a missing log is not_found, with or without a logs folder", async () => {
  const empty = await makeRepo({})
  await assert.rejects(logsRead(deps(empty), "logs/2026/11/missing.md"), isFeatureError("not_found"))

  const repo = await makeRepo({ "logs/2026/11/a.md": "ok" })
  await assert.rejects(logsRead(deps(repo), "logs/2026/11/missing.md"), isFeatureError("not_found"))
})

test("logsRead returns the body without frontmatter, capped at 8000 characters", async () => {
  const body = "b".repeat(9000)
  const repo = await makeRepo({
    "logs/2026/11/2026-11-01-chief-big.md": `---\nagent: growth/chief\ntitle: Big\n---\n${body}`,
  })
  const r = await logsRead(deps(repo), "logs/2026/11/2026-11-01-chief-big.md")
  assert.equal(r.path, "logs/2026/11/2026-11-01-chief-big.md")
  assert.equal(r.text.length, 8000)
  assert.equal(r.truncated, true)
  assert.ok(!r.text.includes("title:"))
})

test("a short log returns its body whole, with no frontmatter", async () => {
  const repo = await makeRepo({
    "logs/2026/11/2026-11-01-chief-short.md": "---\nagent: growth/chief\n---\nHello\nWorld\n",
  })
  const r = await logsRead(deps(repo), "logs/2026/11/2026-11-01-chief-short.md")
  assert.equal(r.text, "Hello\nWorld\n")
  assert.equal(r.truncated, false)
})
