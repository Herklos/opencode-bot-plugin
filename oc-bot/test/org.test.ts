import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { loadOrg } from "../src/org/load.ts"
import { buildCard, buildHealth, buildTree } from "../src/org/tree.ts"

type Files = Record<string, string>

async function makeRepo(files: Files): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "oc-bot-org-"))
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(root, rel)
    await mkdir(join(abs, ".."), { recursive: true })
    await writeFile(abs, body)
  }
  return root
}

const BOARD_TEAM = `---
kind: HQ
name: Board HQ
chief: p
mission: "Coordinate."
---
Body.
`

const GROWTH_TEAM = `---
kind: HQ
name: Growth HQ
chief: growth/chief
mission: "Marketing and sales."
---
Body.
`

const MARKETING = `---
name: Marketing HQ
parent_team: org/teams/growth.md
---
`

const P_ORG = `id: p
name: "P – Primary"
role: Primary
team: Board HQ
subteam: null
reports_to: null
autonomy: propose
tool_profile: "Standard interactive"
harness_profile: "Local parent"
subagents: []
`

const CHIEF_ORG = `id: growth/chief
name: "Growth chief"
role: Chief
team: Growth HQ
subteam: null
reports_to: p
autonomy: change-with-gates
subagents:
  - growth/chief--deep
`

const SPEC_ORG = `id: growth/specialist-a
name: "Specialist A"
role: Publisher
team: Growth HQ
subteam: Marketing HQ
reports_to: growth/chief
autonomy: change-with-gates
`

const P_FILE = `---
description: "Front door."
mode: primary
model: mistral/zai-glm-5-3-flash
permissions: []
---

# Role
You are P.
`

const CHIEF_FILE = `---
description: "Chief of Growth."
mode: all
model: mistral/zai-glm-5-3-flash
---

# Role
Chief.
`

const SPEC_FILE = `---
description: "Publisher."
mode: all
model: mistral/zai-glm-5-3-flash
---
`

const WORKER_FILE = `---
description: "Growth chief worker"
mode: subagent
hidden: true
---
`

function baseFiles(): Files {
  return {
    "org/teams/board.md": BOARD_TEAM,
    "org/teams/growth.md": GROWTH_TEAM,
    "org/subteams/growth/marketing-hq.md": MARKETING,
    "org/agents/p.yaml": P_ORG,
    "org/agents/growth/chief.yaml": CHIEF_ORG,
    "org/agents/growth/specialist-a.yaml": SPEC_ORG,
    ".opencode/agents/p.md": P_FILE,
    ".opencode/agents/growth/chief.md": CHIEF_FILE,
    ".opencode/agents/growth/chief--deep.md": WORKER_FILE,
    ".opencode/agents/growth/specialist-a.md": SPEC_FILE,
  }
}

test("builds teams, subteams, agents and workers from the repo", async () => {
  const repo = await makeRepo(baseFiles())
  try {
    const m = await loadOrg(repo)
    assert.deepEqual(m.errors, [])
    const tree = buildTree(m)

    assert.deepEqual(
      tree.teams.map((t) => t.name),
      ["Board HQ", "Growth HQ"],
    )
    const growth = tree.teams.find((t) => t.name === "Growth HQ")!
    assert.equal(growth.chief, "growth/chief")
    assert.deepEqual(
      growth.agents.map((a) => [a.id, a.kind, a.workers]),
      [["growth/chief", "chief", 1]],
    )
    assert.equal(growth.subteams.length, 1)
    assert.equal(growth.subteams[0].name, "Marketing HQ")
    assert.deepEqual(
      growth.subteams[0].agents.map((a) => a.id),
      ["growth/specialist-a"],
    )
    const board = tree.teams.find((t) => t.name === "Board HQ")!
    assert.equal(board.agents[0].kind, "primary")
    assert.deepEqual(tree.unassigned, [])
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test("a malformed file becomes an error row and the rest still loads", async () => {
  const files = baseFiles()
  files["org/agents/growth/specialist-a.yaml"] = "id: [unclosed\n"
  const repo = await makeRepo(files)
  try {
    const m = await loadOrg(repo)
    const tree = buildTree(m)
    assert.equal(tree.errors.length, 2, JSON.stringify(tree.errors))
    assert.ok(tree.errors.some((e) => e.path === "org/agents/growth/specialist-a.yaml"))
    assert.ok(tree.errors.some((e) => e.path === ".opencode/agents/growth/specialist-a.md"))
    const growth = tree.teams.find((t) => t.name === "Growth HQ")!
    assert.equal(growth.agents.length, 1, "chief still listed")
    assert.equal(buildHealth(m).ok, false)
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test("an org record whose id does not match its path is an error", async () => {
  const files = baseFiles()
  files["org/agents/growth/specialist-a.yaml"] = SPEC_ORG.replace("id: growth/specialist-a", "id: growth/wrong")
  const repo = await makeRepo(files)
  try {
    const m = await loadOrg(repo)
    assert.ok(m.errors.some((e) => /does not match the file path/.test(e.message)), JSON.stringify(m.errors))
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test("an agent file without an org record is reported, not hidden", async () => {
  const files = baseFiles()
  delete files["org/agents/growth/specialist-a.yaml"]
  const repo = await makeRepo(files)
  try {
    const m = await loadOrg(repo)
    assert.ok(m.errors.some((e) => /no org record/.test(e.message)))
    const tree = buildTree(m)
    assert.deepEqual(
      tree.unassigned.map((a) => [a.id, a.complete]),
      [["growth/specialist-a", false]],
    )
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test("a missing repo is one clear error, not a crash", async () => {
  const m = await loadOrg("/nonexistent/oc-bot-test-repo")
  assert.equal(m.repoExists, false)
  assert.equal(m.errors.length, 1)
  const h = buildHealth(m)
  assert.equal(h.ok, false)
  assert.equal(h.repoExists, false)
})

test("an unset orgRepo option is reported", async () => {
  const m = await loadOrg("")
  assert.match(m.errors[0].message, /orgRepo option is not set/)
})

test("agent card reads both files and checks the memory folder", async () => {
  const files = baseFiles()
  files["memory/agents/chief/INDEX.md"] = "# index\n"
  const repo = await makeRepo(files)
  try {
    const m = await loadOrg(repo)
    const card = await buildCard(repo, m, "growth/chief")
    assert.ok(card)
    assert.equal(card.name, "Growth chief")
    assert.equal(card.description, "Chief of Growth.")
    assert.equal(card.model, "mistral/zai-glm-5-3-flash")
    assert.deepEqual(card.workers, ["growth/chief--deep"])
    assert.equal(card.memory.exists, true)
    assert.equal(card.source.agentFile, ".opencode/agents/growth/chief.md")
    assert.equal(card.source.orgFile, "org/agents/growth/chief.yaml")

    const spec = await buildCard(repo, m, "growth/specialist-a")
    assert.equal(spec?.memory.exists, false)
    assert.equal(await buildCard(repo, m, "growth/nobody"), null)
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})
