// Side panel in the style of a messaging app. Pinned bots sit in a row of tiles on top; below
// them, the org as a list of rows. Each row shows the bot's face, name, when its chat last moved,
// and its last reply. A row or tile opens that bot's latest chat. Live status, approvals and the
// room buttons sit around the list. Feature views live under src/features/.
import { createResource, createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import type {
  AgentAvatar,
  AgentPreview,
  AgentPreviews,
  AgentRef,
  AgentState,
  Agenda,
  ApprovalList,
  ApprovalReply,
  ChatInfo,
  FileError,
  Health,
  LogBody,
  LogList,
  MemoryIndex,
  OpenResult,
  RoomOpen,
  StatusSnapshot,
  Subteam,
  Team,
  Tree,
} from "../model.ts"
import { LiveStrip } from "../features/status/view.tsx"
import { Approvals } from "../features/approvals/view.tsx"
import { RoomButton } from "../features/rooms/view.tsx"
import { Avatar, clearAvatarCache } from "../features/avatars/view.tsx"
import { relativeTime } from "../features/previews/time.ts"
import { matchesQuery, pinnedAgents } from "./roster-model.ts"

// Refresh of the status and the previews while the panel is open.
const POLL_MS = 10_000

// The subset of the RPC client the window uses. Structurally matches the client.
export interface Api {
  orgTree(input: Record<string, never>): Promise<Tree>
  agentOpen(input: { id: string }): Promise<OpenResult>
  reload(input: Record<string, never>): Promise<Health>
  status(input: Record<string, never>): Promise<StatusSnapshot>
  previews(input: Record<string, never>): Promise<AgentPreviews>
  approvalsList(input: Record<string, never>): Promise<ApprovalList>
  approvalsReply(input: { sessionID: string; requestID: string; decision: "once" | "always" | "deny" }): Promise<ApprovalReply>
  // Used by the memory view, which is no longer reachable from the roster.
  memoryIndex(input: { id: string }): Promise<MemoryIndex>
  logsRecent(input: { id: string }): Promise<LogList>
  logsRead(input: { path: string }): Promise<LogBody>
  roomOpen(input: { team: string }): Promise<RoomOpen>
  agenda(input: Record<string, never>): Promise<Agenda>
  agentAvatar(input: { id: string }): Promise<AgentAvatar>
  chatInfo(input: { sessionID: string }): Promise<ChatInfo>
}

export interface RosterProps {
  api: () => Api
  t: (key: string) => string
  copy: (text: string) => Promise<void>
  // Opens a session in the app's main view. Returns false when the host cannot.
  openSession: (sessionID: string) => boolean
  // Shows a bot's chat in place of the current tab. Falls back to openSession when absent.
  switchSession?: (sessionID: string) => Promise<boolean>
  // The session open in the main view.
  current: () => string | undefined
}

// Shared by every row and tile: the rest of the panel passes this down unchanged.
interface Common {
  api: () => Api
  t: (key: string) => string
  openSession: (sessionID: string) => boolean
  switchSession: (sessionID: string) => Promise<boolean>
  stateOf: (id: string) => AgentState | undefined
  previewOf: (id: string) => AgentPreview | undefined
  // The bot whose chat is open, if any.
  activeID: () => string | undefined
  // The state the list is filtered to, from the live strip. Undefined shows every bot.
  filter: () => AgentState | undefined
  query: () => string
  onOpen: (agent: AgentRef) => void
}

const STYLE = `
.hk-roster-search { width: 100%; box-sizing: border-box; padding: 7px 10px; border-radius: 999px; border: 1px solid var(--border-weak, #8883); background: var(--surface-base, transparent); color: inherit; font: inherit; }
.hk-roster-search:focus-visible { outline: 2px solid var(--border-focus, #3b82f6); outline-offset: 1px; }
.hk-tiles { display: flex; gap: 6px; overflow-x: auto; padding: 2px 0 6px; }
.hk-tile { flex: none; width: 72px; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 8px 4px; border: 0; border-radius: 12px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.hk-tile:hover { background: var(--surface-raised-base, rgba(127,127,127,0.10)); }
.hk-tile[aria-current="true"] { background: var(--surface-raised-base, rgba(127,127,127,0.18)); }
.hk-tile-name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.hk-row { width: 100%; display: flex; gap: 10px; align-items: center; padding: 8px; border: 0; border-radius: 10px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.hk-row:hover { background: var(--surface-raised-base, rgba(127,127,127,0.10)); }
.hk-row[aria-current="true"] { background: var(--surface-raised-base, rgba(127,127,127,0.18)); }
.hk-row:focus-visible, .hk-tile:focus-visible { outline: 2px solid var(--border-focus, #3b82f6); outline-offset: 1px; }
.hk-row-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.hk-row-top { display: flex; align-items: baseline; gap: 8px; justify-content: space-between; }
.hk-row-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hk-row-time { flex: none; font-size: 12px; opacity: 0.55; font-variant-numeric: tabular-nums; }
.hk-row-preview { font-size: 13px; opacity: 0.68; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hk-group-title { font-size: 11px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; opacity: 0.55; }
`

let styled = false

function ensureStyles(): void {
  if (styled || typeof document === "undefined") return
  styled = true
  const el = document.createElement("style")
  el.id = "hk-roster-styles"
  el.textContent = STYLE
  document.head.appendChild(el)
}

export function Roster(props: RosterProps): JSX.Element {
  ensureStyles()
  const [version, setVersion] = createSignal(0)
  const [tree, { refetch }] = createResource(version, () => props.api().orgTree({}))
  const [status, { refetch: refetchStatus }] = createResource(version, () => props.api().status({}))
  const [previews, { refetch: refetchPreviews }] = createResource(version, () => props.api().previews({}))
  const [message, setMessage] = createSignal<string>("")
  const [filter, setFilter] = createSignal<AgentState | undefined>(undefined)
  const [query, setQuery] = createSignal("")

  // Status and previews move while the panel is open; a timer refreshes them.
  const timer = setInterval(() => {
    void refetchStatus()
    void refetchPreviews()
  }, POLL_MS)
  onCleanup(() => clearInterval(timer))

  const stateOf = (id: string) => status()?.agents[id]?.state
  const previewOf = (id: string) => previews()?.items.find((p) => p.id === id)
  const activeID = () => {
    const session = props.current()
    if (!session) return undefined
    return previews()?.items.find((p) => p.sessionID === session)?.id
  }

  const reload = async () => {
    setMessage(props.t("roster.reloading"))
    try {
      await props.api().reload({})
      clearAvatarCache()
      setVersion((v) => v + 1)
      await Promise.all([refetch(), refetchStatus(), refetchPreviews()])
      setMessage(props.t("roster.reloaded"))
    } catch (err) {
      setMessage(errorText(err))
    }
  }

  // Opens the bot's latest chat. The server creates one only when the bot has none.
  const open = async (agent: AgentRef) => {
    setMessage(props.t("roster.opening"))
    try {
      const r = await props.api().agentOpen({ id: agent.id })
      const opened = props.switchSession ? await props.switchSession(r.sessionID) : props.openSession(r.sessionID)
      setMessage(opened ? "" : `${props.t("roster.notInView")} ${r.title}`)
      void refetchPreviews()
    } catch (err) {
      setMessage(errorText(err))
    }
  }

  const common: Common = {
    api: props.api,
    t: props.t,
    openSession: props.openSession,
    switchSession: async (id) => (props.switchSession ? props.switchSession(id) : props.openSession(id)),
    stateOf,
    previewOf,
    activeID,
    filter,
    query,
    onOpen: open,
  }

  return (
    <div style={{ padding: "8px", display: "flex", "flex-direction": "column", gap: "8px", "font-size": "13px" }}>
      <input
        class="hk-roster-search"
        type="search"
        aria-label={props.t("roster.search")}
        placeholder={props.t("roster.search")}
        value={query()}
        onInput={(e) => setQuery(e.currentTarget.value)}
      />

      <LiveStrip
        status={status()}
        t={props.t}
        active={filter()}
        onFilter={(state) => setFilter(filter() === state ? undefined : state)}
      />

      <div style={{ display: "flex", gap: "8px", "align-items": "center" }}>
        <button onClick={reload}>{props.t("roster.reload")}</button>
        <span role="status" style={{ opacity: 0.7 }}>
          {message()}
        </span>
      </div>

      <Approvals api={props.api} t={props.t} openSession={props.openSession} />

      <Show when={tree.loading}>
        <span style={{ opacity: 0.7 }}>{props.t("roster.loading")}</span>
      </Show>
      <Show when={tree.error}>
        <span style={{ color: "var(--text-critical, #d33)" }}>{errorText(tree.error)}</span>
      </Show>

      <Show when={tree()}>
        {(data) => (
          <>
            <Show when={data().errors.length > 0}>
              <Errors errors={data().errors} t={props.t} />
            </Show>
            <Show when={pinnedAgents(data()).length > 0}>
              <Pinned agents={pinnedAgents(data())} common={common} />
            </Show>
            <For each={data().teams}>{(team) => <TeamView team={team} common={common} />}</For>
            <Show when={data().unassigned.length > 0}>
              <Group title={props.t("roster.unassigned")}>
                <For each={data().unassigned}>{(agent) => <AgentRow agent={agent} common={common} />}</For>
              </Group>
            </Show>
          </>
        )}
      </Show>
    </div>
  )
}

function Pinned(props: { agents: AgentRef[]; common: Common }) {
  return (
    <div class="hk-tiles" role="list" aria-label={props.common.t("roster.pinned")}>
      <For each={props.agents}>
        {(agent) => (
          <button
            type="button"
            class="hk-tile"
            role="listitem"
            aria-current={props.common.activeID() === agent.id ? "true" : undefined}
            title={agent.role ?? agent.name}
            aria-label={`${props.common.t("roster.openChatHint")}: ${agent.name}`}
            onClick={() => props.common.onOpen(agent)}
          >
            <Avatar id={agent.id} name={agent.name} api={props.common.api} size={52} state={props.common.stateOf(agent.id)} />
            <span class="hk-tile-name">{agent.name}</span>
          </button>
        )}
      </For>
    </div>
  )
}

function Errors(props: { errors: FileError[]; t: (key: string) => string }) {
  return (
    <div style={{ border: "1px solid var(--border-warning, #c80)", padding: "6px", "border-radius": "4px" }}>
      <strong>{props.t("roster.errors")}</strong>
      <For each={props.errors}>
        {(e) => (
          <div style={{ "margin-top": "4px" }}>
            <code>{e.path}</code>: {e.message}
          </div>
        )}
      </For>
    </div>
  )
}

function TeamView(props: { team: Team; common: Common }) {
  return (
    <Group
      title={props.team.name}
      subtitle={props.team.mission}
      action={
        <RoomButton
          team={props.team.id}
          api={props.common.api}
          t={props.common.t}
          openSession={props.common.openSession}
        />
      }
    >
      <For each={props.team.agents}>{(agent) => <AgentRow agent={agent} common={props.common} />}</For>
      <For each={props.team.subteams}>
        {(sub: Subteam) => (
          <div style={{ "margin-left": "10px", "margin-top": "4px" }}>
            <div style={{ opacity: 0.6, "font-size": "12px", padding: "4px 8px" }}>{sub.name}</div>
            <For each={sub.agents}>{(agent) => <AgentRow agent={agent} common={props.common} />}</For>
          </div>
        )}
      </For>
    </Group>
  )
}

// One bot as a row: face, name, time, and the last reply. Clicking opens its latest chat.
function AgentRow(props: { agent: AgentRef; common: Common }) {
  const state = () => props.common.stateOf(props.agent.id)
  const preview = () => props.common.previewOf(props.agent.id)
  const visible = () => {
    const wanted = props.common.filter()
    if (wanted && (state() ?? "idle") !== wanted) return false
    return matchesQuery(props.agent, props.common.query())
  }
  const stateLabel = () => props.common.t(`status.${state() ?? "idle"}`)
  return (
    <Show when={visible()}>
      <button
        type="button"
        class="hk-row"
        aria-current={props.common.activeID() === props.agent.id ? "true" : undefined}
        title={props.common.t("roster.openChatHint")}
        aria-label={`${props.agent.name}, ${stateLabel()}`}
        onClick={() => props.common.onOpen(props.agent)}
      >
        <Avatar id={props.agent.id} name={props.agent.name} api={props.common.api} size={40} state={state()} />
        <span class="hk-row-body">
          <span class="hk-row-top">
            <span class="hk-row-name">{props.agent.name}</span>
            <span class="hk-row-time">{relativeTime(preview()?.updated ?? null, Date.now())}</span>
          </span>
          <span class="hk-row-preview">
            {preview()?.preview ?? props.agent.role ?? props.agent.kind}
          </span>
          <Show when={!props.agent.complete}>
            <span style={{ color: "var(--text-warning, #c80)", "font-size": "12px" }}>
              {props.common.t("roster.incomplete")}
            </span>
          </Show>
        </span>
        <Show when={props.agent.workers > 0}>
          <span
            title={props.common.t("roster.workers")}
            style={{ opacity: 0.7, "font-size": "12px", "font-variant-numeric": "tabular-nums", "white-space": "nowrap" }}
          >
            {props.agent.workers} {props.common.t("roster.workersShort")}
          </span>
        </Show>
      </button>
    </Show>
  )
}

function Group(props: { title: string; subtitle?: string; action?: JSX.Element; children: JSX.Element }) {
  return (
    <div style={{ "border-top": "1px solid var(--border-weak, #8883)", "padding-top": "8px", display: "flex", "flex-direction": "column", gap: "2px" }}>
      <div style={{ display: "flex", "align-items": "center", gap: "8px", "justify-content": "space-between", padding: "0 8px" }}>
        <div class="hk-group-title" title={props.subtitle}>
          {props.title}
        </div>
        {props.action}
      </div>
      {props.children}
    </div>
  )
}

export function errorText(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message)
  return String(err)
}
