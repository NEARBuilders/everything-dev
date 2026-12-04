import "@orpc/openapi/extensions/route";
import { oc } from "@orpc/contract";
import { z } from "zod";

const Errors = {
  UNAUTHORIZED: {
    message: "Sign in required — agent sessions act as a namespace",
  },
  NOT_FOUND: {
    message: "Session not found",
  },
  BAD_REQUEST: {
    message: "Bad request",
  },
  MODEL_NOT_CONFIGURED: {
    message: "The model endpoint is not configured — set AI_API_KEY (and baseUrl/model)",
  },
  WORKSPACE_UNAVAILABLE: {
    message: "The sandbox workspace could not be provisioned",
  },
};

export const SessionItemSchema = z.object({
  seq: z.number().describe("Position in the transcript, 1-based"),
  type: z.enum(["user", "assistant"]).describe("Who said it"),
  text: z.string().describe("The message text"),
});

export const SessionSummarySchema = z.object({
  sessionId: z.string().describe("The session's key"),
  prompt: z.string().describe("The one-prompt the session was created with"),
  status: z.enum(["idle", "working"]).describe("Whether a turn is running"),
  createdAt: z.string().datetime().describe("ISO 8601 creation time"),
});

export const contract = oc.errors(Errors).router({
  sessionCreate: oc
    .route({
      method: "POST",
      path: "/sessions",
      description:
        "Create an agent session for the calling namespace. The session's tools are the runtime's own MCP surface, reached with a fresh scoped api_ key minted at creation — the session's authority is your namespace (ADR 0064). The prompt is the session's standing instruction: the one-prompt contract of plan 080 (compose → verify → publish).",
    })
    .input(
      z.object({
        prompt: z
          .string()
          .min(1)
          .max(20000)
          .describe("The session's standing instruction (the one-prompt)"),
        workspace: z
          .boolean()
          .default(false)
          .describe(
            "Provision a sandbox workspace (plan 092): a lease-scoped container driven with workspace_exec/read/write",
          ),
      }),
    )
    .output(SessionSummarySchema)
    .errors(Errors),

  sessionSend: oc
    .route({
      method: "POST",
      path: "/sessions/send",
      description: "Queue a message on a session. A working session reads it when its turn ends.",
    })
    .input(
      z.object({
        sessionId: z.string().min(1),
        text: z.string().min(1).max(20000),
      }),
    )
    .output(z.object({ accepted: z.boolean() }))
    .errors(Errors),

  sessionSteer: oc
    .route({
      method: "POST",
      path: "/sessions/steer",
      description:
        "Steer a working session: a message it reads at its next step, without ending the turn.",
    })
    .input(
      z.object({
        sessionId: z.string().min(1),
        text: z.string().min(1).max(20000),
      }),
    )
    .output(z.object({ accepted: z.boolean() }))
    .errors(Errors),

  sessionStatus: oc
    .route({ method: "POST", path: "/sessions/status" })
    .input(z.object({ sessionId: z.string().min(1) }))
    .output(z.object({ status: z.enum(["idle", "working"]), queued: z.number() }))
    .errors(Errors),

  sessionHistory: oc
    .route({ method: "POST", path: "/sessions/history" })
    .input(
      z.object({
        sessionId: z.string().min(1),
        after: z.number().int().min(0).optional().describe("Return items after this seq"),
        take: z.number().int().min(1).max(200).optional().default(100),
      }),
    )
    .output(z.object({ items: z.array(SessionItemSchema) }))
    .errors(Errors),

  sessionDelete: oc
    .route({
      method: "POST",
      path: "/sessions/delete",
      description: "Delete a session and release its workspace (the lease dies with the session)",
    })
    .input(z.object({ sessionId: z.string().min(1) }))
    .output(z.object({ success: z.boolean() }))
    .errors(Errors),

  sessionList: oc
    .route({
      method: "POST",
      path: "/sessions/list",
      description: "List the calling namespace's sessions",
    })
    .input(z.object({}))
    .output(z.object({ sessions: z.array(SessionSummarySchema) }))
    .errors(Errors),
});

export type ContractType = typeof contract;
