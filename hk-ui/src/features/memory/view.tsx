// Memory section of an agent card (feature: memory). Read-only: the INDEX text and the
// recent logs that mention the agent. A log's body loads when its title is pressed.
import { createResource, createSignal, For, Show, type JSX } from "solid-js"
import type { Api } from "../../gui/roster.tsx"

// Lines of INDEX.md shown before the expand control.
const FOLD_LINES = 40

const CSS = `
.hk-memory { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--border-weak, #8883); font-size: 0.9rem; }
.hk-memory-title { font-weight: 600; }
.hk-memory-meta { color: var(--text-weak, #888); font-size: 0.8rem; }
.hk-memory-error { color: var(--text-critical, #d33); }
.hk-memory-text { margin: 0; font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
.hk-memory-logs { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
.hk-memory-log { display: flex; flex-direction: column; gap: 2px; }
.hk-memory-link { align-self: flex-start; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
.hk-memory button:focus-visible { outline: 2px solid var(--border-focus, currentColor); outline-offset: 2px; border-radius: 2px; }
@media (prefers-reduced-motion: reduce) { .hk-memory * { transition: none !important; animation: none !important; } }
`

export function MemorySection(props: { id: string; api: () => Api; t: (key: string) => string }): JSX.Element {
  const t = props.t
  const [index] = createResource(() => props.id, (id) => props.api().memoryIndex({ id }))
  const [logs] = createResource(() => props.id, (id) => props.api().logsRecent({ id }))
  const [openPath, setOpenPath] = createSignal<string | undefined>(undefined)
  const [body] = createResource(openPath, (path) => props.api().logsRead({ path }))
  const [expanded, setExpanded] = createSignal(false)

  const toggleLog = (path: string) => setOpenPath(openPath() === path ? undefined : path)

  return (
    <section class="hk-memory" aria-label={t("memory.title")}>
      <style>{CSS}</style>

      <div class="hk-memory-title">{t("memory.title")}</div>
      <Show when={index.loading}>
        <span class="hk-memory-meta">{t("roster.loading")}</span>
      </Show>
      <Show when={index.error}>
        <span class="hk-memory-error">{errorText(index.error)}</span>
      </Show>
      <Show when={index()}>
        {(idx) => (
          <Show
            when={idx().exists}
            fallback={
              <div>
                <div>{t("memory.empty")}</div>
                <code class="hk-memory-meta">{idx().folder}</code>
              </div>
            }
          >
            <Show when={idx().text !== ""} fallback={<div class="hk-memory-meta">{t("memory.noIndex")}</div>}>
              <IndexText
                text={idx().text}
                truncated={idx().truncated}
                expanded={expanded()}
                onToggle={() => setExpanded(!expanded())}
                t={t}
              />
            </Show>
          </Show>
        )}
      </Show>

      <div class="hk-memory-title">{t("memory.logs")}</div>
      <Show when={logs.loading}>
        <span class="hk-memory-meta">{t("roster.loading")}</span>
      </Show>
      <Show when={logs.error}>
        <span class="hk-memory-error">{errorText(logs.error)}</span>
      </Show>
      <Show when={logs()}>
        {(list) => (
          <Show when={list().items.length > 0} fallback={<div class="hk-memory-meta">{t("memory.noLogs")}</div>}>
            <ul class="hk-memory-logs">
              <For each={list().items}>
                {(log) => {
                  const isOpen = () => openPath() === log.path
                  return (
                    <li class="hk-memory-log">
                      <button
                        type="button"
                        class="hk-memory-link"
                        aria-expanded={isOpen() ? "true" : "false"}
                        onClick={() => toggleLog(log.path)}
                      >
                        {log.title}
                      </button>
                      <Show when={log.date}>
                        <span class="hk-memory-meta">{log.date}</span>
                      </Show>
                      <Show when={isOpen()}>
                        <Show when={!body.loading} fallback={<span class="hk-memory-meta">{t("roster.loading")}</span>}>
                          <Show when={body.error}>
                            <span class="hk-memory-error">{errorText(body.error)}</span>
                          </Show>
                          <Show when={body()}>
                            {(b) => (
                              <>
                                <pre class="hk-memory-text">{b().text}</pre>
                                <Show when={b().truncated}>
                                  <span class="hk-memory-meta">{t("memory.logCut")}</span>
                                </Show>
                              </>
                            )}
                          </Show>
                        </Show>
                      </Show>
                    </li>
                  )
                }}
              </For>
            </ul>
          </Show>
        )}
      </Show>
    </section>
  )
}

function IndexText(props: {
  text: string
  truncated: boolean
  expanded: boolean
  onToggle: () => void
  t: (key: string) => string
}): JSX.Element {
  const lines = () => props.text.split("\n")
  const folded = () => lines().length > FOLD_LINES
  const shown = () => (props.expanded || !folded() ? props.text : lines().slice(0, FOLD_LINES).join("\n"))
  return (
    <>
      <pre class="hk-memory-text">{shown()}</pre>
      <Show when={folded()}>
        <button type="button" style={{ "align-self": "flex-start" }} onClick={props.onToggle}>
          {props.expanded ? props.t("memory.collapse") : props.t("memory.expand")}
        </button>
      </Show>
      <Show when={props.truncated}>
        <span class="hk-memory-meta">{props.t("memory.truncated")}</span>
      </Show>
    </>
  )
}

// Same behavior as roster.tsx's errorText. Copied, not imported: roster imports this file.
function errorText(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message)
  return String(err)
}
