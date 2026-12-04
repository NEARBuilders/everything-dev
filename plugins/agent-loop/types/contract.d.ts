import "@orpc/openapi/extensions/route";
import { z } from "zod";
export declare const SessionItemSchema: z.ZodObject<{
    seq: z.ZodNumber;
    type: z.ZodEnum<{
        assistant: "assistant";
        user: "user";
    }>;
    text: z.ZodString;
}, z.core.$strip>;
export declare const SessionSummarySchema: z.ZodObject<{
    sessionId: z.ZodString;
    prompt: z.ZodString;
    status: z.ZodEnum<{
        idle: "idle";
        working: "working";
    }>;
    createdAt: z.ZodString;
}, z.core.$strip>;
export declare const contract: {
    sessionCreate: import("@orpc/contract").ProcedureContract<z.ZodObject<{
        prompt: z.ZodString;
        workspace: z.ZodDefault<z.ZodBoolean>;
    }, z.core.$strip>, z.ZodObject<{
        sessionId: z.ZodString;
        prompt: z.ZodString;
        status: z.ZodEnum<{
            idle: "idle";
            working: "working";
        }>;
        createdAt: z.ZodString;
    }, z.core.$strip>, {
        UNAUTHORIZED: {
            message: string;
        };
        NOT_FOUND: {
            message: string;
        };
        BAD_REQUEST: {
            message: string;
        };
        MODEL_NOT_CONFIGURED: {
            message: string;
        };
        WORKSPACE_UNAVAILABLE: {
            message: string;
        };
    }>;
    sessionSend: import("@orpc/contract").ProcedureContract<z.ZodObject<{
        sessionId: z.ZodString;
        text: z.ZodString;
    }, z.core.$strip>, z.ZodObject<{
        accepted: z.ZodBoolean;
    }, z.core.$strip>, {
        UNAUTHORIZED: {
            message: string;
        };
        NOT_FOUND: {
            message: string;
        };
        BAD_REQUEST: {
            message: string;
        };
        MODEL_NOT_CONFIGURED: {
            message: string;
        };
        WORKSPACE_UNAVAILABLE: {
            message: string;
        };
    }>;
    sessionSteer: import("@orpc/contract").ProcedureContract<z.ZodObject<{
        sessionId: z.ZodString;
        text: z.ZodString;
    }, z.core.$strip>, z.ZodObject<{
        accepted: z.ZodBoolean;
    }, z.core.$strip>, {
        UNAUTHORIZED: {
            message: string;
        };
        NOT_FOUND: {
            message: string;
        };
        BAD_REQUEST: {
            message: string;
        };
        MODEL_NOT_CONFIGURED: {
            message: string;
        };
        WORKSPACE_UNAVAILABLE: {
            message: string;
        };
    }>;
    sessionStatus: import("@orpc/contract").ProcedureContract<z.ZodObject<{
        sessionId: z.ZodString;
    }, z.core.$strip>, z.ZodObject<{
        status: z.ZodEnum<{
            idle: "idle";
            working: "working";
        }>;
        queued: z.ZodNumber;
    }, z.core.$strip>, {
        UNAUTHORIZED: {
            message: string;
        };
        NOT_FOUND: {
            message: string;
        };
        BAD_REQUEST: {
            message: string;
        };
        MODEL_NOT_CONFIGURED: {
            message: string;
        };
        WORKSPACE_UNAVAILABLE: {
            message: string;
        };
    }>;
    sessionHistory: import("@orpc/contract").ProcedureContract<z.ZodObject<{
        sessionId: z.ZodString;
        after: z.ZodOptional<z.ZodNumber>;
        take: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
    }, z.core.$strip>, z.ZodObject<{
        items: z.ZodArray<z.ZodObject<{
            seq: z.ZodNumber;
            type: z.ZodEnum<{
                assistant: "assistant";
                user: "user";
            }>;
            text: z.ZodString;
        }, z.core.$strip>>;
    }, z.core.$strip>, {
        UNAUTHORIZED: {
            message: string;
        };
        NOT_FOUND: {
            message: string;
        };
        BAD_REQUEST: {
            message: string;
        };
        MODEL_NOT_CONFIGURED: {
            message: string;
        };
        WORKSPACE_UNAVAILABLE: {
            message: string;
        };
    }>;
    sessionDelete: import("@orpc/contract").ProcedureContract<z.ZodObject<{
        sessionId: z.ZodString;
    }, z.core.$strip>, z.ZodObject<{
        success: z.ZodBoolean;
    }, z.core.$strip>, {
        UNAUTHORIZED: {
            message: string;
        };
        NOT_FOUND: {
            message: string;
        };
        BAD_REQUEST: {
            message: string;
        };
        MODEL_NOT_CONFIGURED: {
            message: string;
        };
        WORKSPACE_UNAVAILABLE: {
            message: string;
        };
    }>;
    sessionList: import("@orpc/contract").ProcedureContract<z.ZodObject<{}, z.core.$strip>, z.ZodObject<{
        sessions: z.ZodArray<z.ZodObject<{
            sessionId: z.ZodString;
            prompt: z.ZodString;
            status: z.ZodEnum<{
                idle: "idle";
                working: "working";
            }>;
            createdAt: z.ZodString;
        }, z.core.$strip>>;
    }, z.core.$strip>, {
        UNAUTHORIZED: {
            message: string;
        };
        NOT_FOUND: {
            message: string;
        };
        BAD_REQUEST: {
            message: string;
        };
        MODEL_NOT_CONFIGURED: {
            message: string;
        };
        WORKSPACE_UNAVAILABLE: {
            message: string;
        };
    }>;
};
export type ContractType = typeof contract;
