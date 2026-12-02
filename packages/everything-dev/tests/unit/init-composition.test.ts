import { describe, expect, it } from "vitest";
import {
  buildCompositionSummary,
  buildDeclaredPluginMap,
  expressDeclaredPluginEntry,
  STARTER_PLUGIN_SET,
  starterPluginKeys,
} from "../../src/cli/init";

const EXTENDS_REF = "bos://parent.near/parent.dev";

describe("starterPluginKeys — the level default matrix (ADR 0057 rule 3)", () => {
  it("simple composes nothing", () => {
    expect(starterPluginKeys("simple", ["ai", "docs", "votes"])).toEqual([]);
  });

  it("advanced composes the starter set", () => {
    expect(starterPluginKeys("advanced", ["ai", "docs", "votes"])).toEqual(["ai", "docs"]);
  });

  it("advanced intersects with what the parent actually declares", () => {
    expect(starterPluginKeys("advanced", ["votes"])).toEqual([]);
    expect(starterPluginKeys("advanced", ["docs", "agent-connect"])).toEqual(["docs"]);
  });

  it("advanced with no parent plugins composes nothing", () => {
    expect(starterPluginKeys("advanced", [])).toEqual([]);
  });

  it("the starter set keys are the framework parent's declared plugins", () => {
    expect(STARTER_PLUGIN_SET).toEqual(["ai", "docs"]);
  });
});

describe("expressDeclaredPluginEntry — consistency with the upgrade migration's authored shape", () => {
  it("string entries compose verbatim as extends refs", () => {
    expect(
      expressDeclaredPluginEntry("apps", "bos://other.near/other.dev", { extendsRef: EXTENDS_REF }),
    ).toEqual({
      extends: "bos://other.near/other.dev",
    });
  });

  it("an owned local workspace keeps its local development form", () => {
    const entry = {
      development: "local:plugins/_template",
      secrets: ["TEMPLATE_DATABASE_URL"],
    };
    expect(
      expressDeclaredPluginEntry("template", entry, {
        extendsRef: EXTENDS_REF,
        ownedLocalDirs: new Set(["plugins/_template"]),
      }),
    ).toEqual(entry);
  });

  it("an unowned local entry resolves from the parent runtime as a targeted extends ref", () => {
    const entry = {
      development: "local:plugins/ai",
      variables: { model: "gpt-4o-mini" },
      secrets: ["AI_API_KEY"],
      ui: { name: "ai-ui", development: "local:plugins/ai/ui" },
    };
    expect(
      expressDeclaredPluginEntry("ai", entry, {
        extendsRef: EXTENDS_REF,
        ownedLocalDirs: new Set<string>(),
      }),
    ).toEqual({
      variables: { model: "gpt-4o-mini" },
      secrets: ["AI_API_KEY"],
      ui: { name: "ai-ui" },
      extends: `${EXTENDS_REF}#plugins.ai`,
    });
  });

  it("a remote development ref is consumable in the child and survives", () => {
    const entry = {
      development: "https://dev.other.test",
      extends: "bos://other.near/other.dev#plugins.x",
    };
    expect(expressDeclaredPluginEntry("x", entry, { extendsRef: EXTENDS_REF })).toEqual(entry);
  });

  it("an entry without ownership context always resolves remotely", () => {
    const entry = { development: "local:plugins/docs", ui: { name: "docs-ui" } };
    const expressed = expressDeclaredPluginEntry("docs", entry, { extendsRef: EXTENDS_REF });
    expect(expressed.extends).toBe(`${EXTENDS_REF}#plugins.docs`);
    expect(expressed.development).toBeUndefined();
    expect(expressed.ui).toEqual({ name: "docs-ui" });
  });

  it("an authored extends ref is never overwritten", () => {
    const entry = { extends: "bos://other.near/other.dev#plugins.ai" };
    expect(expressDeclaredPluginEntry("ai", entry, { extendsRef: EXTENDS_REF })).toEqual(entry);
  });

  it("pipeline deploy state is stripped (authored configs carry none)", () => {
    const entry = {
      development: "local:plugins/votes",
      production: "https://cdn.example.test/votes/",
      integrity: "sha384-votes",
      ssr: "https://cdn.example.test/votes/ssr.js",
      secrets: ["VOTES_DATABASE_URL"],
    };
    expect(
      expressDeclaredPluginEntry("votes", entry, {
        extendsRef: EXTENDS_REF,
        ownedLocalDirs: new Set(["plugins/votes"]),
      }),
    ).toEqual({
      development: "local:plugins/votes",
      secrets: ["VOTES_DATABASE_URL"],
    });
  });

  it("non-object entries express as nothing", () => {
    expect(expressDeclaredPluginEntry("x", 42, { extendsRef: EXTENDS_REF })).toEqual({});
    expect(expressDeclaredPluginEntry("x", null, { extendsRef: EXTENDS_REF })).toEqual({});
    expect(expressDeclaredPluginEntry("x", ["a"], { extendsRef: EXTENDS_REF })).toEqual({});
  });

  it("ui opt-out survives verbatim", () => {
    const entry = { extends: "bos://other.near/other.dev#plugins.x", ui: false };
    expect(expressDeclaredPluginEntry("x", entry, { extendsRef: EXTENDS_REF })).toEqual(entry);
  });
});

describe("buildDeclaredPluginMap", () => {
  it("keys absent from the parent map are skipped, not emitted empty", () => {
    const parent = { plugins: { ai: { development: "local:plugins/ai" } } };
    expect(buildDeclaredPluginMap(["ai", "bogus"], parent, { extendsRef: EXTENDS_REF })).toEqual({
      ai: { extends: `${EXTENDS_REF}#plugins.ai` },
    });
  });

  it("null parent entries (omit sentinels) are skipped", () => {
    const parent = { plugins: { docs: null } };
    expect(buildDeclaredPluginMap(["docs"], parent, { extendsRef: EXTENDS_REF })).toEqual({});
  });

  it("a parent without plugins yields an empty map", () => {
    expect(buildDeclaredPluginMap(["ai"], null, { extendsRef: EXTENDS_REF })).toEqual({});
  });
});

describe("buildCompositionSummary — the spawn summary data", () => {
  it("app-level inheritance lists the parent slots the child does not own", () => {
    const parent = {
      app: {
        host: { development: "local:host" },
        ui: { development: "local:ui" },
        api: { development: "local:api" },
        auth: { development: "local:plugins/auth", secrets: ["AUTH_DATABASE_URL"] },
      },
    };
    const summary = buildCompositionSummary({}, parent, ["ui"]);
    expect(summary.inherited).toEqual(["core", "host", "api", "auth"]);
    expect(summary.declared).toEqual([]);
  });

  it("auth stays inherited — no override section owns it", () => {
    const parent = {
      app: {
        ui: { development: "local:ui" },
        auth: { development: "local:plugins/auth" },
      },
    };
    expect(buildCompositionSummary({}, parent, ["ui", "api"]).inherited).toEqual(["core", "auth"]);
  });

  it("a parent without app.auth inherits no auth", () => {
    const parent = { app: { ui: { development: "local:ui" } } };
    expect(buildCompositionSummary({}, parent, []).inherited).toEqual(["core", "ui"]);
  });

  it("declared entries carry source, authored mounts, and secret names only", () => {
    const declared = {
      ai: { extends: "bos://parent.near/parent.dev#plugins.ai", secrets: ["AI_API_KEY"] },
      docs: { development: "local:plugins/docs", routes: ["/docs"] },
      votes: { development: "local:plugins/votes" },
    };
    const summary = buildCompositionSummary(declared, { app: {} }, ["ui"]);
    expect(summary.declared).toEqual([
      { key: "ai", source: "extends", mounts: [], secrets: ["AI_API_KEY"] },
      { key: "docs", source: "local", mounts: ["/docs"], secrets: [] },
      { key: "votes", source: "local", mounts: [], secrets: [] },
    ]);
  });

  it("non-string secret values are filtered from the summary", () => {
    const summary = buildCompositionSummary(
      { ai: { secrets: ["AI_API_KEY", 42, null] } },
      null,
      [],
    );
    expect(summary.declared[0]?.secrets).toEqual(["AI_API_KEY"]);
  });
});
