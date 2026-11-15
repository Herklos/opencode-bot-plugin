// RPC contract between the server part and the window. Imported by both, and
// exported as "./rpc" so other plugins or clients can call it without the server code.
//
// Schemas are written in zod (the source of the TypeScript types in ./model.ts) and
// converted to JSON Schema here, because the RPC layer takes JSON Schema directly.
import { Rpc } from "@opencode/plugin/rpc"
import { z } from "zod"
import {
  Agenda,
  AgentAvatar,
  AgentPreviews,
  ChatInfo,
  AgentCard,
  ApprovalList,
  ApprovalReply,
  Health,
  LogBody,
  LogList,
  MemoryIndex,
  OpenResult,
  RoomOpen,
  StatusSnapshot,
  Tree,
} from "./model.ts"

type JsonSchema = Record<string, unknown>

const json = (schema: z.ZodType): JsonSchema => z.toJSONSchema(schema, { io: "output" }) as JsonSchema

const AgentIdInput = z.object({ id: z.string().min(1) })
const ApprovalReplyInput = z.object({
  sessionID: z.string().min(1),
  requestID: z.string().min(1),
  decision: z.enum(["once", "always", "deny"]),
})
const PathInput = z.object({ path: z.string().min(1) })
const TeamInput = z.object({ team: z.string().min(1) })
const SessionInput = z.object({ sessionID: z.string().min(1) })

export const HkUi = Rpc.define({
  id: "oc-bot",
  methods: {
    // core (v0)
    orgTree: {
      // No input: an empty schema accepts the missing input the window sends.
      input: {},
      output: json(Tree),
    },
    agentCard: {
      input: json(AgentIdInput),
      output: json(AgentCard),
      errors: {
        not_found: json(z.object({ id: z.string() })),
      },
    },
    agentOpen: {
      input: json(AgentIdInput),
      output: json(OpenResult),
      errors: {
        not_found: json(z.object({ id: z.string() })),
        agent_unavailable: json(z.object({ id: z.string(), reason: z.string() })),
      },
    },
    health: {
      // No input: an empty schema accepts the missing input the window sends.
      input: {},
      output: json(Health),
    },
    reload: {
      // No input: an empty schema accepts the missing input the window sends.
      input: {},
      output: json(Health),
    },

    // status (feature: status)
    status: {
      // No input: an empty schema accepts the missing input the window sends.
      input: {},
      output: json(StatusSnapshot),
    },

    // approvals (feature: approvals)
    approvalsList: {
      // No input: an empty schema accepts the missing input the window sends.
      input: {},
      output: json(ApprovalList),
    },
    approvalsReply: {
      input: json(ApprovalReplyInput),
      output: json(ApprovalReply),
      errors: {
        not_found: json(z.object({ requestID: z.string() })),
        already_answered: json(z.object({ requestID: z.string() })),
      },
    },

    // memory and logs (feature: memory)
    memoryIndex: {
      input: json(AgentIdInput),
      output: json(MemoryIndex),
      errors: {
        not_found: json(z.object({ id: z.string() })),
      },
    },
    logsRecent: {
      input: json(AgentIdInput),
      output: json(LogList),
      errors: {
        not_found: json(z.object({ id: z.string() })),
      },
    },
    logsRead: {
      input: json(PathInput),
      output: json(LogBody),
      errors: {
        not_found: json(z.object({ path: z.string() })),
        outside_logs: json(z.object({ path: z.string() })),
      },
    },

    // rooms (feature: rooms)
    roomOpen: {
      input: json(TeamInput),
      output: json(RoomOpen),
      errors: {
        not_found: json(z.object({ team: z.string() })),
        agent_unavailable: json(z.object({ id: z.string(), reason: z.string() })),
      },
    },

    // avatars (feature: avatars)
    agentAvatar: {
      input: json(AgentIdInput),
      output: json(AgentAvatar),
    },

    // chats (feature: chats)
    chatInfo: {
      input: json(SessionInput),
      output: json(ChatInfo),
    },

    // previews (feature: previews)
    previews: {
      // No input: an empty schema accepts the missing input the window sends.
      input: {},
      output: json(AgentPreviews),
    },

    // agenda (feature: agenda)
    agenda: {
      // No input: an empty schema accepts the missing input the window sends.
      input: {},
      output: json(Agenda),
    },
  },
  events: {},
})
