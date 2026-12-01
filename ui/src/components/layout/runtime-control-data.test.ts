import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/runtime-map.gen", () => ({
  REMOTE_ROUTES: [
    {
      id: "_authenticated/settings",
      path: "/settings",
      mount: "authenticated",
      owner: "auth",
      type: "index",
    },
    {
      id: "_authenticated/settings/api-keys",
      path: "/settings/api-keys",
      mount: "authenticated",
      owner: "auth",
      type: "route",
    },
    {
      id: "_public/profile/$accountId",
      path: "/profile/$accountId",
      mount: "public",
      owner: "auth",
      type: "route",
    },
    {
      id: "_authenticated/chat",
      path: "/chat",
      mount: "authenticated",
      owner: "ai",
      type: "route",
    },
  ],
  RUNTIME_SOURCES: [],
  RUNTIME_BACKENDS: [],
}));

import { matchRouteOwner } from "./runtime-control-data";

describe("matchRouteOwner", () => {
  it("matches a literal route", () => {
    expect(matchRouteOwner("/settings/api-keys")?.owner).toBe("auth");
  });

  it("matches a parameterized route by segment count", () => {
    const ownership = matchRouteOwner("/profile/dev.near");
    expect(ownership).toMatchObject({
      owner: "auth",
      mount: "public",
      path: "/profile/$accountId",
    });
  });

  it("prefers the literal match over a parameterized one", () => {
    expect(matchRouteOwner("/settings")?.path).toBe("/settings");
  });

  it("tolerates a trailing slash", () => {
    expect(matchRouteOwner("/chat/")?.owner).toBe("ai");
  });

  it("returns null for an unclaimed path — the core owns it", () => {
    expect(matchRouteOwner("/things")).toBeNull();
  });

  it("does not match a different segment count", () => {
    expect(matchRouteOwner("/settings/api-keys/extra")).toBeNull();
  });
});
