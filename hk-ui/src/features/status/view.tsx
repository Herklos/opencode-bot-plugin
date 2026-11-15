// Status view: the lamp that marks each agent, and the live strip at the top of the roster.
// Status is never color alone: each lamp has its own shape and a text label.
import { For, type JSX } from "solid-js"
import type { AgentState, StatusSnapshot } from "../../model.ts"

const STATES: readonly AgentState[] = ["working", "waiting", "idle", "failed"]

// Shape per state, drawn in a 12 by 12 box:
// idle is a hollow ring, working a filled circle, waiting a square, failed a cross.
const SHAPE: Record<AgentState, { d: string; fill: string; stroke: string; width: number }> = {
  idle: { d: "M6 1.75a4.25 4.25 0 1 0 0 8.5a4.25 4.25 0 1 0 0-8.5z", fill: "none", stroke: "currentColor", width: 1.5 },
  working: { d: "M6 1.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9z", fill: "currentColor", stroke: "none", width: 0 },
  waiting: { d: "M2 2h8v8H2z", fill: "currentColor", stroke: "none", width: 0 },
  failed: { d: "M3 3L9 9M9 3L3 9", fill: "none", stroke: "currentColor", width: 1.8 },
}

// Host tokens first; the fallbacks are the v0 colors.
const STYLE = `
.hk-lamp { display: inline-flex; align-items: center; flex: none; line-height: 1; }
.hk-lamp svg { display: block; }
.hk-lamp[data-state="idle"] { color: var(--text-weak, #8a8a8a); }
.hk-lamp[data-state="working"] { color: var(--icon-success, #2f855a); }
.hk-lamp[data-state="waiting"] { color: var(--icon-warning, #b7791f); }
.hk-lamp[data-state="failed"] { color: var(--icon-critical, #c53030); }
@keyframes hk-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
.hk-lamp[data-state="working"] .hk-dot { animation: hk-pulse 2.4s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .hk-lamp[data-state="working"] .hk-dot { animation: none; }
}
.hk-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.hk-live { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; font-size: 0.9rem; }
.hk-live button {
  display: inline-flex; align-items: center; gap: 6px; padding: 2px 6px;
  background: none; border: 0; border-radius: 4px; color: inherit; font: inherit; cursor: pointer;
}
.hk-live button[aria-pressed="true"] { background: var(--surface-raised-base, rgba(127, 127, 127, 0.16)); }
.hk-live button:disabled { cursor: default; opacity: 0.6; }
.hk-live button:focus-visible { outline: 2px solid var(--border-focus, #3b82f6); outline-offset: 2px; }
.hk-live .hk-count { font-variant-numeric: tabular-nums; font-weight: 600; }
`

let styled = false

// Adds the stylesheet once. Does nothing outside a browser document.
function ensureStyles(): void {
  if (styled || typeof document === "undefined") return
  styled = true
  const el = document.createElement("style")
  el.id = "hk-status-styles"
  el.textContent = STYLE
  document.head.appendChild(el)
}

// One lamp. `label` is the state's text, read by screen readers; the shape carries it for sight.
export function Lamp(props: { state: AgentState | undefined; label: string }): JSX.Element {
  ensureStyles()
  const state = (): AgentState => props.state ?? "idle"
  return (
    <span class="hk-lamp" data-state={state()}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path
          class="hk-dot"
          d={SHAPE[state()].d}
          fill={SHAPE[state()].fill}
          stroke={SHAPE[state()].stroke}
          stroke-width={SHAPE[state()].width}
          stroke-linecap="round"
        />
      </svg>
      <span class="hk-sr">{props.label}</span>
    </span>
  )
}

// The live strip: one count per state. Each count is a button that filters the roster.
// `onFilter` receives the state. `active` marks the state the roster is filtered to.
export function LiveStrip(props: {
  status: StatusSnapshot | undefined
  t: (key: string) => string
  onFilter?: (state: AgentState) => void
  active?: AgentState
}): JSX.Element {
  ensureStyles()
  const counts = () => props.status?.live
  // Failed is shown only when there is something to report; the strip stays quiet otherwise.
  const visible = () => STATES.filter((s) => s !== "failed" || (counts()?.failed ?? 0) > 0)
  return (
    <div class="hk-live">
      <For each={visible()}>
        {(state) => (
          <button
            type="button"
            disabled={!props.status}
            aria-pressed={props.active === state}
            onClick={() => props.onFilter?.(state)}
          >
            <Lamp state={state} label={props.t(`status.${state}`)} />
            <span class="hk-count">{counts() ? counts()![state] : "–"}</span>
            <span aria-hidden="true">{props.t(`status.${state}`)}</span>
          </button>
        )}
      </For>
    </div>
  )
}
