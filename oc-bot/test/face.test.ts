import { test } from "node:test"
import assert from "node:assert/strict"
import { FACE_COLORS, expressionFor, faceColor, hashID } from "../src/features/avatars/face-model.ts"
import { relativeTime } from "../src/features/previews/time.ts"
import { matchesQuery, pinnedAgents } from "../src/gui/roster-model.ts"
import type { AgentRef, Tree } from "../src/model.ts"

test("the face colour is stable for an id and always from the palette", () => {
  assert.equal(faceColor("growth/chief"), faceColor("growth/chief"))
  for (const id of ["p", "growth/chief", "growth/kleber", "x".repeat(50)]) {
    assert.ok((FACE_COLORS as readonly string[]).includes(faceColor(id)))
  }
  assert.equal(hashID(""), 0x811c9dc5)
})

test("each state has its own expression, and an unknown state reads as asleep", () => {
  assert.equal(expressionFor("idle"), "sleep")
  assert.equal(expressionFor("working"), "awake")
  assert.equal(expressionFor("waiting"), "alert")
  assert.equal(expressionFor("failed"), "dead")
  assert.equal(expressionFor(undefined), "sleep")
})

const NOW = Date.parse("2026-11-15T12:00:00Z")

test("relativeTime shows now, minutes, hours, then weekday and date", () => {
  assert.equal(relativeTime(null, NOW), "")
  assert.equal(relativeTime(NOW - 20_000, NOW), "now")
  assert.equal(relativeTime(NOW - 5 * 60_000, NOW), "5m")
  assert.equal(relativeTime(NOW - 3 * 3_600_000, NOW), "3h")
  assert.match(relativeTime(NOW - 2 * 86_400_000, NOW, "en-US"), /^[A-Z][a-z]{2}$/)
  assert.match(relativeTime(NOW - 30 * 86_400_000, NOW, "en-US"), /[A-Z][a-z]{2}/)
})

const agent = (id: string, name = id, role: string | null = null): AgentRef => ({
  id,
  name,
  role,
  kind: "specialist",
  reportsTo: null,
  workers: 0,
  complete: true,
})

test("pinned bots are P first, then each team's chief once", () => {
  const tree: Tree = {
    teams: [
      { id: "growth", name: "Growth", kind: "HQ", chief: "growth/chief", mission: "", agents: [agent("growth/chief"), agent("growth/ambre")], subteams: [] },
      { id: "p", name: "P", kind: "HQ", chief: "p", mission: "", agents: [agent("p")], subteams: [] },
    ],
    unassigned: [],
    errors: [],
    loadedAt: "2026-11-15T00:00:00.000Z",
  }
  assert.deepEqual(
    pinnedAgents(tree).map((a) => a.id),
    ["p", "growth/chief"],
  )
})

test("search matches name, role or id, ignoring case and spaces around the text", () => {
  const a = agent("growth/ambre", "Ambre", "Publisher")
  assert.equal(matchesQuery(a, ""), true)
  assert.equal(matchesQuery(a, "  AMB "), true)
  assert.equal(matchesQuery(a, "publish"), true)
  assert.equal(matchesQuery(a, "growth/a"), true)
  assert.equal(matchesQuery(a, "kleber"), false)
})
