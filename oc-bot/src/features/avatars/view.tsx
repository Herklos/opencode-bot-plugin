// Agent avatar: the agent's picture when the repo has one (avatars/<id>.<ext>), otherwise a
// Threebot-style face whose eyes show the agent's state. Decorative: the name is always shown beside it.
import { createResource, Show, type JSX } from "solid-js"
import type { AgentState } from "../../model.ts"
import type { Api } from "../../gui/roster.tsx"
import { expressionFor, faceColor, type Expression } from "./face-model.ts"

// One request per agent per window. Cleared by the Reload button, so a new file shows up.
const cache = new Map<string, Promise<string | null>>()

export function clearAvatarCache(): void {
  cache.clear()
}

function load(api: () => Api, id: string): Promise<string | null> {
  const hit = cache.get(id)
  if (hit) return hit
  const pending = api()
    .agentAvatar({ id })
    .then((a) => a.dataUrl)
    .catch(() => null)
  cache.set(id, pending)
  return pending
}

const STYLE = `
.hk-face { display: block; flex: none; }
.hk-face-eye { fill: #fff; transform-box: fill-box; transform-origin: center; }
.hk-face-sleep { fill: none; stroke: #fff; stroke-width: 2.2; stroke-linecap: round; }
.hk-face-cross { stroke: #fff; stroke-width: 2.2; stroke-linecap: round; }
.hk-face[data-expr="sleep"] .hk-face-body { animation: hk-breathe 5s ease-in-out infinite; }
.hk-face[data-expr="awake"] .hk-face-eye { animation: hk-blink 4s ease-in-out infinite; }
.hk-face[data-expr="alert"] .hk-face-eye { animation: hk-bob 1.4s ease-in-out infinite; }
@keyframes hk-blink { 0%, 90%, 100% { transform: scaleY(1); } 94% { transform: scaleY(0.1); } }
@keyframes hk-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-1.5px); } }
@keyframes hk-breathe { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.03); } }
@media (prefers-reduced-motion: reduce) { .hk-face * { animation: none !important; } }
`

let styled = false

function ensureStyles(): void {
  if (styled || typeof document === "undefined") return
  styled = true
  const el = document.createElement("style")
  el.id = "hk-face-styles"
  el.textContent = STYLE
  document.head.appendChild(el)
}

// The face alone. Its eyes follow the expression; its colour follows the id.
export function Face(props: { id: string; state?: AgentState; size: number }): JSX.Element {
  ensureStyles()
  const expr = (): Expression => expressionFor(props.state)
  return (
    <svg class="hk-face" data-expr={expr()} width={props.size} height={props.size} viewBox="0 0 48 48" aria-hidden="true">
      <g class="hk-face-body">
        <circle cx="24" cy="24" r="22" fill={faceColor(props.id)} />
        {expr() === "sleep" ? (
          <>
            <path class="hk-face-sleep" d="M14.5 25 Q18 21.5 21.5 25" />
            <path class="hk-face-sleep" d="M26.5 25 Q30 21.5 33.5 25" />
          </>
        ) : expr() === "dead" ? (
          <>
            <path class="hk-face-cross" d="M14.5 18.5 L21.5 27 M21.5 18.5 L14.5 27" />
            <path class="hk-face-cross" d="M26.5 18.5 L33.5 27 M33.5 18.5 L26.5 27" />
          </>
        ) : (
          <>
            <rect class="hk-face-eye" x={expr() === "alert" ? 15.5 : 16} y={expr() === "alert" ? 15.5 : 18} width="6" height={expr() === "alert" ? 14 : 11} rx="3" />
            <rect class="hk-face-eye" x={expr() === "alert" ? 26.5 : 26} y={expr() === "alert" ? 15.5 : 18} width="6" height={expr() === "alert" ? 14 : 11} rx="3" />
          </>
        )}
      </g>
    </svg>
  )
}

// The picture when there is one, the face otherwise.
export function Avatar(props: { id: string; name: string; api: () => Api; size?: number; state?: AgentState }): JSX.Element {
  const [src] = createResource(() => props.id, (id) => load(props.api, id))
  const size = () => props.size ?? 28
  return (
    <Show
      when={src()}
      fallback={<Face id={props.id} state={props.state} size={size()} />}
    >
      {(url) => (
        <span
          aria-hidden="true"
          style={{
            width: `${size()}px`,
            height: `${size()}px`,
            "border-radius": "50%",
            display: "inline-flex",
            overflow: "hidden",
            "flex-shrink": 0,
          }}
        >
          <img src={url()} alt="" style={{ width: "100%", height: "100%", "object-fit": "cover" }} />
        </span>
      )}
    </Show>
  )
}
