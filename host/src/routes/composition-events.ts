import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  recentCompositionEvents,
  subscribeCompositionEvents,
} from "../services/composition-events";

export function createCompositionEventsRoute(): Hono {
  const app = new Hono();
  app.get("/composition-events", (c: Context) =>
    streamSSE(c, async (stream) => {
      let lastEventId = 0;
      for (const event of recentCompositionEvents()) {
        await stream.writeSSE({
          event: "composition-event",
          data: JSON.stringify(event),
          id: String(event.id),
        });
        lastEventId = event.id;
      }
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
