import { z } from "zod";

export const ContextSchema = z.object({
  userId: z.string().nullish(),
  reqHeaders: z.record(z.string(), z.string()).optional(),
});

export type Context = z.infer<typeof ContextSchema>;
