// Header of an oc-bot chat: the bot's face, name and state, centred over the chat, like the
// name pill of a messaging app. It draws nothing in other sessions and while the chat is hidden.
import { createResource, onCleanup, Show, type JSX } from "solid-js"
import type { ChatInfo } from "../../model.ts"
import type { Api } from "../../gui/roster.tsx"
import { Avatar } from "../avatars/view.tsx"

const POLL_MS = 5000

const STYLE = `
.hk-chat-head { display: inline-flex; align-items: center; gap: 8px; padding: 3px 12px 3px 3px; border-radius: 999px; border: 1px solid var(--border-weak, #8883); font-size: 13px; font-weight: 600; max-width: 100%; }
.hk-chat-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hk-chat-state { display: inline-flex; align-items: center; gap: 5px; font-weight: 400; opacity: 0.7; white-space: nowrap; }
.hk-chat-state[data-state="waiting"] { color: var(--icon-warning, #b7791f); opacity: 1; }
.hk-chat-state[data-state="failed"] { color: var(--icon-critical, #c53030); opacity: 1; }
.hk-chat-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.hk-chat-state[data-state="working"] .hk-chat-dot { animation: hk-chat-pulse 1.6s ease-in-out infinite; }
@keyframes hk-chat-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }
@media (prefers-reduced-motion: reduce) { .hk-chat-state .hk-chat-dot { animation: none !important; } }
`

let styled = false

function ensureStyles(): void {
  if (styled || typeof document === "undefined") return
  styled = true
  const el = document.createElement("style")
  el.id = "hk-chat-header-styles"
  el.textContent = STYLE
  document.head.appendChild(el)
}

export function ChatHeader(props: {
  sessionID: () => string
  active: () => boolean
  api: () => Api
  t: (key: string) => string
}): JSX.Element {
  ensureStyles()
  const [info, { refetch }] = createResource(
    () => (props.active() ? props.sessionID() : undefined),
    (sessionID) => props.api().chatInfo({ sessionID }),
  )
  const timer = setInterval(() => {
    if (props.active()) void refetch()
  }, POLL_MS)
  onCleanup(() => clearInterval(timer))

  const shown = (): ChatInfo | undefined => {
    if (info.error) return undefined
    const value = info()
    return value && value.kind !== "none" && value.target && value.name ? value : undefined
  }

  return (
    <Show when={shown()}>
      {(chat) => (
        <span class="hk-chat-head" role="status" aria-label={`${chat().name}, ${props.t(`status.${chat().state}`)}`}>
          <Avatar id={chat().target ?? chat().sessionID} name={chat().name ?? ""} api={props.api} size={24} state={chat().state} />
          <span class="hk-chat-name">{chat().name}</span>
          <Show when={chat().state !== "idle"}>
            <span class="hk-chat-state" data-state={chat().state} aria-hidden="true">
              <span class="hk-chat-dot" />
              {props.t(`status.${chat().state}`)}
            </span>
          </Show>
        </span>
      )}
    </Show>
  )
}
