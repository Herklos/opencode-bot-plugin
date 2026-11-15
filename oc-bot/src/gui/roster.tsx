// Side panel: the org as a tree. Each agent row opens that agent's latest chat. Live
// status, approvals, and per-team room actions sit around the tree. Feature views live
// under src/features/.
import { createResource, createSignal, For, Show, type JSX } from "solid-js"
import type {
  AgentAvatar,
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
import { LiveStrip, Lamp } from "../features/status/view.tsx"
import { Approvals } from "../features/approvals/view.tsx"
import { RoomButton } from "../features/rooms/view.tsx"
import { Avatar, clearAvatarCache } from "../features/avatars/view.tsx"

// The subset of the RPC client the window uses. Structurally matches the client.
export interface Api {
  orgTree(input: Record<string, never>): Promise<Tree>
  agentOpen(input: { id: string }): Promise<OpenResult>
  reload(input: Record<string, never>): Promise<Health>
  status(input: Record<string, never>): Promise<StatusSnapshot>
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
  // The session open in the main view.
  current: () => string | undefined
}

// Shared by every row: the rest of the panel passes this down unchanged.
interface Common {
  api: () => Api
  t: (key: string) => string
  openSession: (sessionID: string) => boolean
  stateOf: (id: string) => AgentState | undefined
  // The state the roster is filtered to, from the live strip. Undefined shows every agent.
  filter: () => AgentState | undefined
  onOpen: (agent: AgentRef) => void
}

export function Roster(props: RosterProps): JSX.Element {
  const [version, setVersion] = createSignal(0)
  const [tree, { refetch }] = createResource(version, () => props.api().orgTree({}))
  const [status, { refetch: refetchStatus }] = createResource(version, () => props.api().status({}))
  const [message, setMessage] = createSignal<string>("")
  const [filter, setFilter] = createSignal<AgentState | undefined>(undefined)

  const stateOf = (id: string) => status()?.agents[id]?.state

  const reload = async () => {
    setMessage(props.t("roster.reloading"))
    try {
      await props.api().reload({})
      clearAvatarCache()
      setVersion((v) => v + 1)
      await Promise.all([refetch(), refetchStatus()])
      setMessage(props.t("roster.reloaded"))
    } catch (err) {
      setMessage(errorText(err))
    }
  }

  // Opens the agent's latest chat. The server creates one only when the agent has none.
  const open = async (agent: AgentRef) => {
    setMessage(props.t("roster.opening"))
    try {
      const r = await props.api().agentOpen({ id: agent.id })
      const opened = props.openSession(r.sessionID)
      setMessage(opened ? "" : `${props.t("roster.notInView")} ${r.title}`)
    } catch (err) {
      setMessage(errorText(err))
    }
  }

  const common: Common = {
    api: props.api,
    t: props.t,
    openSession: props.openSession,
    stateOf,
    filter,
    onOpen: open,
  }

  return (
    <div style={{ padding: "8px", display: "flex", "flex-direction": "column", gap: "8px", "font-size": "13px" }}>
      <LiveStrip
        status={status()}
        t={props.t}
        active={filter()}
        onFilter={(state) => setFilter(filter() === state ? undefined : state)}
      />
      <div style={{ display: "flex", gap: "8px", "align-items": "center" }}>
        <button onClick={reload}>{props.t("roster.reload")}</button>
        <span style={{ opacity: 0.7 }}>{message()}</span>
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
            <For each={data().teams}>{(team) => <TeamView team={team} common={common} />}</For>
            <Show when={data().unassigned.length > 0}>
              <Section title={props.t("roster.unassigned")}>
                <For each={data().unassigned}>{(agent) => <AgentRow agent={agent} common={common} />}</For>
              </Section>
            </Show>
          </>
        )}
      </Show>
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
    <Section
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
          <div style={{ "margin-left": "10px", "margin-top": "6px" }}>
            <div style={{ opacity: 0.8 }}>{sub.name}</div>
            <For each={sub.agents}>{(agent) => <AgentRow agent={agent} common={props.common} />}</For>
          </div>
        )}
      </For>
    </Section>
  )
}

// One agent: a single button. Clicking it opens the agent's latest chat.
function AgentRow(props: { agent: AgentRef; common: Common }) {
  const state = () => props.common.stateOf(props.agent.id)
  const visible = () => {
    const wanted = props.common.filter()
    return !wanted || (state() ?? "idle") === wanted
  }
  return (
    <Show when={visible()}>
      <button
        onClick={() => props.common.onOpen(props.agent)}
        title={props.common.t("roster.openChatHint")}
        aria-label={`${props.common.t("roster.openChatHint")}: ${props.agent.name}`}
        style={{
          width: "100%",
          "margin-top": "4px",
          display: "flex",
          gap: "8px",
          "align-items": "center",
          "text-align": "left",
          padding: "6px 8px",
        }}
      >
        <Lamp state={state()} label={props.common.t(`status.${state() ?? "idle"}`)} />
        <Avatar id={props.agent.id} name={props.agent.name} api={props.common.api} size={28} />
        <span style={{ display: "flex", "flex-direction": "column", gap: "1px", "min-width": 0, flex: 1 }}>
          <span style={{ "font-weight": 500, overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" }}>
            {props.agent.name}
          </span>
          <span style={{ opacity: 0.65, "font-size": "12px" }}>{props.agent.role ?? props.agent.kind}</span>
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

function Section(props: { title: string; subtitle?: string; action?: JSX.Element; children: JSX.Element }) {
  return (
    <div style={{ "border-top": "1px solid var(--border-weak, #8883)", "padding-top": "6px" }}>
      <div style={{ display: "flex", "align-items": "baseline", gap: "8px", "justify-content": "space-between" }}>
        <div style={{ "font-weight": 600 }}>{props.title}</div>
        {props.action}
      </div>
      <Show when={props.subtitle}>
        <div style={{ opacity: 0.6, "font-size": "12px" }}>{props.subtitle}</div>
      </Show>
      {props.children}
    </div>
  )
}

export function errorText(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message)
  return String(err)
}
