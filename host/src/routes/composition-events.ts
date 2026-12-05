import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  recentCompositionEvents,
  subscribeCompositionEvents,
} from "../services/composition-events";

const replayAfterId = (header: string | undefined): number | undefined => {
  const parsed = Number.parseInt(header ?? "", 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
};

export function createCompositionEventsRoute(): Hono {
  const app = new Hono();
  app.get("/composition-events", (c: Context) =>
    streamSSE(c, async (stream) => {
      let lastEventId = replayAfterId(c.req.header("last-event-id")) ?? 0;
      for (const event of recentCompositionEvents(lastEventId || undefined)) {
        await stream.writeSSE({
          event: "composition-event",
          data: JSON.stringify(event),
          id: String(event.id),
        });
        lastEventId = event.id;
      }
      await stream.writeSSE({ event: "composition-events-ready", data: String(lastEventId) });
      const unsubscribe = subscribeCompositionEvents((event) => {
        void stream
          .writeSSE({
            event: "composition-event",
            data: JSON.stringify(event),
            id: String(event.id),
          })
          .then(() => {
            lastEventId = Math.max(lastEventId, event.id);
          })
          .catch(() => {});
      });
      const heartbeat = setInterval(() => {
        void stream.writeSSE({ event: "ping", data: String(lastEventId) }).catch(() => {});
      }, 15_000);
      stream.onAbort(() => {
        unsubscribe();
        clearInterval(heartbeat);
      });
      await new Promise<never>(() => {});
    }),
  );
  return app;
}
