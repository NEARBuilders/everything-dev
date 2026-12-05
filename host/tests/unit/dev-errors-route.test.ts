import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDevErrorsRoute } from "../../src/routes/dev-errors";
import { recentCompositionEvents } from "../../src/services/composition-events";

afterEach(() => {
  vi.unstubAllEnvs();
});

const appWithFlag = (flag: string): Hono => {
  vi.stubEnv("BOS_DEV_ERROR_INGEST", flag);
  const app = new Hono();
  app.route("/", createDevErrorsRoute());
  return app;
};

const validPayload = {
  url: "http://localhost:3000/counter",
  message: "TypeError: dispatcher.getOwner is not a function",
  stack: "TypeError: dispatcher.getOwner is not a function\n    at Counter (ui.tsx:1:1)",
  source: "error",
};

describe("the dev-errors ingest route", () => {
  it("404s without the dev flag — production serves no ingest endpoint", async () => {
    const res = await appWithFlag(undefined as unknown as string).request("/__bos/dev-errors", {
      method: "POST",
      body: JSON.stringify(validPayload),
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(404);
  });

  it("404s when the flag is off", async () => {
    const res = await appWithFlag("0").request("/__bos/dev-errors", {
      method: "POST",
      body: JSON.stringify(validPayload),
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(404);
  });

  it("with the flag, a valid payload records a dev-error on the composition bus", async () => {
    const res = await appWithFlag("1").request("/__bos/dev-errors", {
      method: "POST",
      body: JSON.stringify(validPayload),
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(200);
    const event = recentCompositionEvents().at(-1);
    expect(event?.type).toBe("dev-error");
    expect(event?.subject).toBe(validPayload.url);
    expect(event?.detail).toBe(validPayload.message);
    expect(event?.devError).toMatchObject({ url: validPayload.url, source: "error" });
  });

  it("rejects invalid JSON and payloads outside the schema", async () => {
    const app = appWithFlag("1");
    const notJson = await app.request("/__bos/dev-errors", {
      method: "POST",
      body: "not json",
      headers: { "content-type": "application/json" },
    });
    expect(notJson.status).toBe(400);
    const badSource = await app.request("/__bos/dev-errors", {
      method: "POST",
      body: JSON.stringify({ ...validPayload, source: "trustme" }),
      headers: { "content-type": "application/json" },
    });
    expect(badSource.status).toBe(400);
  });

  it("truncates oversized browser strings to the stored cap", async () => {
    const res = await appWithFlag("1").request("/__bos/dev-errors", {
      method: "POST",
      body: JSON.stringify({ ...validPayload, message: "x".repeat(8192) }),
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(200);
    expect(recentCompositionEvents().at(-1)?.detail.length).toBe(2048);
  });

  it("refuses payloads beyond the accepted bound", async () => {
    const res = await appWithFlag("1").request("/__bos/dev-errors", {
      method: "POST",
      body: JSON.stringify({ ...validPayload, message: "x".repeat(9000) }),
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(400);
  });
});
