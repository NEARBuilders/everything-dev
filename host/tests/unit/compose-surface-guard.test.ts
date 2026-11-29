import type { BosConfig, RuntimeConfig } from "everything-dev/types";
import { describe, expect, it } from "vitest";
import { composeSurfaceLosses, declaredUiSurfaces } from "../../src/services/compose-surface-guard";

const pointer = {
  account: "dev.everything.near",
  domain: "everything.dev",
  app: {
    ui: { production: "https://cdn.example.test/ui/" },
    auth: {
      ui: { production: "https://cdn.example.test/auth-ui/" },
    },
  },
  plugins: {
    docs: {
      ui: { production: "https://cdn.example.test/docs-ui/" },
    },
    registry: {},
  },
} as unknown as BosConfig;

const derivedWithAllSurfaces = {
  ui: { url: "https://cdn.example.test/ui/" },
  auth: { ui: { url: "https://cdn.example.test/auth-ui/" } },
  plugins: {
    docs: { ui: { url: "https://cdn.example.test/docs-ui/" } },
    registry: {},
  },
} as unknown as RuntimeConfig;

describe("declaredUiSurfaces", () => {
  it("lists every ui surface the pointer declares with a production target", () => {
    expect(declaredUiSurfaces(pointer).map((surface) => surface.slot)).toEqual([
      "app.ui",
      "app.auth.ui",
      "plugins.docs.ui",
    ]);
  });

  it("returns empty for a legacy pointer without ui declarations", () => {
    const legacy = { account: "a.near", domain: "a.test", app: {}, plugins: {} } as BosConfig;
    expect(declaredUiSurfaces(legacy)).toEqual([]);
  });
});

describe("composeSurfaceLosses", () => {
  it("passes a derive that resolved every declared surface", () => {
    expect(composeSurfaceLosses(pointer, derivedWithAllSurfaces)).toEqual([]);
  });

  it("names the dropped plugin ui — the gutted-adopt regression", () => {
    const gutted = {
      ui: { url: "https://cdn.example.test/ui/" },
      auth: { ui: { url: "https://cdn.example.test/auth-ui/" } },
      plugins: {
        docs: {},
      },
    } as unknown as RuntimeConfig;
    const losses = composeSurfaceLosses(pointer, gutted);
    expect(losses).toHaveLength(1);
    expect(losses[0]).toContain("plugins.docs.ui");
    expect(losses[0]).toContain("https://cdn.example.test/docs-ui/");
  });

  it("guards the core and auth slots too", () => {
    const noCoreUi = {
      auth: { ui: { url: "https://cdn.example.test/auth-ui/" } },
      plugins: { docs: { ui: { url: "https://cdn.example.test/docs-ui/" } } },
    } as unknown as RuntimeConfig;
    expect(composeSurfaceLosses(pointer, noCoreUi).map((loss) => loss.slice(0, 6))).toEqual([
      "app.ui",
    ]);
  });

  it("passes a legacy pointer against an empty derive (nothing declared, nothing lost)", () => {
    const legacy = { account: "a.near", domain: "a.test", app: {}, plugins: {} } as BosConfig;
    expect(composeSurfaceLosses(legacy, {} as RuntimeConfig)).toEqual([]);
  });
});
