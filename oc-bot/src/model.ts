// Shared data shapes. Used by the server part (org loader, RPC handlers, feature modules)
// and by the window (rendering). Keep this file free of runtime imports other than zod.
import { z } from "zod"

export const FileError = z.object({ path: z.string(), message: z.string() })

export const AgentKind = z.enum(["primary", "chief", "specialist"])

export const AgentRef = z.object({
  id: z.string(),
  name: z.string(),
  role: z.string().nullable(),
  kind: AgentKind,
  reportsTo: z.string().nullable(),
  // Number of hidden worker subagents this agent can spawn.
  workers: z.number().int().nonnegative(),
  // False when the agent file exists but its org record does not, or the reverse.
  complete: z.boolean(),
})

export const Subteam = z.object({
  id: z.string(),
  name: z.string(),
  agents: z.array(AgentRef),
})

export const Team = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  chief: z.string().nullable(),
  mission: z.string(),
  agents: z.array(AgentRef),
  subteams: z.array(Subteam),
})

export const Tree = z.object({
  teams: z.array(Team),
  unassigned: z.array(AgentRef),
  errors: z.array(FileError),
  loadedAt: z.string(),
})

export const AgentCard = z.object({
  id: z.string(),
  name: z.string(),
  role: z.string().nullable(),
  description: z.string(),
  mode: z.string(),
  model: z.string().nullable(),
  team: z.string().nullable(),
  subteam: z.string().nullable(),
  reportsTo: z.string().nullable(),
  autonomy: z.string().nullable(),
  toolProfile: z.string().nullable(),
  harnessProfile: z.string().nullable(),
  workers: z.array(z.string()),
  memory: z.object({ folder: z.string(), exists: z.boolean() }),
  source: z.object({ agentFile: z.string(), orgFile: z.string().nullable() }),
})

export const Health = z.object({
  ok: z.boolean(),
  repo: z.string(),
  repoExists: z.boolean(),
  teams: z.number().int(),
  agents: z.number().int(),
  workers: z.number().int(),
  errors: z.number().int(),
  loadedAt: z.string(),
})

export const OpenResult = z.object({
  sessionID: z.string(),
  created: z.boolean(),
  title: z.string(),
})

// ---- status (feature: status) ----

export const AgentState = z.enum(["idle", "working", "waiting", "failed"])

export const AgentStatus = z.object({
  state: AgentState,
  // Running hidden workers of this agent's sessions.
  workers: z.number().int().nonnegative(),
  since: z.string().nullable(),
  sessionID: z.string().nullable(),
})

export const StatusSnapshot = z.object({
  agents: z.record(z.string(), AgentStatus),
  live: z.object({
    working: z.number().int().nonnegative(),
    waiting: z.number().int().nonnegative(),
    idle: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
  }),
  updatedAt: z.string(),
})

// ---- approvals (feature: approvals) ----

export const Approval = z.object({
  id: z.string(),
  sessionID: z.string(),
  agentID: z.string().nullable(),
  action: z.string(),
  resource: z.string(),
  requestedAt: z.string(),
})

export const ApprovalList = z.object({ items: z.array(Approval) })

export const ApprovalReply = z.object({
  ok: z.literal(true),
  decision: z.enum(["once", "always", "deny"]),
})

// ---- memory and logs (feature: memory) ----

export const MemoryIndex = z.object({
  agentID: z.string(),
  folder: z.string(),
  exists: z.boolean(),
  text: z.string(),
  truncated: z.boolean(),
  bytes: z.number().int().nonnegative(),
})

export const LogEntry = z.object({
  path: z.string(),
  title: z.string(),
  date: z.string().nullable(),
})

export const LogList = z.object({ items: z.array(LogEntry) })

export const LogBody = z.object({
  path: z.string(),
  text: z.string(),
  truncated: z.boolean(),
})

// ---- rooms (feature: rooms) ----

export const RoomOpen = z.object({
  sessionID: z.string(),
  created: z.boolean(),
  title: z.string(),
  team: z.string(),
  lead: z.string().nullable(),
})

// ---- agenda (feature: agenda) ----

export const ScheduleItem = z.object({
  id: z.string(),
  agentID: z.string().nullable(),
  title: z.string(),
  kind: z.enum(["recurring", "oneshot", "event"]),
  when: z.string().nullable(),
  tz: z.string().nullable(),
  paused: z.boolean(),
  lifecycle: z.enum(["live", "draft"]),
  lastOutcome: z.enum(["ok", "failed", "never"]),
  nextRun: z.string().nullable(),
  path: z.string(),
})

export const Agenda = z.object({
  items: z.array(ScheduleItem),
  problems: z.array(FileError),
  zone: z.string(),
  loadedAt: z.string(),
})

// ---- chats (feature: chats) ----

export const ChatInfo = z.object({
  sessionID: z.string(),
  kind: z.enum(["agent", "room", "none"]),
  target: z.string().nullable(),
  name: z.string().nullable(),
  state: AgentState,
  workers: z.number().int().nonnegative(),
})

// ---- previews (feature: previews) ----

// One agent's latest chat in the roster: its last reply and when the chat last moved.
export const AgentPreview = z.object({
  id: z.string(),
  sessionID: z.string().nullable(),
  preview: z.string().nullable(),
  updated: z.number().nullable(),
})

export const AgentPreviews = z.object({
  items: z.array(AgentPreview),
})

export type AgentPreview = z.infer<typeof AgentPreview>
export type AgentPreviews = z.infer<typeof AgentPreviews>

// ---- avatars (feature: avatars) ----

export const AgentAvatar = z.object({
  id: z.string(),
  mime: z.string().nullable(),
  // data: URL of the image, or null when the agent has no avatar file.
  dataUrl: z.string().nullable(),
})

export type FileError = z.infer<typeof FileError>
export type AgentKind = z.infer<typeof AgentKind>
export type AgentRef = z.infer<typeof AgentRef>
export type Subteam = z.infer<typeof Subteam>
export type Team = z.infer<typeof Team>
export type Tree = z.infer<typeof Tree>
export type AgentCard = z.infer<typeof AgentCard>
export type Health = z.infer<typeof Health>
export type OpenResult = z.infer<typeof OpenResult>
export type AgentState = z.infer<typeof AgentState>
export type AgentStatus = z.infer<typeof AgentStatus>
export type StatusSnapshot = z.infer<typeof StatusSnapshot>
export type Approval = z.infer<typeof Approval>
export type ApprovalList = z.infer<typeof ApprovalList>
export type ApprovalReply = z.infer<typeof ApprovalReply>
export type MemoryIndex = z.infer<typeof MemoryIndex>
export type LogEntry = z.infer<typeof LogEntry>
export type LogList = z.infer<typeof LogList>
export type LogBody = z.infer<typeof LogBody>
export type RoomOpen = z.infer<typeof RoomOpen>
export type ScheduleItem = z.infer<typeof ScheduleItem>
export type Agenda = z.infer<typeof Agenda>
export type ChatInfo = z.infer<typeof ChatInfo>
export type AgentAvatar = z.infer<typeof AgentAvatar>
