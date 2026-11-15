// How long ago a chat moved, in the short form a message list uses: "now", "5m", "2h", then the
// weekday within a week, then the date. Pure: the clock and the locale are arguments.
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function relativeTime(at: number | null, now: number, locale?: string): string {
  if (at === null) return ""
  const diff = now - at
  if (diff < MINUTE) return "now"
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m`
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h`
  const date = new Date(at)
  if (diff < 7 * DAY) return new Intl.DateTimeFormat(locale, { weekday: "short" }).format(date)
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(date)
}
