// Side panel: the org as a tree, with live status, approvals, an expandable card,
// and per-agent and per-team actions. Feature views live under src/features/.
import { createResource, createSignal, For, Show, type JSX } from "solid-js"
import type {
  AgentCard,
  AgentRef,
  AgentState,
  Agenda,
  ApprovalList,
  ApprovalReply,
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
import { MemorySection } from "../features/memory/view.tsx"
import { RoomButton } from "../features/rooms/view.tsx"

// The subset of the RPC client the window uses. Structurally matches the client.
export interface Api {
  orgTree(): Promise<Tree>
  agentCard(input: { id: string }): Promise<AgentCard>
  agentOpen(input: { id: string }): Promise<OpenResult>
  reload(): Promise<Health>
  status(): Promise<StatusSnapshot>
  approvalsList(): Promise<ApprovalList>
  approvalsReply(input: { sessionID: string; requestID: string; decision: "once" | "always" | "deny" }): Promise<ApprovalReply>
  memoryIndex(input: { id: string }): Promise<MemoryIndex>
  logsRecent(input: { id: string }): Promise<LogList>
  logsRead(input: { path: string }): Promise<LogBody>
  roomOpen(input: { team: string }): Promise<RoomOpen>
  agenda(): Promise<Agenda>
}

export interface RosterProps {
  api: () => Api
  t: (key: string) => string
  copy: (text: string) => Promise<void>
  // Opens a session in the app's main view. Returns false when the host cannot.
  openSession: (sessionID: string) => boolean
}

// Shared by every row: the rest of the panel passes this down unchanged.
interface Common {
  api: () => Api
  t: (key: string) => string
  copy: (text: string) => Promise<void>
  openSession: (sessionID: string) => boolean
  stateOf: (id: string) => AgentState | undefined
  // The state the roster is filtered to, from the live strip. Undefined shows every agent.
  filter: () => AgentState | undefined
  selected: string | undefined
  onSelect: (id: string) => void
  onChat: (agent: AgentRef) => void
}

export function Roster(props: RosterProps): JSX.Element {
  const [version, setVersion] = createSignal(0)
  const [tree, { refetch }] = createResource(version, () => props.api().orgTree())
  const [status, { refetch: refetchStatus }] = createResource(version, () => props.api().status())
  const [selected, setSelected] = createSignal<string | undefined>(undefined)
  const [message, setMessage] = createSignal<string>("")
  const [filter, setFilter] = createSignal<AgentState | undefined>(undefined)

  const stateOf = (id: string) => status()?.agents[id]?.state

  const reload = async () => {
    setMessage(props.t("roster.reloading"))
    try {
      await props.api().reload()
      setVersion((v) => v + 1)
      await Promise.all([refetch(), refetchStatus()])
      setMessage(props.t("roster.reloaded"))
    } catch (err) {
      setMessage(errorText(err))
    }
  }

  const chat = async (agent: AgentRef) => {
    setMessage(props.t("roster.opening"))
    try {
      const r = await props.api().agentOpen({ id: agent.id })
      const opened = props.openSession(r.sessionID)
      const verb = r.created ? props.t("roster.created") : props.t("roster.reused")
      setMessage(opened ? `${verb}` : `${props.t("roster.notInView")} ${r.title}`)
    } catch (err) {
      setMessage(errorText(err))
    }
  }

  const common: Common = {
    api: props.api,
    t: props.t,
    copy: props.copy,
    openSession: props.openSession,
    stateOf,
    filter,
    get selected() {
      return selected()
    },
    onSelect: (id) => setSelected(selected() === id ? undefined : id),
    onChat: chat,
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
    <Section title={props.team.name} subtitle={props.team.mission} action={<RoomButton team={props.team.id} api={props.common.api} t={props.common.t} openSession={props.common.openSession} />}>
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

function AgentRow(props: { agent: AgentRef; common: Common }) {
  const open = () => props.common.selected === props.agent.id
  const visible = () => {
    const wanted = props.common.filter()
    return !wanted || (props.common.stateOf(props.agent.id) ?? "idle") === wanted
  }
  return (
    <Show when={visible()}>
    <div style={{ "margin-top": "4px" }}>
      <div style={{ display: "flex", gap: "6px", "align-items": "center" }}>
        <button style={{ flex: 1, "text-align": "left", display: "flex", gap: "6px", "align-items": "center" }} onClick={() => props.common.onSelect(props.agent.id)}>
          <Lamp state={props.common.stateOf(props.agent.id)} label={props.common.t(`status.${props.common.stateOf(props.agent.id) ?? "idle"}`)} />
          <span>
            {props.agent.name}
            <span style={{ opacity: 0.6 }}> · {props.agent.role ?? props.agent.kind}</span>
            <Show when={props.agent.workers > 0}>
              <span style={{ opacity: 0.6 }}> · {props.agent.workers}</span>
            </Show>
            <Show when={!props.agent.complete}>
              <span style={{ color: "var(--text-warning, #c80)" }}> · {props.common.t("roster.incomplete")}</span>
            </Show>
          </span>
        </button>
        <button onClick={() => props.common.onChat(props.agent)}>{props.common.t("roster.chat")}</button>
      </div>
      <Show when={open()}>
        <Card id={props.agent.id} common={props.common} />
      </Show>
    </div>
    </Show>
  )
}

function Card(props: { id: string; common: Common }) {
  const [card] = createResource(() => props.id, (id) => props.common.api().agentCard({ id }))
  const t = props.common.t
  return (
    <div style={{ "margin-left": "10px", "margin-top": "4px", display: "flex", "flex-direction": "column", gap: "3px" }}>
      <Show when={card.loading}>
        <span style={{ opacity: 0.7 }}>{t("roster.loading")}</span>
      </Show>
      <Show when={card.error}>
        <span style={{ color: "var(--text-critical, #d33)" }}>{errorText(card.error)}</span>
      </Show>
      <Show when={card()}>
        {(c) => (
          <>
            <div>{c().description}</div>
            <Row label={t("card.id")} value={c().id} />
            <Row label={t("card.model")} value={c().model ?? "-"} />
            <Row label={t("card.mode")} value={c().mode} />
            <Row label={t("card.team")} value={[c().team, c().subteam].filter(Boolean).join(" / ") || "-"} />
            <Row label={t("card.reportsTo")} value={c().reportsTo ?? "-"} />
            <Row label={t("card.autonomy")} value={c().autonomy ?? "-"} />
            <Row label={t("card.toolProfile")} value={c().toolProfile ?? "-"} />
            <Row label={t("card.harness")} value={c().harnessProfile ?? "-"} />
            <Row
              label={t("card.memory")}
              value={`${c().memory.folder} (${c().memory.exists ? t("card.present") : t("card.missing")})`}
            />
            <Row label={t("card.source")} value={c().source.agentFile} />
            <button style={{ "align-self": "flex-start" }} onClick={() => props.common.copy(c().source.agentFile)}>
              {t("card.copyPath")}
            </button>
            <MemorySection id={props.id} api={props.common.api} t={t} />
          </>
        )}
      </Show>
    </div>
  )
}

function Row(props: { label: string; value: string }) {
  return (
    <div>
      <span style={{ opacity: 0.6 }}>{props.label}: </span>
      <code>{props.value}</code>
    </div>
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
