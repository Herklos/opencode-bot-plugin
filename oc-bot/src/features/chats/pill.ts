// Composer pill for oc-bot chats: shows the agent or room behind the open session, its
// state, running workers, and waiting approvals, in the row above the composer.
// It appears only in agent and room sessions; other sessions show nothing.
import { createSignal } from "solid-js"
import type { ComposerPill, ComposerPillRow, ComposerPillTone } from "@opencode/plugin/gui"
import type { ChatInfo } from "../../model.ts"
import type { Api } from "../../gui/roster.tsx"

const POLL_MS = 10_000

interface Entry {
  info: ChatInfo
  pending: number
}

export interface ChatPillDeps {
  api: () => Api
  t: (key: string) => string
  // Opens the roster side panel.
  openRoster: () => void
}

export function createChatPill(deps: ChatPillDeps): { pill: ComposerPill; dispose: () => void } {
  const [entries, setEntries] = createSignal<Record<string, Entry>>({})
  const inflight = new Set<string>()

  const refresh = async (sessionID: string) => {
    if (inflight.has(sessionID)) return
    inflight.add(sessionID)
    try {
      const api = deps.api()
      const [info, approvals] = await Promise.all([
        api.chatInfo({ sessionID }),
        api.approvalsList({}),
      ])
      const pending = approvals.items.filter((a) => a.sessionID === sessionID).length
      setEntries((prev) => ({ ...prev, [sessionID]: { info, pending } }))
    } catch {
      // Keep the last known entry; the next poll tries again.
    } finally {
      inflight.delete(sessionID)
    }
  }

  // Refresh every session the pill has seen, so state and approvals stay current.
  const timer = setInterval(() => {
    for (const id of Object.keys(entries())) void refresh(id)
  }, POLL_MS)

  const pill: ComposerPill = {
    id: "chat",
    order: 10,
    show: (input) => {
      const id = input.session.id
      const entry = entries()[id]
      if (!entry) {
        void refresh(id)
        return undefined
      }
      const { info, pending } = entry
      if (info.kind === "none" || !info.name) return undefined

      const t = deps.t
      const rows: ComposerPillRow[] = [
        { id: "roster", label: t("pill.openRoster"), run: () => deps.openRoster() },
        { id: "state", label: t(`status.${info.state}`) },
        { id: "workers", label: `${info.workers} ${t("pill.workers")}` },
        {
          id: "approvals",
          label: pending > 0 ? `${pending} ${t("pill.waiting")}` : t("pill.noApprovals"),
          tone: pending > 0 ? "warning" : undefined,
        },
      ]
      return {
        label: info.name,
        icon: "server",
        tone: toneOf(info.state),
        title: info.kind === "room" ? t("chats.room") : t("chats.agent"),
        rows,
      }
    },
  }

  return { pill, dispose: () => clearInterval(timer) }
}

function toneOf(state: ChatInfo["state"]): ComposerPillTone | undefined {
  if (state === "working") return "success"
  if (state === "waiting") return "warning"
  if (state === "failed") return "danger"
  return undefined
}
