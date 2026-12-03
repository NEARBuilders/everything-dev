import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { createCompositionEventsRoute } from "../../src/routes/composition-events";
import {
  compositionEventSubscriberCount,
  recentCompositionEvents,
  recordCompositionEvent,
  subscribeCompositionEvents,
} from "../../src/services/composition-events";

/**
 * The dev-only composition event feed (plan 082 phase 4): a ring buffer plus
 * live subscribers, and one SSE route that replays the buffer then follows.
 * Event order must match the serving plane's own order (ADR 0049 generations,
 * dev adopt) because every recorder writes inline at the seam.
 */

describe("composition event feed", () => {
  it("records and replays in seam order", () => {
    recordCompositionEvent("join", "generation 1", "2 remote(s): ui, docs-ui");
    recordCompositionEvent("join", "docs-ui", "joined in place @ https://cdn.test/docs");
    const events = recentCompositionEvents();
    expect(events.slice(-2).map((event) => event.type)).toEqual(["join", "join"]);
    expect(events.at(-1)?.subject).toBe("docs-ui");
  });

  it("keeps a bounded ring — old events fall off", () => {
    for (let i = 0; i < 250; i += 1) {
      recordCompositionEvent("join", `generation ${i}`, "bulk");
    }
    const events = recentCompositionEvents();
    expect(events.length).toBeLessThanOrEqual(200);
    expect(events.at(-1)?.subject).toBe("generation 249");
  });

  it("notifies subscribers inline and unsubscribes cleanly", () => {
    const seen: string[] = [];
    const unsubscribe = subscribeCompositionEvents((event) => seen.push(event.subject));
    expect(compositionEventSubscriberCount()).toBe(1);
    recordCompositionEvent("adopt", "docs", "dev adopt → generation 3");
    expect(seen).toEqual(["docs"]);
    unsubscribe();
    expect(compositionEventSubscriberCount()).toBe(0);
  });

  it("recent(afterId) returns only events past the cursor", () => {
    recordCompositionEvent("retire", "generation 9", "entry changed — retired");
    const before = recentCompositionEvents();
    const lastId = before.at(-1)?.id ?? 0;
    recordCompositionEvent("join", "generation 10", "fresh");
    expect(recentCompositionEvents(lastId).map((event) => event.subject)).toEqual([
      "generation 10",
    ]);
  });
});

describe("the composition-events SSE route", () => {
  it("replays the buffer as server-sent events, then follows live", async () => {
    const app = new Hono();
    app.route("/", createCompositionEventsRoute());
    recordCompositionEvent(
      "join",
      "sse-route-check join",
      "3 remote(s): ui, docs-ui, runtime-map-ui",
    );
    recordCompositionEvent("adopt", "sse-route-check adopt", "dev adopt → generation 3");

    const res = await app.request("/composition-events");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");

    const reader = res.body?.getReader();
    expect(reader).toBeDefined();
    const decoder = new TextDecoder();
    let text = "";
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && !text.includes("sse-route-check adopt")) {
      const { value, done } = await reader!.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    expect(text).toContain("event: composition-event");
    expect(text).toContain('"type":"adopt"');
    expect(text).toContain('"subject":"sse-route-check adopt"');
    await reader!.cancel();
  });
});
