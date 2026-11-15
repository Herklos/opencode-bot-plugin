// Agent avatar: the agent's image when the repo has one (avatars/<id>.<ext>), otherwise its
// initials on a neutral disc. Decorative: the agent's name is always shown next to it.
import { createResource, Show, type JSX } from "solid-js"
import type { Api } from "../../gui/roster.tsx"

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

export function initialsOf(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean)
  const first = words[0]?.[0] ?? "?"
  const second = words.length > 1 ? words[words.length - 1][0] : ""
  return (first + second).toUpperCase()
}

export function Avatar(props: { id: string; name: string; api: () => Api; size?: number }): JSX.Element {
  const [src] = createResource(() => props.id, (id) => load(props.api, id))
  const size = () => props.size ?? 28
  return (
    <span
      aria-hidden="true"
      style={{
        width: `${size()}px`,
        height: `${size()}px`,
        "border-radius": "50%",
        display: "inline-flex",
        "align-items": "center",
        "justify-content": "center",
        overflow: "hidden",
        "flex-shrink": 0,
        background: "var(--surface-raised-base, #3333)",
        "font-size": `${Math.round(size() * 0.38)}px`,
        "font-weight": 600,
        "letter-spacing": "0.02em",
      }}
    >
      <Show when={src()} fallback={<span style={{ opacity: 0.8 }}>{initialsOf(props.name)}</span>}>
        {(url) => <img src={url()} alt="" style={{ width: "100%", height: "100%", "object-fit": "cover" }} />}
      </Show>
    </span>
  )
}
