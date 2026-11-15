// Approvals block above the tree. Hidden when nothing waits. Approve and Deny answer in place.
import { createResource, createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import type { Approval } from "../../model.ts"
import type { Api } from "../../gui/roster.tsx"

const POLL_MS = 5000
const RESULT_MS = 4000

// Actions that run a shell command. Their full text is shown open, before any answer.
const SHELL_ACTIONS = new Set(["bash", "shell"])

interface Flash {
  text: string
  ok: boolean
}

export function Approvals(props: {
  api: () => Api
  t: (key: string) => string
  openSession: (sessionID: string) => boolean
}): JSX.Element {
  const t = props.t
  const [list, { refetch }] = createResource(() => props.api().approvalsList({}))
  const [tree] = createResource(() => props.api().orgTree({}))

  // Requests answered from this panel leave the list at once, before the next poll confirms it.
  const [hidden, setHidden] = createSignal<ReadonlySet<string>>(new Set())
  // Requests with a reply in flight. Their buttons are disabled, so a double click answers once.
  const [pending, setPending] = createSignal<ReadonlySet<string>>(new Set())
  const [flash, setFlash] = createSignal<Flash | undefined>(undefined)

  const timer = setInterval(() => void refetch(), POLL_MS)
  let flashTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => {
    clearInterval(timer)
    if (flashTimer !== undefined) clearTimeout(flashTimer)
  })

  const items = () => (list()?.items ?? []).filter((item) => !hidden().has(item.id))

  const names = () => {
    const map = new Map<string, string>()
    const data = tree()
    if (!data) return map
    for (const team of data.teams) {
      for (const agent of team.agents) map.set(agent.id, agent.name)
      for (const sub of team.subteams) for (const agent of sub.agents) map.set(agent.id, agent.name)
    }
    for (const agent of data.unassigned) map.set(agent.id, agent.name)
    return map
  }

  const showFlash = (value: Flash) => {
    setFlash(value)
    if (flashTimer !== undefined) clearTimeout(flashTimer)
    flashTimer = setTimeout(() => setFlash(undefined), RESULT_MS)
  }

  const answer = async (item: Approval, decision: "once" | "deny") => {
    if (pending().has(item.id)) return
    setPending((set) => new Set(set).add(item.id))
    try {
      await props.api().approvalsReply({ sessionID: item.sessionID, requestID: item.id, decision })
      setHidden((set) => new Set(set).add(item.id))
      showFlash({ text: decision === "deny" ? t("approvals.denied") : t("approvals.approved"), ok: true })
    } catch (err) {
      // Refresh so a request that is gone leaves the list.
      showFlash({ text: `${t("approvals.failed")} ${errorText(err)}`, ok: false })
      void refetch()
    } finally {
      setPending((set) => {
        const next = new Set(set)
        next.delete(item.id)
        return next
      })
    }
  }

  return (
    <Show when={items().length > 0 || flash() || list.error}>
      <section
        aria-label={t("approvals.title")}
        style={{ "border-top": "1px solid var(--border-weak, #8883)", "padding-top": "6px", display: "flex", "flex-direction": "column", gap: "6px" }}
      >
        <Show when={items().length > 0}>
          <div style={{ "font-weight": 600 }}>
            {t("approvals.title")} ({items().length})
          </div>
          <For each={items()}>
            {(item) => (
              <ApprovalRow
                item={item}
                agentName={item.agentID ? (names().get(item.agentID) ?? item.agentID) : t("approvals.unknownAgent")}
                busy={pending().has(item.id)}
                t={t}
                onAnswer={(decision) => answer(item, decision)}
                onReview={() => props.openSession(item.sessionID)}
              />
            )}
          </For>
        </Show>
        <Show when={list.error}>
          <span style={{ color: "var(--text-critical, #d33)" }}>{errorText(list.error)}</span>
        </Show>
        <Show when={flash()}>
          {(f) => (
            <span
              role="status"
              style={{ color: f().ok ? "var(--text-weak, inherit)" : "var(--text-critical, #d33)", "font-size": "12px" }}
            >
              {f().text}
            </span>
          )}
        </Show>
      </section>
    </Show>
  )
}

function ApprovalRow(props: {
  item: Approval
  agentName: string
  busy: boolean
  t: (key: string) => string
  onAnswer: (decision: "once" | "deny") => void
  onReview: () => void
}) {
  const shell = () => SHELL_ACTIONS.has(props.item.action)
  return (
    <div style={{ display: "flex", "flex-direction": "column", gap: "4px", "padding-left": "6px", "border-left": "2px solid var(--icon-warning, #c80)" }}>
      <div>
        <span aria-hidden="true" style={{ color: "var(--icon-warning, #c80)" }}>
          ■{" "}
        </span>
        <span style={{ "font-weight": 600 }}>{props.agentName}</span>
        <span style={{ opacity: 0.6 }}> {props.item.action}</span>
      </div>
      <Show
        when={shell()}
        fallback={
          <code style={{ "word-break": "break-all", "font-size": "12px" }}>{props.item.resource}</code>
        }
      >
        <details open>
          <summary style={{ opacity: 0.8, "font-size": "12px" }}>{props.t("approvals.command")}</summary>
          <code style={{ display: "block", "white-space": "pre-wrap", "word-break": "break-all", "font-size": "12px" }}>
            {props.item.resource}
          </code>
        </details>
      </Show>
      <div style={{ display: "flex", gap: "6px", "flex-wrap": "wrap" }}>
        {/* Deny comes first in the order of focus, so Tab reaches it before Approve. */}
        <button onClick={() => props.onReview()}>{props.t("approvals.review")}</button>
        <button disabled={props.busy} onClick={() => props.onAnswer("deny")}>
          {props.t("approvals.deny")}
        </button>
        <button disabled={props.busy} onClick={() => props.onAnswer("once")}>
          {props.t("approvals.approve")}
        </button>
      </div>
    </div>
  )
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message)
  return String(err)
}
