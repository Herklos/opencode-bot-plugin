// Team header action: opens the team's room in the main view.
import { createSignal, Show, type JSX } from "solid-js"
import type { Api } from "../../gui/roster.tsx"

export function RoomButton(props: {
  team: string
  api: () => Api
  t: (key: string) => string
  openSession: (sessionID: string) => boolean
}): JSX.Element {
  const [busy, setBusy] = createSignal(false)
  const [message, setMessage] = createSignal("")
  const [failed, setFailed] = createSignal(false)

  const open = async () => {
    if (busy()) return
    setBusy(true)
    setMessage("")
    setFailed(false)
    try {
      const r = await props.api().roomOpen({ team: props.team })
      const shown = props.openSession(r.sessionID)
      setMessage(shown ? props.t("room.opened") : `${props.t("room.notInView")} ${r.title}`)
    } catch (err) {
      setFailed(true)
      setMessage(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <span style={{ display: "flex", "flex-direction": "column", "align-items": "flex-end", gap: "2px" }}>
      <button
        type="button"
        aria-busy={busy()}
        disabled={busy()}
        onClick={open}
        style={{ "font-size": "0.8rem", color: "var(--text-base, inherit)" }}
      >
        {busy() ? props.t("room.opening") : props.t("room.open")}
      </button>
      <Show when={message()}>
        <span
          role="status"
          style={{
            "font-size": "0.8rem",
            color: failed() ? "var(--icon-critical, #d33)" : "var(--text-weak, inherit)",
            "text-align": "right",
          }}
        >
          {message()}
        </span>
      </Show>
    </span>
  )
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message)
  return String(err)
}
