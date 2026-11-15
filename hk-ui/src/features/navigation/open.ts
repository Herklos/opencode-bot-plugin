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
