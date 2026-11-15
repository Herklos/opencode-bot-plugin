// Server part of oc-bot. Runs inside the OpenCode server. Owns all file reads and all
// session calls; the window only calls the RPC methods in ./rpc.ts.
import { Plugin } from "@opencode/plugin"
import { HkUi } from "./rpc.ts"
import { loadOrg, type OrgModel } from "./org/load.ts"
import { buildCard, buildHealth, buildTree } from "./org/tree.ts"
import { AgentUnavailable, openAgentSession, type SessionPort } from "./sessions.ts"
import { FeatureError } from "./features/errors.ts"
import type { FeatureDeps } from "./features/deps.ts"
import { StatusService } from "./features/status/status.ts"
import { listApprovals, replyApproval } from "./features/approvals/approvals.ts"
import { memoryIndex, logsRecent, logsRead } from "./features/memory/memory.ts"
import { openRoom, registerRoomHooks } from "./features/rooms/rooms.ts"
import { agenda } from "./features/agenda/agenda.ts"
import { chatInfo, type Live } from "./features/chats/chats.ts"
import { agentAvatar } from "./features/avatars/avatars.ts"
import { ReplyBook, agentPreviews } from "./features/previews/previews.ts"
import { startReplyFeed } from "./features/previews/feed.ts"

export default Plugin.define({
  id: "oc-bot",
  async setup(ctx) {
    const repo = typeof ctx.options.orgRepo === "string" ? ctx.options.orgRepo : ""

    let model: OrgModel | undefined
    const current = async (): Promise<OrgModel> => {
      if (!model) model = await loadOrg(repo)
      return model
    }
    const reload = async (): Promise<OrgModel> => {
      model = await loadOrg(repo)
      return model
    }

    const deps: FeatureDeps = { repo, org: current, ctx }

    const status = new StatusService(deps)
    const stopStatus = status.start()
    const stopRooms = await registerRoomHooks(deps)

    // Adapter from the plugin's session API to the port used by sessions.ts.
    const sessions: SessionPort = {
      async get(sessionID) {
        try {
          const s = await ctx.session.get({ sessionID: sessionID as never })
          return { id: String(s.id), title: s.title ?? null, agent: s.agent ? String(s.agent) : null, updated: toMs(s.time?.updated) }
        } catch {
          return undefined
        }
      },
      async page({ directory, cursor }) {
        const page = await ctx.session.list({ directory: directory as never, limit: 100, cursor: cursor as never })
        return {
          data: page.data.map((s) => ({
            id: String(s.id),
            title: s.title ?? null,
            agent: s.agent ? String(s.agent) : null,
            updated: toMs(s.time?.updated),
          })),
          next: page.cursor.next,
        }
      },
      async create({ title, agent, directory }) {
        const s = await ctx.session.create({
          title,
          agent: agent as never,
          location: { directory: directory as never },
        })
        return { id: String(s.id), title: s.title ?? null, agent, updated: Date.now() }
      },
    }

    // Feature failures become the RPC errors the contract declares.
    const feature = async <T>(context: { error: (...args: never[]) => unknown }, run: () => Promise<T>) => {
      try {
        return await run()
      } catch (err) {
        if (err instanceof FeatureError) {
          return (context.error as (t: string, m: string, d: object) => unknown)(err.type, err.message, err.data)
        }
        throw err
      }
    }

    const live: Live = (agentID) => status.liveOf(agentID)

    // Latest replies, kept across restarts. The feed records them as they finish.
    const book = new ReplyBook(ctx.storage)
    const stopReplies = startReplyFeed(
      (signal) => ctx.event.subscribe({ types: ["session.text.ended"], signal }) as AsyncIterable<unknown>,
      book,
    )

    const registration = await ctx.rpc.register(HkUi, {
      async orgTree() {
        return buildTree(await current())
      },

      async agentCard(raw, context) {
        const input = raw as { id: string }
        const m = await current()
        const card = await buildCard(repo, m, input.id)
        if (!card) return context.error("not_found", `No agent "${input.id}" in the org`, { id: input.id })
        return card
      },

      async agentOpen(raw, context) {
        const input = raw as { id: string }
        const m = await current()
        if (!m.agents.has(input.id)) {
          return context.error("not_found", `No agent "${input.id}" in the org`, { id: input.id })
        }
        try {
          const r = await openAgentSession(
            {
              session: sessions,
              storage: ctx.storage,
              // Agents of the repo are loaded for the repo's location, not the plugin's.
              agentExists: async (agentID) => {
                const list = await ctx.agent.list({ location: { directory: repo as never } })
                return list.data.some((a) => String(a.id) === agentID)
              },
            },
            { agentID: input.id, directory: repo },
          )
          return { sessionID: r.sessionID, created: r.created, title: r.title }
        } catch (err) {
          if (err instanceof AgentUnavailable) {
            return context.error("agent_unavailable", err.message, { id: input.id, reason: err.reason })
          }
          throw err
        }
      },

      async health() {
        return buildHealth(await current())
      },

      async reload() {
        return buildHealth(await reload())
      },

      async status() {
        return status.snapshot()
      },

      async approvalsList() {
        return listApprovals(deps)
      },

      async approvalsReply(raw, context) {
        const input = raw as { sessionID: string; requestID: string; decision: "once" | "always" | "deny" }
        return feature(context, () => replyApproval(deps, input))
      },

      async memoryIndex(raw, context) {
        const input = raw as { id: string }
        return feature(context, () => memoryIndex(deps, input.id))
      },

      async logsRecent(raw, context) {
        const input = raw as { id: string }
        return feature(context, () => logsRecent(deps, input.id))
      },

      async logsRead(raw, context) {
        const input = raw as { path: string }
        return feature(context, () => logsRead(deps, input.path))
      },

      async roomOpen(raw, context) {
        const input = raw as { team: string }
        return feature(context, () => openRoom(deps, input.team))
      },

      async agenda() {
        return agenda(deps)
      },

      async agentAvatar(raw) {
        const input = raw as { id: string }
        return agentAvatar(repo, input.id)
      },

      async previews() {
        const m = await current()
        const agents = [...m.agents.keys()]
        return { items: await agentPreviews({ session: sessions, book }, { agents, directory: repo }) }
      },

      async chatInfo(raw) {
        const input = raw as { sessionID: string }
        return chatInfo(deps, live, input.sessionID)
      },
    })

    return () => {
      stopStatus()
      stopRooms()
      stopReplies()
      return registration.dispose()
    }
  },
})

// Session times arrive as ISO strings or numbers depending on the API layer.
function toMs(value: unknown): number | null {
  const ms = new Date(typeof value === "number" || typeof value === "string" ? value : NaN).getTime()
  return Number.isNaN(ms) ? null : ms
}
