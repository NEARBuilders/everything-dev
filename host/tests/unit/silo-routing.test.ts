import { describe, expect, it } from "vitest";
import {
  siloDirectiveFromBinding,
  siloRoutingMode,
  siloRoutingResponse,
} from "../../src/services/silo-routing";

const directive = {
  mode: "redirect" as const,
  app: "bos-silo-acme",
  url: "https://bos-silo-acme.fly.dev",
};

describe("siloRoutingResponse", () => {
  it("returns null when the request is the shared host's to serve", () => {
    expect(siloRoutingResponse({}, new Request("https://zone.example/"))).toBeNull();
  });

  it("redirects to the silo URL preserving path and query", () => {
    const response = siloRoutingResponse(
      { siloRouting: directive },
      new Request("https://zone.example/some/path?keep=1"),
    );
    expect(response?.status).toBe(302);
    expect(response?.headers.get("location")).toBe(
      "https://bos-silo-acme.fly.dev/some/path?keep=1",
    );
  });

  it("replays to the named fly app when the host runs on the substrate", () => {
    const response = siloRoutingResponse(
      { siloRouting: { ...directive, mode: "replay" } },
      new Request("https://zone.example/"),
    );
    expect(response?.status).toBe(200);
    expect(response?.headers.get("fly-replay")).toBe("app=bos-silo-acme");
  });

  it("falls back to the redirect when replay is configured without an app name", () => {
    const response = siloRoutingResponse(
      { siloRouting: { mode: "replay", app: undefined, url: directive.url } },
      new Request("https://zone.example/"),
    );
    expect(response?.status).toBe(302);
  });

  it("serves the host itself when neither app nor url is known", () => {
    expect(
      siloRoutingResponse(
        { siloRouting: { mode: "replay", app: undefined, url: undefined } },
        new Request("https://zone.example/"),
      ),
    ).toBeNull();
  });
});

describe("siloDirectiveFromBinding", () => {
  it("maps silo binding fields onto the directive", () => {
    expect(
      siloDirectiveFromBinding(
        {
          hostname: "acme.zone.example",
          tenantId: "1",
          accountId: "acme.near",
          allowUiOverrides: true,
          allowBackendOverrides: true,
          allowSsr: true,
          status: "active",
          hostMode: "silo",
          siloApp: "bos-silo-acme",
          siloUrl: "https://bos-silo-acme.fly.dev",
        },
        "replay",
      ),
    ).toEqual({ mode: "replay", app: "bos-silo-acme", url: "https://bos-silo-acme.fly.dev" });
  });
});

describe("siloRoutingMode", () => {
  it("prefers replay when the host runs on fly", () => {
    const previousApp = process.env.FLY_APP_NAME;
    const previousRouting = process.env.BOS_SILO_ROUTING;
    process.env.FLY_APP_NAME = "zone-host";
    delete process.env.BOS_SILO_ROUTING;
    try {
      expect(siloRoutingMode()).toBe("replay");
    } finally {
      if (previousApp === undefined) delete process.env.FLY_APP_NAME;
      else process.env.FLY_APP_NAME = previousApp;
      if (previousRouting === undefined) delete process.env.BOS_SILO_ROUTING;
      else process.env.BOS_SILO_ROUTING = previousRouting;
    }
  });
});
