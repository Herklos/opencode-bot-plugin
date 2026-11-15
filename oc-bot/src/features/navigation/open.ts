// Opens a session in the app's main view (the shell tab strip), not only in the session list.
//
// The route is `ctx.tabs.open({ server, id }, { focus: true })` from the GUI SDK
// (@opencode/plugin/dist/gui/host-apis.d.ts, `Tabs.open`). With `focus`, the host shows the
// tab and the session in it, as a click in the session list does. A tab that already shows
// the session is reused, so opening it again does not reload it.
//
// `server` is the `ServerRef.id` of the desktop's own server (`builtin: true`). That is the
// server `ctx.client` talks to, and the one that `agentOpen` created the session on.
//
// The app also routes sessions by URL, `/server/<base64url(serverKey)>/session/<id>`, but
// the SDK exposes no way to navigate to a URL: `ctx.router` is read-only and `ctx.links.open`
// only dispatches to plugin LinkHandlers. So the tabs API is the route used here.

// The part of the window context this feature reads. Structurally matches `ctx` in setup.
export interface NavigationContext {
  readonly servers: {
    list(): readonly string[]
    get(id: string): { readonly builtin: boolean } | undefined
  }
  readonly tabs: {
    open(session: { server: string; id: string }, options?: { focus?: boolean }): void
  }
}

// The id of the desktop's own server, or undefined while the app does not list it.
export function builtinServerID(servers: NavigationContext["servers"]): string | undefined {
  for (const id of servers.list()) {
    if (servers.get(id)?.builtin) return id
  }
  return undefined
}

// Shows the session in the main view. Returns true when the navigation call was made.
// Returns false when there is no session id or the built-in server is not listed yet.
export function openSessionInView(ctx: NavigationContext, sessionID: string): boolean {
  if (!sessionID) return false
  const server = builtinServerID(ctx.servers)
  if (!server) return false
  ctx.tabs.open({ server, id: sessionID }, { focus: true })
  return true
}

// The tab strip, as the switch needs it. The window's `ctx.tabs` has all of these.
export interface SwitchContext extends NavigationContext {
  readonly tabs: NavigationContext["tabs"] & {
    list(): readonly ShellTab[]
    focus(key: string): void
    move(key: string, index: number): void
    close(key: string): void
  }
}

// The fields of a tab the switch reads. Matches the SDK's ShellTab.
export interface ShellTab {
  readonly key: string
  readonly session: { readonly id: string } | undefined
  readonly active: boolean
}

const WAIT_STEPS = 40
const WAIT_MS = 25

// Shows the session in the tab the user is on, instead of opening a tab beside it:
// - a tab that already shows the session is focused;
// - otherwise the session opens in a new tab, which takes the place of the active tab, and the
//   active tab is closed. A closed tab stays in the app's recently closed list.
// - with no active session tab (a draft, or none), the session simply opens.
// Resolves to false when there is no session id or the built-in server is not listed yet.
export async function switchSessionInView(ctx: SwitchContext, sessionID: string): Promise<boolean> {
  if (!sessionID) return false
  const server = builtinServerID(ctx.servers)
  if (!server) return false

  const existing = ctx.tabs.list().find((tab) => tab.session?.id === sessionID)
  if (existing) {
    ctx.tabs.focus(existing.key)
    return true
  }

  const active = ctx.tabs.list().find((tab) => tab.active)
  ctx.tabs.open({ server, id: sessionID }, { focus: true })
  if (!active?.session) return true

  // The new tab appears in the list after the write applies. Wait for it, then take the old tab's place.
  let fresh: ShellTab | undefined
  for (let i = 0; i < WAIT_STEPS && !fresh; i++) {
    fresh = ctx.tabs.list().find((tab) => tab.session?.id === sessionID && tab.key !== active.key)
    if (!fresh) await new Promise((resolve) => setTimeout(resolve, WAIT_MS))
  }
  if (!fresh) return true

  const index = ctx.tabs.list().findIndex((tab) => tab.key === active.key)
  if (index >= 0) ctx.tabs.move(fresh.key, index)
  ctx.tabs.close(active.key)
  return true
}
