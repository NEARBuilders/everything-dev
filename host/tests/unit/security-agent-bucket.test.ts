import { describe, expect, it } from "vitest";
import {
  agentKeyOf,
  isAgentSurface,
  isSensitiveMutation,
  isSessionRead,
} from "../../src/middleware/security";

const ctxOf = (method: string, path: string, headers: Record<string, string> = {}) =>
  ({ req: { method, path, headers } }) as unknown as Parameters<typeof isSessionRead>[0];

describe("rate limit skips (#634)", () => {
  it("exempts only the GET session read from the general bucket", () => {
    expect(isSessionRead(ctxOf("GET", "/api/auth/get-session"))).toBe(true);
    expect(isSessionRead(ctxOf("POST", "/api/auth/get-session"))).toBe(false);
    expect(isSessionRead(ctxOf("GET", "/api/projects"))).toBe(false);
    expect(isSessionRead(ctxOf("GET", "/api/rpc/auth/getSession"))).toBe(false);
  });

  it("keeps the mutation tier unchanged", () => {
    expect(isSensitiveMutation(ctxOf("POST", "/api/projects"))).toBe(true);
    expect(isSensitiveMutation(ctxOf("POST", "/api/auth/get-session"))).toBe(false);
    expect(isSensitiveMutation(ctxOf("GET", "/api/projects"))).toBe(false);
  });
});

describe("agent surface bucket (#1123)", () => {
  it("claims both agent surfaces, any method", () => {
    for (const path of ["/api/rpc", "/api/rpc/auth/getSession", "/api/mcp"]) {
      expect(isAgentSurface(ctxOf("GET", path))).toBe(true);
      expect(isAgentSurface(ctxOf("POST", path))).toBe(true);
    }
    for (const path of ["/api/projects", "/api/auth/get-session", "/api", "/api/rpca"]) {
      expect(isAgentSurface(ctxOf("GET", path))).toBe(false);
    }
  });

  it("keys on the hashed API key, never the raw secret", () => {
    const identity = agentKeyOf({ "x-api-key": "api_secret_key_1" }, "1.2.3.4");
    expect(identity).toMatch(/^key:[0-9a-f]{64}$/);
    expect(identity).not.toContain("api_secret_key_1");
    expect(agentKeyOf({ "x-api-key": "api_secret_key_1" }, "1.2.3.4")).toBe(identity);
    expect(agentKeyOf({ "x-api-key": "api_secret_key_2" }, "1.2.3.4")).not.toBe(identity);
  });

  it("accepts the Bearer form and falls back to the client identity", () => {
    const bearer = agentKeyOf({ authorization: "Bearer api_bearer_key" }, "1.2.3.4");
    expect(bearer).toMatch(/^key:[0-9a-f]{64}$/);
    expect(agentKeyOf({}, "5.6.7.8")).toBe("ip:5.6.7.8");
    expect(agentKeyOf({ authorization: "Basic abc" }, "5.6.7.8")).toBe("ip:5.6.7.8");
  });
});
