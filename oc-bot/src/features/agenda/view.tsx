// Agenda panel: the next runs, then schedules with no next run, then paused and draft ones.
// Read-only. Polls every 60 seconds; the timer stops when the panel unmounts.
// Layout follows the v0.2 plan (§2.4): a ledger of rows, no cards. Status is a shape plus a
// text label, never color alone. The view has no motion and no focusable controls, so it
// needs no reduced-motion rule.
import { createResource, For, onCleanup, Show, type JSX } from "solid-js"
import type { Agenda, ScheduleItem } from "../../model.ts"
import type { Api } from "../../gui/roster.tsx"

const POLL_MS = 60_000

// English copy used until the matching keys exist in the plugin's copy table (gui.tsx).
// Required keys: agenda.empty, agenda.zone, agenda.next, agenda.noRun, agenda.paused,
// agenda.noAgent, agenda.problems, agenda.problem, agenda.outcome.ok, agenda.outcome.failed,
// agenda.outcome.never, agenda.loading.
const FALLBACK: Record<string, string> = {
  "agenda.empty": "No schedules yet.",
  "agenda.zone": "Times in",
  "agenda.next": "Next runs",
  "agenda.noRun": "No next run",
  "agenda.paused": "Paused",
  "agenda.noAgent": "No agent",
  "agenda.problems": "Problems in the repo. The rest still loads.",
  "agenda.problem": "This file could not be read:",
  "agenda.outcome.ok": "Last run ok",
  "agenda.outcome.failed": "Last run failed",
  "agenda.outcome.never": "Never ran",
  "agenda.loading": "Loading…",
}

export function AgendaView(props: { api: () => Api; t: (key: string) => string }): JSX.Element {
  const text = (key: string): string => {
    const value = props.t(key)
    return value && value !== key ? value : (FALLBACK[key] ?? key)
  }

  const [data, { refetch }] = createResource(() => props.api().agenda({}))
  const timer = setInterval(() => void refetch(), POLL_MS)
  onCleanup(() => clearInterval(timer))

  // Reading the resource while it is in error throws, so read it only when there is no error.
  const view = (): Agenda | undefined => (data.error ? undefined : data())
  const items = (): ScheduleItem[] => view()?.items ?? []
  const scheduled = () => items().filter((item) => !item.paused && item.nextRun !== null)
  const unscheduled = () => items().filter((item) => !item.paused && item.nextRun === null)
  const paused = () => items().filter((item) => item.paused)

  return (
    <div style={{ padding: "12px", display: "flex", "flex-direction": "column", gap: "12px", "font-size": "0.9rem" }}>
      <div style={{ display: "flex", "flex-direction": "column", gap: "2px" }}>
        <h3 style={{ margin: 0, "font-size": "1.15rem", "font-weight": 600 }}>{props.t("agenda.title")}</h3>
        <Show when={view()}>
          {(v) => (
            <span style={{ color: "var(--text-weak, #888)", "font-size": "0.8rem" }}>
              {text("agenda.zone")} <code>{v().zone}</code>
            </span>
          )}
        </Show>
      </div>

      <Show when={data.error}>
        <span style={{ color: "var(--text-critical, #d33)" }}>{errorText(data.error)}</span>
      </Show>

      <Show when={!data.error && !view()}>
        <span style={{ color: "var(--text-weak, #888)" }}>{text("agenda.loading")}</span>
      </Show>

      <Show when={(view()?.problems.length ?? 0) > 0}>
        <div style={{ display: "flex", "flex-direction": "column", gap: "4px" }}>
          <strong style={{ "font-weight": 600 }}>{text("agenda.problems")}</strong>
          <For each={view()?.problems ?? []}>
            {(problem) => (
              <div style={{ display: "flex", gap: "8px", "align-items": "baseline" }}>
                <CrossMark />
                <span>
                  <code>{problem.path}</code>
                  <br />
                  <span style={{ color: "var(--text-weak, #888)" }}>
                    {text("agenda.problem")} {problem.message}
                  </span>
                </span>
              </div>
            )}
          </For>
        </div>
      </Show>

      <Show when={view() && items().length === 0 && (view()?.problems.length ?? 0) === 0}>
        <span style={{ color: "var(--text-weak, #888)" }}>{text("agenda.empty")}</span>
      </Show>

      <Show when={scheduled().length > 0}>
        <Group title={text("agenda.next")}>
          <For each={scheduled()}>{(item) => <Row item={item} zone={view()?.zone ?? "UTC"} text={text} />}</For>
        </Group>
      </Show>

      <Show when={unscheduled().length > 0}>
        <Group title={text("agenda.noRun")}>
          <For each={unscheduled()}>{(item) => <Row item={item} zone={view()?.zone ?? "UTC"} text={text} />}</For>
        </Group>
      </Show>

      <Show when={paused().length > 0}>
        <Group title={text("agenda.paused")}>
          <For each={paused()}>{(item) => <Row item={item} zone={view()?.zone ?? "UTC"} text={text} />}</For>
        </Group>
      </Show>
    </div>
  )
}

function Group(props: { title: string; children: JSX.Element }): JSX.Element {
  return (
    <section style={{ display: "flex", "flex-direction": "column", gap: "4px", "border-top": "1px solid var(--border-weak, #8883)", "padding-top": "8px" }}>
      <h4 style={{ margin: 0, "font-size": "0.9rem", "font-weight": 600 }}>{props.title}</h4>
      <ul style={{ margin: 0, padding: 0, "list-style": "none", display: "flex", "flex-direction": "column", gap: "6px" }}>{props.children}</ul>
    </section>
  )
}

function Row(props: { item: ScheduleItem; zone: string; text: (key: string) => string }): JSX.Element {
  const outcome = () => props.item.lastOutcome
  return (
    <li
      style={{
        display: "grid",
        "grid-template-columns": "auto 1fr auto",
        gap: "2px 12px",
        "align-items": "baseline",
      }}
    >
      <span style={{ "font-variant-numeric": "tabular-nums", "white-space": "nowrap", color: "var(--text-base, inherit)" }}>
        <Show when={props.item.nextRun} fallback={<span style={{ color: "var(--text-weak, #888)" }}>{"—"}</span>}>
          {(iso) => <time datetime={iso()}>{formatRun(iso(), props.zone)}</time>}
        </Show>
      </span>
      <span style={{ "min-width": 0, "overflow-wrap": "anywhere" }}>
        <span style={{ "font-weight": 500 }}>{props.item.title}</span>
        <br />
        <span style={{ color: "var(--text-weak, #888)", "font-size": "0.8rem" }}>
          <Show when={props.item.agentID} fallback={props.text("agenda.noAgent")}>
            {(id) => <code>{id()}</code>}
          </Show>
          <Show when={props.item.when}>{(when) => <span> {when()}</span>}</Show>
        </span>
      </span>
      <Outcome value={outcome()} label={props.text(`agenda.outcome.${outcome()}`)} />
    </li>
  )
}

function Outcome(props: { value: "ok" | "failed" | "never"; label: string }): JSX.Element {
  return (
    <span style={{ display: "inline-flex", gap: "6px", "align-items": "center", "white-space": "nowrap", color: "var(--text-weak, #888)", "font-size": "0.8rem" }}>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <Show when={props.value === "ok"}>
          <circle cx="5" cy="5" r="4" fill="var(--icon-success, #2a7)" />
        </Show>
        <Show when={props.value === "failed"}>
          <path d="M2 2 L8 8 M8 2 L2 8" stroke="var(--icon-critical, #d33)" stroke-width="1.6" stroke-linecap="round" fill="none" />
        </Show>
        <Show when={props.value === "never"}>
          <circle cx="5" cy="5" r="3.4" fill="none" stroke="var(--text-weak, #888)" stroke-width="1.2" />
        </Show>
      </svg>
      <span>{props.label}</span>
    </span>
  )
}

function CrossMark(): JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ "flex-shrink": 0, "margin-top": "4px" }}>
      <path d="M2 2 L8 8 M8 2 L2 8" stroke="var(--icon-critical, #d33)" stroke-width="1.6" stroke-linecap="round" fill="none" />
    </svg>
  )
}

// Time in the operator's zone, e.g. "Mon 16 Nov, 05:00".
function formatRun(iso: string, zone: string): string {
  const date = new Date(iso)
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: zone,
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date)
  } catch {
    return date.toISOString()
  }
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message)
  return String(err)
}
