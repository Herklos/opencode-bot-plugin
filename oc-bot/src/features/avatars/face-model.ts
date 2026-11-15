// The face of an agent that has no picture: a coloured ball with two eyes, the way Threebot draws
// its Bots. The colour comes from the agent id, so it never changes. The eyes show the state:
// closed when idle, open and blinking while working, wide when it waits for you, crossed on failure.
import type { AgentState } from "../../model.ts"

// Same family as the Threebot palette: teal, pink, purple, blue, orange, green.
export const FACE_COLORS = ["#2BB6A3", "#FF4D9D", "#7C5CFF", "#2F6FED", "#F26B38", "#2EBD6B"] as const

export type Expression = "sleep" | "awake" | "alert" | "dead"

// FNV-1a, 32 bits: a small, stable hash of the id.
export function hashID(id: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

export function faceColor(id: string): string {
  return FACE_COLORS[hashID(id) % FACE_COLORS.length]
}

export function expressionFor(state: AgentState | undefined): Expression {
  switch (state) {
    case "working":
      return "awake"
    case "waiting":
      return "alert"
    case "failed":
      return "dead"
    default:
      return "sleep"
  }
}
