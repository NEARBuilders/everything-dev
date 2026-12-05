import { type Context, Hono } from "hono";
import { z } from "zod";
import { recordDevError } from "../services/composition-events";
import { devErrorIngestEnabled } from "../services/dev-error-ingest";

const MAX_ACCEPTED = 8192;
const MAX_STORED = 2048;

const truncated = () =>
  z
    .string()
    .max(MAX_ACCEPTED)
    .transform((value) => value.slice(0, MAX_STORED));

const devErrorPayloadSchema = z.object({
  url: truncated(),
  message: truncated(),
  stack: truncated().optional(),
  source: z.enum(["error", "unhandledrejection", "console"]),
  count: z.number().int().min(1).max(1000).optional(),
});

export function createDevErrorsRoute(): Hono {
  const app = new Hono();
  app.post("/__bos/dev-errors", async (c: Context) => {
    if (!devErrorIngestEnabled()) return c.notFound();
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid JSON body" }, 400);
    }
    const parsed = devErrorPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "invalid dev-error payload" }, 400);
    }
    recordDevError(parsed.data);
    return c.json({ ok: true });
  });
  return app;
}
