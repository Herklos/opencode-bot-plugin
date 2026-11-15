// Window part of oc-bot (./gui-experimental). Runs in every OpenCode Desktop window.
// Entry point: default-exports Plugin.define from the GUI SDK. Built with vite (see vite.config.ts).
import { createResource, Show } from "solid-js"
import { Command, ComposerPill, MenuItem, Panel, Plugin, SettingsPage, Slot, type PanelTab } from "@opencode/plugin/gui"
import { createChatPill } from "./features/chats/pill.ts"
import { ChatHeader } from "./features/chats/header.tsx"
import { HkUi } from "./rpc.ts"
import { Roster, errorText, type Api } from "./gui/roster.tsx"
import { AgendaView } from "./features/agenda/view.tsx"
import { openSessionInView, switchSessionInView } from "./features/navigation/open.ts"

const copy = {
  en: {
    "panel.title": "Bots",
    "menu.open": "Bots roster",
    "command.open": "Bots: open agents roster",
    "command.reload": "Bots: reload org files",
    "settings.title": "Bots",
    "settings.description": "Read-only view of the agents repository.",
    "settings.reload": "Reload org files",
    "settings.repo": "Repository",
    "settings.missing": "missing",
    "settings.counts": "Teams / agents / workers / errors",
    "settings.ok": "ok",
    "settings.problems": "problems",
    "roster.reload": "Reload",
    "roster.search": "Search bots",
    "roster.pinned": "Pinned bots",
    "chats.agent": "Agent",
    "chats.room": "Room",
    "pill.openRoster": "Open the roster",
    "pill.workers": "workers running",
    "pill.waiting": "waiting for you",
    "pill.noApprovals": "No approvals waiting",
    "roster.notInView": "Chat is ready. Find it in the session list:",
    "status.idle": "Idle",
    "status.working": "Working",
    "status.waiting": "Waiting",
    "status.failed": "Failed",
    "agenda.title": "Agenda",
    "menu.agenda": "Bots agenda",
    "command.agenda": "Bots: open agenda",
    "roster.reloading": "Reloading…",
    "roster.reloaded": "Reloaded.",
    "roster.loading": "Loading…",
    "roster.opening": "Opening chat…",
    "roster.created": "Created chat",
    "roster.reused": "Opened chat",
    "roster.chat": "Open chat",
    "roster.openChatHint": "Opens the latest chat with this agent. A new chat starts only when there is none.",
    "roster.errors": "Problems in the repo (the rest still loads):",
    "roster.unassigned": "Unassigned",
    "roster.incomplete": "incomplete",
    "card.id": "Id",
    "card.model": "Model",
    "card.mode": "Mode",
    "card.team": "Team",
    "card.reportsTo": "Reports to",
    "card.autonomy": "Autonomy",
    "card.toolProfile": "Tool profile",
    "card.harness": "Harness profile",
    "card.memory": "Memory",
    "card.present": "present",
    "card.missing": "missing",
    "card.source": "Agent file",
    "card.copyPath": "Copy file path",
    "roster.workers": "Running or available workers for this agent",
    "roster.workersShort": "workers",
    "approvals.title": "Approvals",
    "approvals.approve": "Approve",
    "approvals.deny": "Deny",
    "approvals.review": "Review",
    "approvals.approved": "Approved.",
    "approvals.denied": "Denied.",
    "approvals.failed": "The request could not be answered. Try again.",
    "approvals.command": "Full command",
    "approvals.unknownAgent": "Unknown agent",
    "room.open": "Open room",
    "room.opening": "Opening room…",
    "room.opened": "Room opened.",
    "room.notInView": "Room is ready. Find it in the session list:",
    "memory.title": "Memory",
    "memory.logs": "Recent logs",
    "memory.empty": "No memory folder yet.",
    "memory.noIndex": "No INDEX.md in this folder yet.",
    "memory.noLogs": "No logs mention this agent yet.",
    "memory.expand": "Show all",
    "memory.collapse": "Show less",
    "memory.truncated": "Cut at 2000 characters. The full file is in the repo.",
    "memory.logCut": "Cut at 8000 characters. The full log is in the repo.",
    "agenda.empty": "No schedules yet.",
    "agenda.zone": "Times are in your time zone.",
    "agenda.next": "Next run",
    "agenda.noRun": "No next run",
    "agenda.paused": "Paused",
    "agenda.noAgent": "No agent",
    "agenda.problems": "Problems in the schedules folder. The rest still loads.",
    "agenda.problem": "This file could not be read.",
    "agenda.outcome.ok": "ok",
    "agenda.outcome.failed": "failed",
    "agenda.outcome.never": "never run",
    "agenda.loading": "Loading…",
  },
} as const

export default Plugin.define({
  i18n: copy,
  setup(ctx) {
    const t = (key: string) => ctx.t(key)
    const api = (): Api => ctx.client.rpc(HkUi) as unknown as Api
    const copyText = (text: string) => ctx.system.copy(text)
    const panelKey = `${ctx.id}:roster`

    const tab: PanelTab = {
      id: "roster",
      get title() {
        return t("panel.title")
      },
      closable: "compact",
      fallback: true,
    }

    ctx.add(Panel, {
      id: "roster",
      region: "side",
      mobile: {
        get title() {
          return t("panel.title")
        },
        order: 45,
        kind: "menu",
        icon: "file-tree",
      },
      list: (input) => (input.open.includes("roster") ? [tab] : []),
      render: () => (
        <Roster
          api={api}
          t={t}
          copy={copyText}
          openSession={(id) => openSessionInView(ctx, id)}
          switchSession={(id) => switchSessionInView(ctx, id)}
          current={() => ctx.sessions.current()?.id}
        />
      ),
    })

    const agendaTab: PanelTab = {
      id: "agenda",
      get title() {
        return t("agenda.title")
      },
      closable: "compact",
      fallback: false,
    }

    ctx.add(Panel, {
      id: "agenda",
      region: "side",
      mobile: {
        get title() {
          return t("agenda.title")
        },
        order: 46,
        kind: "menu",
        icon: "lock",
      },
      list: (input) => (input.open.includes("agenda") ? [agendaTab] : []),
      render: () => <AgendaView api={api} t={t} />,
    })

    ctx.add(MenuItem, (): MenuItem => {
      const session = ctx.sessions.current()
      return {
        menu: "session.panel",
        id: "agenda",
        title: t("menu.agenda"),
        icon: "lock",
        opened: !!session && ctx.layout.state(`${ctx.id}:agenda`, session) !== "closed",
        run: () => {
          const current = ctx.sessions.current()
          if (current) ctx.layout.open(`${ctx.id}:agenda`, current)
        },
      }
    })

    // "+" menu in the session side panel: opens the roster.
    ctx.add(MenuItem, (): MenuItem => {
      const session = ctx.sessions.current()
      return {
        menu: "session.panel",
        id: "open",
        title: t("menu.open"),
        icon: "folder",
        opened: !!session && ctx.layout.state(panelKey, session) !== "closed",
        run: () => {
          const current = ctx.sessions.current()
          if (current) ctx.layout.open(panelKey, current)
        },
      }
    })

    ctx.add(Command, () => ({
      id: "open",
      title: t("command.open"),
      enabled: !!ctx.sessions.current(),
      run: () => {
        const session = ctx.sessions.current()
        if (session) ctx.layout.open(panelKey, session)
      },
    }))

    ctx.add(Command, () => ({
      id: "reload",
      title: t("command.reload"),
      run: () => {
        void api()
          .reload({})
          .catch((err) => console.error("oc-bot reload failed", errorText(err)))
      },
    }))

    const chat = createChatPill({
      api,
      t,
      openRoster: () => {
        const session = ctx.sessions.current()
        if (session) ctx.layout.open(panelKey, session)
      },
    })
    ctx.add(ComposerPill, chat.pill)

    // The name pill above the chat: the bot's face, name and state.
    ctx.add(Slot, {
      at: "session.header",
      render: (input) => (
        <ChatHeader
          sessionID={() => input.session.id}
          active={() => input.active}
          api={api}
          t={t}
        />
      ),
    })

    ctx.add(SettingsPage, {
      id: "oc-bot",
      icon: "server",
      get title() {
        return t("settings.title")
      },
      entries: [{ id: "oc-bot-repo", title: t("settings.repo") }],
      render: () => <SettingsView api={api} t={t} copy={copyText} />,
    })

    return () => chat.dispose()
  },
})

function SettingsView(props: { api: () => Api; t: (key: string) => string; copy: (text: string) => Promise<void> }) {
  const [health, { refetch }] = createResource(() => 0, () => props.api().reload({}))
  const reload = async () => {
    await refetch()
  }
  return (
    <div style={{ padding: "12px", display: "flex", "flex-direction": "column", gap: "8px", "font-size": "13px" }}>
      <div style={{ "font-weight": 600 }}>{props.t("settings.title")}</div>
      <div style={{ opacity: 0.7 }}>{props.t("settings.description")}</div>
      <Show when={health()}>
        {(h) => (
          <>
            <div>
              {props.t("settings.repo")}: <code>{h().repo || props.t("settings.missing")}</code>{" "}
              {h().repoExists ? "" : `(${props.t("settings.missing")})`}
            </div>
            <div>
              {props.t("settings.counts")}: {h().teams} / {h().agents} / {h().workers} / {h().errors}
            </div>
            <div>{h().ok ? props.t("settings.ok") : props.t("settings.problems")}</div>
          </>
        )}
      </Show>
      <Show when={health.error}>
        <span style={{ color: "var(--text-critical, #d33)" }}>{errorText(health.error)}</span>
      </Show>
      <button style={{ "align-self": "flex-start" }} onClick={reload}>
        {props.t("settings.reload")}
      </button>
    </div>
  )
}
