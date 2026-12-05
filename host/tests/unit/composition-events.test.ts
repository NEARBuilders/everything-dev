import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { createCompositionEventsRoute } from "../../src/routes/composition-events";
import {
  type CompositionEvent,
  compositionEventSubscriberCount,
  recentCompositionEvents,
  recordCompositionEvent,
  recordDevError,
  subscribeCompositionEvents,
} from "../../src/services/composition-events";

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

  it("marks the replay/live boundary so consumers can cap the backlog", async () => {
    const app = new Hono();
    app.route("/", createCompositionEventsRoute());
    recordCompositionEvent("join", "boundary-check", "replay");
    const res = await app.request("/composition-events");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    while (!text.includes("composition-events-ready")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    const replayPart = text.slice(0, text.indexOf("composition-events-ready"));
    expect(replayPart).toContain("boundary-check");
    await reader.cancel();
  });

  it("a Last-Event-ID cursor resumes the replay past already-seen events", async () => {
    const app = new Hono();
    app.route("/", createCompositionEventsRoute());
    recordCompositionEvent("join", "resume-check a", "seen");
    const cursor = recentCompositionEvents().at(-1)!.id;
    recordCompositionEvent("join", "resume-check b", "fresh");
    const res = await app.request("/composition-events", {
      headers: { "last-event-id": String(cursor) },
    });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    while (!text.includes("composition-events-ready")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    expect(text).toContain("resume-check b");
    expect(text).not.toContain("resume-check a");
    await reader.cancel();
  });
});

describe("dev-error events (#1347 — the same bus, a second consumer)", () => {
  it("recordDevError maps the payload onto the shared event shape", () => {
    const event = recordDevError({
      url: "http://localhost:3000/counter",
      message: "TypeError: dispatcher.getOwner is not a function",
      stack: "TypeError: ...\n    at Counter",
      source: "error",
      count: 3,
    });
    expect(event.type).toBe("dev-error");
    expect(event.subject).toBe("http://localhost:3000/counter");
    expect(event.detail).toBe("TypeError: dispatcher.getOwner is not a function");
    expect(event.devError?.source).toBe("error");
    expect(event.devError?.count).toBe(3);
    expect(recentCompositionEvents().at(-1)?.type).toBe("dev-error");
  });

  it("subscribers receive dev-errors inline like any composition event", () => {
    const seen: CompositionEvent[] = [];
    const unsubscribe = subscribeCompositionEvents((event) => seen.push(event));
    recordDevError({ url: "http://localhost:3000/", message: "boom", source: "console" });
    unsubscribe();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.type).toBe("dev-error");
    expect(seen[0]?.devError?.source).toBe("console");
  });
});
