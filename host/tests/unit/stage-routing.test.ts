import { describe, expect, it } from "vitest";
import {
  stageDirectiveFromBinding,
  stageRoutingMode,
  stageRoutingResponse,
} from "../../src/services/stage-routing";

const directive = {
  mode: "redirect" as const,
  app: "bos-acme-abc123",
  url: "https://bos-acme-abc123.fly.dev",
};

describe("stageRoutingResponse", () => {
  it("returns null when the request is the shared host's to serve", () => {
    expect(stageRoutingResponse({}, new Request("https://zone.example/"))).toBeNull();
  });

  it("redirects to the stage URL preserving path and query", () => {
    const response = stageRoutingResponse(
      { stageRouting: directive },
      new Request("https://zone.example/some/path?keep=1"),
    );
    expect(response?.status).toBe(302);
    expect(response?.headers.get("location")).toBe(
      "https://bos-acme-abc123.fly.dev/some/path?keep=1",
    );
  });

  it("replays to the named fly app when the host runs on the substrate", () => {
    const response = stageRoutingResponse(
      { stageRouting: { ...directive, mode: "replay" } },
      new Request("https://zone.example/"),
    );
    expect(response?.status).toBe(200);
    expect(response?.headers.get("fly-replay")).toBe("app=bos-acme-abc123");
  });

  it("falls back to the redirect when replay is configured without an app name", () => {
    const response = stageRoutingResponse(
      { stageRouting: { mode: "replay", app: undefined, url: directive.url } },
      new Request("https://zone.example/"),
    );
    expect(response?.status).toBe(302);
  });

  it("serves the host itself when neither app nor url is known", () => {
    expect(
      stageRoutingResponse(
        { stageRouting: { mode: "replay", app: undefined, url: undefined } },
        new Request("https://zone.example/"),
      ),
    ).toBeNull();
  });
});

describe("stageDirectiveFromBinding", () => {
  it("maps stage binding fields onto the directive", () => {
    expect(
      stageDirectiveFromBinding(
        {
          hostname: "acme.zone.example",
          tenantId: "1",
          accountId: "acme.near",
          allowUiOverrides: true,
          allowBackendOverrides: true,
          allowSsr: true,
          status: "active",
          tenancy: "dedicated",
          hostingApp: "bos-acme-abc123",
          hostingUrl: "https://bos-acme-abc123.fly.dev",
        },
        "replay",
      ),
    ).toEqual({ mode: "replay", app: "bos-acme-abc123", url: "https://bos-acme-abc123.fly.dev" });
  });
});

describe("stageRoutingMode", () => {
  it("prefers replay when the host runs on fly", () => {
    const previousApp = process.env.FLY_APP_NAME;
    const previousRouting = process.env.BOS_STAGE_ROUTING;
    process.env.FLY_APP_NAME = "zone-host";
    delete process.env.BOS_STAGE_ROUTING;
    try {
      expect(stageRoutingMode()).toBe("replay");
    } finally {
      if (previousApp === undefined) delete process.env.FLY_APP_NAME;
      else process.env.FLY_APP_NAME = previousApp;
      if (previousRouting === undefined) delete process.env.BOS_STAGE_ROUTING;
      else process.env.BOS_STAGE_ROUTING = previousRouting;
    }
  });
});
