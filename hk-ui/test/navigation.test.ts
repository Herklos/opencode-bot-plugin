import { test } from "node:test"
import assert from "node:assert/strict"
import { builtinServerID, openSessionInView, type NavigationContext } from "../src/features/navigation/open.ts"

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
