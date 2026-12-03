import "@orpc/openapi/extensions/route";
import { z } from "zod";
export declare const contract: {
    ping: import("@orpc/contract").ProcedureContract<import("@orpc/contract").InitialInputSchema, z.ZodObject<{
        status: z.ZodLiteral<"ok">;
        timestamp: z.ZodString;
    }, z.core.$strip>, Record<never, never>>;
};
export type ContractType = typeof contract;
