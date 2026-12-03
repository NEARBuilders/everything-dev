import { describe, expect, it } from "vitest";
import {
  composeStatusVerdict,
  explainSubject,
  pairSlots,
  summarizeConfigChange,
} from "../../src/services/compose/report";
import type { CompositionLockfile } from "../../src/services/lockfile/schema";

const lock = (remotes: CompositionLockfile["remotes"]): CompositionLockfile =>
  ({
    schemaVersion: 2,
    kind: "everything-dev/composition-lockfile",
    runtimeRef: "bos://dev.near/dev.everything.dev",
    release: "2.0.0-rc.21",
    pointerDigest: "sha256-frozen00000000000",
    resolvedAt: "2026-12-01T00:00:00.000Z",
    remotes,
    drift: [],
  }) as unknown as CompositionLockfile;

describe("pairSlots", () => {
  it("matches a slot when the serving digest equals any frozen digest flavor", () => {
    const frozen = lock({
      ui: { kind: "descriptor", digest: { manifest: "sha256-matches" }, integrity: null },
    });
    const slots = pairSlots(frozen, { remotes: { ui: "sha256-matches" } });
    expect(slots).toEqual([
      { key: "ui", state: "parity", serving: "sha256-matches", frozen: "sha256-matches" },
    ]);
  });

  it("names the drift when both sides exist and no flavor matches", () => {
    const frozen = lock({
      docs: { kind: "descriptor", digest: { manifest: "sha256-frozen" }, integrity: null },
    });
    const slots = pairSlots(frozen, { remotes: { docs: "sha256-served" } });
    expect(slots[0]?.state).toBe("differ");
  });

  it("calls a served slot unlocked when the lockfile never froze it", () => {
    const slots = pairSlots(null, { remotes: { ui: "sha256-served" } });
    expect(slots[0]?.state).toBe("unlocked");
  });

  it("calls a frozen slot pointerless when the serving pointer omits it", () => {
    const frozen = lock({
      ui: { kind: "descriptor", digest: { manifest: "sha256-frozen" }, integrity: null },
    });
    const slots = pairSlots(frozen, { remotes: {} });
    expect(slots[0]?.state).toBe("pointerless");
  });

  it("drifts when the host flags restartRequired even at parity", () => {
    const frozen = lock({
      ui: { kind: "descriptor", digest: { manifest: "sha256-matches" }, integrity: null },
    });
    const slots = pairSlots(frozen, { remotes: { ui: "sha256-matches" } });
    expect(composeStatusVerdict(slots, { restartRequired: ["auth"] }, frozen)).toBe("drift");
    expect(composeStatusVerdict(slots, { remotes: {} }, frozen)).toBe("ok");
  });
});

describe("summarizeConfigChange", () => {
  it("names the first publish", () => {
    expect(summarizeConfigChange(null, { ui: {} })).toBe("first recorded publish");
  });

  it("lists changed sections and counts pin moves", () => {
    const previous = {
      ui: { production: "https://old.test" },
      plugins: { docs: { production: "https://docs-v1.test" }, ai: {} },
    };
    const current = {
      ui: { production: "https://old.test" },
      plugins: { docs: { production: "https://docs-v2.test" }, ai: {} },
    };
    expect(summarizeConfigChange(previous, current)).toContain("plugins changed");
    expect(summarizeConfigChange(previous, current)).toContain("1 pin moved");
  });

  it("reports no top-level change when identical", () => {
    expect(summarizeConfigChange({ ui: {} }, { ui: {} })).toBe("no top-level change");
  });
});

describe("explainSubject", () => {
  const frozen = lock({
    docs: { kind: "descriptor", digest: { manifest: "sha256-frozen" }, integrity: null },
  });

  it("traces a remote from the lockfile and the serving pointer", () => {
    const result = explainSubject({
      subject: "docs",
      lock: frozen,
      lockPointerDigest: "sha256-frozen00000000000",
      version: { remotes: { docs: "sha256-frozen" } },
      runtimeMap: null,
      health: null,
    });
    expect(result.kind).toBe("remote");
    expect(result.lines.join("\n")).toContain("frozen pin: sha256-froze…");
    expect(result.lines.join("\n")).toContain("serving: sha256-froze… · parity");
  });

  it("traces a route from the runtime map, including declined claims", () => {
    const result = explainSubject({
      subject: "/docs",
      lock: frozen,
      lockPointerDigest: null,
      version: null,
      runtimeMap: {
        routes: [{ path: "/docs", owner: "docs", mount: "public" }],
        declined: [
          {
            owner: "proposals",
            id: "/docs",
            cause: "core-wins",
            detail: 'path "/docs" is declared by core ui',
          },
        ],
      },
      health: { warnings: ['skew guard: plugin "docs" declares react 19.2.0'] },
    });
    expect(result.kind).toBe("route");
    expect(result.lines.join("\n")).toContain("route owner: docs (mount public)");
    expect(result.lines.join("\n")).toContain("declined claim: proposals//docs — core-wins");
    expect(result.lines.join("\n")).toContain("guard warning: skew guard");
  });

  it("is honest when nothing names the subject", () => {
    const result = explainSubject({
      subject: "/nope",
      lock: null,
      lockPointerDigest: null,
      version: null,
      runtimeMap: { routes: [], declined: [] },
      health: null,
    });
    expect(result.lines.join("\n")).toContain("no lockfile");
    expect(result.lines.join("\n")).toContain("no guard verdict names this subject");
  });
});
