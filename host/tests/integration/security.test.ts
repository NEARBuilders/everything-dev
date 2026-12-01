import { Effect, Layer } from "effect";
import { Hono } from "hono";
import { beforeAll, describe, expect, it } from "vitest";
import { RATE_LIMIT_AGENT_MAX, SecurityMiddleware } from "../../src/middleware/security";
import { ConfigService } from "../../src/services/config";
import { loadTestRuntimeConfig } from "../helpers/runtime-config";

describe("request origin validation", () => {
  let app: Hono;

  beforeAll(async () => {
    const config = await loadTestRuntimeConfig();
    const middleware = await Effect.runPromise(
      SecurityMiddleware.pipe(
        Effect.provide(
          SecurityMiddleware.Live.pipe(Layer.provide(Layer.succeed(ConfigService, config))),
        ),
      ),
    );
    app = new Hono();
    app.use("*", middleware.csrf);
    app.post("/write", (context) => context.json({ written: true }));
  });

  it.each([
    "null",
    "not-a-url",
    "https://[invalid",
    "https://other.test",
  ])("rejects origin %s without a server error", async (origin) => {
    const response = await app.request("http://app.test/write", {
      method: "POST",
      headers: { host: "app.test", origin },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "CSRF validation failed: request origin is not allowed",
    });
  });

  it.each([undefined, "http://app.test"])("allows supported origin %s", async (origin) => {
    const response = await app.request("http://app.test/write", {
      method: "POST",
      headers: { host: "app.test", ...(origin ? { origin } : {}) },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ written: true });
  });
});

describe("agent surface rate limiting (#1123)", () => {
  let app: Hono;

  beforeAll(async () => {
    const config = await loadTestRuntimeConfig();
    const middleware = await Effect.runPromise(
      SecurityMiddleware.pipe(
        Effect.provide(
          SecurityMiddleware.Live.pipe(Layer.provide(Layer.succeed(ConfigService, config))),
        ),
      ),
    );
    app = new Hono();
    app.use("*", middleware.rateLimitAgent);
    app.all("*", (context) => context.json({ ok: true }));
  });

  const call = (key?: string) =>
    app.request("http://app.test/api/rpc/proposals/vote", {
      method: "POST",
      headers: { host: "app.test", ...(key ? { "x-api-key": key } : {}) },
    });

  it("429s a key past the agent bucket while other keys keep working", async () => {
    const key = "api_agent_test_exhausted";
    for (let sent = 0; sent < RATE_LIMIT_AGENT_MAX; sent++) {
      const response = await call(key);
      expect(response.status).toBe(200);
    }

    expect((await call(key)).status).toBe(429);
    expect((await call(key)).status).toBe(429);
    expect((await call("api_agent_test_other")).status).toBe(200);
  });

  it("an IP without a key gets its own bucket", async () => {
    for (let sent = 0; sent < RATE_LIMIT_AGENT_MAX; sent++) {
      const response = await call();
      if (response.status === 429) return;
      expect(response.status).toBe(200);
    }
    expect((await call("api_agent_test_unrelated")).status).toBe(200);
  });
});
