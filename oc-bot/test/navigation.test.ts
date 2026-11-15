import { test } from "node:test"
import assert from "node:assert/strict"
import { builtinServerID, openSessionInView, switchSessionInView, type NavigationContext, type SwitchContext } from "../src/features/navigation/open.ts"

// Fake window context. `servers` maps a server id to whether it is the built-in one.
function fakeContext(servers: Record<string, { builtin: boolean }> | undefined) {
  const opened: Array<{ session: { server: string; id: string }; options?: { focus?: boolean } }> = []
  const ctx: NavigationContext = {
    servers: {
      list: () => (servers ? Object.keys(servers) : []),
      get: (id) => (servers ? servers[id] : undefined),
    },
    tabs: {
      open: (session, options) => {
        opened.push({ session, options })
      },
    },
  }
  return { ctx, opened }
}

test("builtinServerID finds the desktop's own server", () => {
  const { ctx } = fakeContext({ "https://remote.example": { builtin: false }, sidecar: { builtin: true } })
  assert.equal(builtinServerID(ctx.servers), "sidecar")
})

test("builtinServerID is undefined when no listed server is built-in", () => {
  const { ctx } = fakeContext({ "https://remote.example": { builtin: false } })
  assert.equal(builtinServerID(ctx.servers), undefined)
})

test("builtinServerID is undefined before the app lists any server", () => {
  const { ctx } = fakeContext(undefined)
  assert.equal(builtinServerID(ctx.servers), undefined)
})

test("openSessionInView focuses the session on the built-in server and returns true", () => {
  const { ctx, opened } = fakeContext({ sidecar: { builtin: true } })
  assert.equal(openSessionInView(ctx, "ses_123"), true)
  assert.deepEqual(opened, [{ session: { server: "sidecar", id: "ses_123" }, options: { focus: true } }])
})

test("openSessionInView returns false and opens nothing without a session id", () => {
  const { ctx, opened } = fakeContext({ sidecar: { builtin: true } })
  assert.equal(openSessionInView(ctx, ""), false)
  assert.deepEqual(opened, [])
})

test("openSessionInView returns false and opens nothing when the built-in server is not listed", () => {
  const { ctx, opened } = fakeContext({ "https://remote.example": { builtin: false } })
  assert.equal(openSessionInView(ctx, "ses_123"), false)
  assert.deepEqual(opened, [])
})

// Fake tab strip: open appends (and does not focus unless asked), move reorders, close removes.
function fakeStrip(initial: Array<{ key: string; session?: string; active?: boolean }>) {
  type Tab = { key: string; session: { id: string } | undefined; active: boolean }
  const tabs: Tab[] = initial.map((t) => ({ key: t.key, session: t.session ? { id: t.session } : undefined, active: !!t.active }))
  const log: string[] = []
  const ctx: SwitchContext = {
    servers: { list: () => ["sidecar"], get: () => ({ builtin: true }) },
    tabs: {
      list: () => tabs,
      open: (session, options) => {
        log.push(`open:${session.id}`)
        const tab: Tab = { key: `tab_${session.id}`, session: { id: session.id }, active: !!options?.focus }
        if (options?.focus) for (const t of tabs) t.active = false
        tabs.push(tab)
      },
      focus: (key) => {
        log.push(`focus:${key}`)
        for (const t of tabs) t.active = t.key === key
      },
      move: (key, index) => {
        log.push(`move:${key}@${index}`)
        const from = tabs.findIndex((t) => t.key === key)
        const [tab] = tabs.splice(from, 1)
        tabs.splice(index, 0, tab)
      },
      close: (key) => {
        log.push(`close:${key}`)
        const i = tabs.findIndex((t) => t.key === key)
        tabs.splice(i, 1)
      },
    },
  }
  return { ctx, tabs, log }
}

test("switch replaces the active session tab in place and closes the old one", async () => {
  const s = fakeStrip([
    { key: "a", session: "ses_a", active: true },
    { key: "b", session: "ses_b" },
  ])
  const ok = await switchSessionInView(s.ctx, "ses_bot")
  assert.equal(ok, true)
  assert.deepEqual(
    s.tabs.map((t) => [t.key, t.active]),
    [
      ["tab_ses_bot", true],
      ["b", false],
    ],
  )
  assert.ok(!s.tabs.some((t) => t.key === "a"))
})

test("switch focuses an open tab for the session without closing anything", async () => {
  const s = fakeStrip([
    { key: "a", session: "ses_a", active: true },
    { key: "c", session: "ses_bot" },
  ])
  assert.equal(await switchSessionInView(s.ctx, "ses_bot"), true)
  assert.deepEqual(s.log, ["focus:c"])
  assert.equal(s.tabs.length, 2)
})

test("switch from a draft or with no active tab just opens the session", async () => {
  const s = fakeStrip([{ key: "d", active: true }])
  assert.equal(await switchSessionInView(s.ctx, "ses_bot"), true)
  assert.deepEqual(s.log, ["open:ses_bot"])
  assert.equal(s.tabs.length, 2)
})

test("switch refuses without a session id or a built-in server", async () => {
  const s = fakeStrip([{ key: "a", session: "ses_a", active: true }])
  assert.equal(await switchSessionInView(s.ctx, ""), false)
  const noBuiltin: SwitchContext = { ...s.ctx, servers: { list: () => [], get: () => undefined } }
  assert.equal(await switchSessionInView(noBuiltin, "ses_bot"), false)
  assert.deepEqual(s.log, [])
})
