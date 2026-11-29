import { Effect } from "effect";
import type { AdoptState } from "everything-dev/dev-adopt";
import type { RuntimeConfig } from "everything-dev/types";
import { describe, expect, it, vi } from "vitest";
import { PluginRpcServing } from "../../src/routes/api";
import {
  createAdoptTickScheduler,
  DEV_ADOPT_EVENT_COALESCE_MS,
  DEV_ADOPT_MIN_FALLBACK_POLL_MS,
  type DevAdoptSample,
  type DevAdoptTickDeps,
  devAdoptFallbackPollMs,
  localPluginSlots,
  runDevAdoptTick,
} from "../../src/services/dev-plugin-adopt";

const fingerprint = (digest: string) => ({
  digest,
  newestMtimeMs: 100,
  files: new Map(),
});

const sample = (key: string, container: string | null, label = key): DevAdoptSample => ({
  key,
  label,
  fingerprint: container === null ? null : fingerprint(container),
});

const makeDeps = () => {
  const order: string[] = [];
  const deps = {
    order,
    samples: vi.fn(async () => [sample("plugin:votes", "gen-a", "plugins/votes")]),
    reload: vi.fn(async (key: string) => {
      order.push(`reload:${key}`);
    }),
    logMove: vi.fn((line: string) => order.push(`move:${line}`)),
    logFailure: vi.fn((line: string) => order.push(`fail:${line}`)),
    now: vi.fn(() => 0),
    // Explicit: the tick's settle semantics under test, independent of the
    // production constant.
    settleMs: 1_000,
  } as DevAdoptTickDeps & {
    order: string[];
    reload: ReturnType<typeof vi.fn>;
    logMove: ReturnType<typeof vi.fn>;
    logFailure: ReturnType<typeof vi.fn>;
    now: () => number;
  };
  return deps;
};

const runTick = (deps: DevAdoptTickDeps, state: AdoptState) =>
  Effect.runPromise(runDevAdoptTick(deps, state) as Effect.Effect<AdoptState>);

describe("runDevAdoptTick", () => {
  it("a stable rebuild settles into one reload and one move log", async () => {
    const deps = makeDeps();
    deps.now = () => 0;
    let state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-a", "plugins/votes")] },
      { served: new Map(), pending: new Map() },
    );
    expect(deps.reload).not.toHaveBeenCalled();

    deps.now = () => 100;
    state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-b", "plugins/votes")] },
      state,
    );
    expect(deps.reload).not.toHaveBeenCalled();

    deps.now = () => 2_000;
    state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-b", "plugins/votes")] },
      state,
    );
    expect(deps.order).toEqual([
      "reload:plugin:votes",
      "move:[DevPluginAdopt] plugins/votes moved to generation 1",
    ]);
    expect(state.served.get("plugin:votes")?.generation).toBe(1);
  });

  it("a reload failure keeps the serving generation and logs the failure", async () => {
    const deps = makeDeps();
    deps.reload.mockRejectedValue(new Error("the rebuilt container never loaded"));
    deps.now = () => 0;
    let state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-a", "plugins/votes")] },
      { served: new Map(), pending: new Map() },
    );
    deps.now = () => 100;
    state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-b", "plugins/votes")] },
      state,
    );
    deps.now = () => 2_000;
    state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-b", "plugins/votes")] },
      state,
    );
    expect(deps.reload).toHaveBeenCalledTimes(1);
    expect(deps.logFailure).toHaveBeenCalledWith(
      expect.stringContaining("plugins/votes reload failed — keeping the serving generation"),
    );

    // The served entry rolled back: the settle window re-arms before the
    // move re-owes.
    deps.reload.mockResolvedValue(undefined);
    deps.now = () => 4_000;
    state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-b", "plugins/votes")] },
      state,
    );
    expect(deps.reload).toHaveBeenCalledTimes(1);
    deps.now = () => 6_000;
    state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-b", "plugins/votes")] },
      state,
    );
    expect(deps.reload).toHaveBeenCalledTimes(2);
    expect(state.served.get("plugin:votes")?.generation).toBe(1);
  });

  it("a sampling failure never reloads and never advances the state", async () => {
    const deps = makeDeps();
    (deps.samples as unknown as ReturnType<typeof vi.fn>) = vi.fn(async () => {
      throw new Error("dist walk failed");
    });
    const state = await runTick(deps, { served: new Map(), pending: new Map() });
    expect(deps.reload).not.toHaveBeenCalled();
    expect(deps.logFailure).toHaveBeenCalledWith(expect.stringContaining("dist sampling failed"));
    expect(state.served.size).toBe(0);
  });

  it("an unchanged generation is idempotent — no reload, no log", async () => {
    const deps = makeDeps();
    let state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-a", "plugins/votes")] },
      { served: new Map(), pending: new Map() },
    );
    state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-a", "plugins/votes")] },
      state,
    );
    state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-a", "plugins/votes")] },
      state,
    );
    expect(deps.reload).not.toHaveBeenCalled();
    expect(deps.logMove).not.toHaveBeenCalled();
  });
});

describe("localPluginSlots", () => {
  const plugin = (overrides: Record<string, unknown> = {}) => ({
    source: "local",
    localPath: "/repo/plugins/votes",
    ...overrides,
  });

  it("adopts only local, in-process loaded plugin children", () => {
    const config = {
      plugins: {
        votes: plugin(),
        registry: plugin({ source: "remote", localPath: undefined }),
        "call-only": plugin({ proxy: "https://prod.example.test" }),
      },
    } as unknown as RuntimeConfig;
    const loaded = {
      votes: { key: "votes" },
      "call-only": { key: "call-only", proxy: { target: "https://prod.example.test" } },
    } as unknown as Record<string, { key: string }>;
    expect(localPluginSlots(config, loaded as never)).toEqual(["votes"]);
  });
});

describe("createAdoptTickScheduler (the fs.watch wiring)", () => {
  const scheduler = () => createAdoptTickScheduler({ coalesceMs: 75, pollMs: 2_000 });

  it("a rebuild burst coalesces into one tick after the trailing window", () => {
    const s = scheduler();
    s.onDistEvent(0);
    s.onDistEvent(10);
    s.onDistEvent(20);
    expect(s.takeDueTick(20)).toBe(false);
    expect(s.waitMs(20)).toBe(DEV_ADOPT_EVENT_COALESCE_MS);
    expect(s.takeDueTick(94)).toBe(false);
    expect(s.takeDueTick(95)).toBe(true);
    expect(s.waitMs(96)).toBe(DEV_ADOPT_MIN_FALLBACK_POLL_MS);
  });

  it("a later event pushes the window out — still one tick for the burst", () => {
    const s = scheduler();
    s.onDistEvent(0);
    s.onDistEvent(60);
    expect(s.takeDueTick(75)).toBe(false);
    expect(s.takeDueTick(134)).toBe(false);
    expect(s.takeDueTick(135)).toBe(true);
  });

  it("with no events the slow fallback poll is the only cadence", () => {
    const s = scheduler();
    expect(s.waitMs(0)).toBe(DEV_ADOPT_MIN_FALLBACK_POLL_MS);
    expect(s.waitMs(1_000)).toBe(DEV_ADOPT_MIN_FALLBACK_POLL_MS);
    expect(s.takeDueTick(DEV_ADOPT_MIN_FALLBACK_POLL_MS)).toBe(true);
  });

  it("a poll landing inside a pending event's window waits for the window", () => {
    const s = scheduler();
    s.onDistEvent(1_990);
    expect(s.waitMs(1_999)).toBe(66);
    expect(s.takeDueTick(2_000)).toBe(false);
    expect(s.takeDueTick(2_065)).toBe(true);
  });

  it("an event during a running tick re-owes one more tick", () => {
    const s = scheduler();
    s.onDistEvent(0);
    expect(s.takeDueTick(75)).toBe(true);
    s.onDistEvent(76);
    expect(s.waitMs(76)).toBe(75);
    expect(s.takeDueTick(100)).toBe(false);
    expect(s.takeDueTick(151)).toBe(true);
    expect(s.waitMs(152)).toBe(DEV_ADOPT_MIN_FALLBACK_POLL_MS);
  });
});

describe("devAdoptFallbackPollMs", () => {
  it("floors the fallback poll at two seconds regardless of the caller's interval", () => {
    expect(devAdoptFallbackPollMs(200)).toBe(2_000);
    expect(devAdoptFallbackPollMs(1_000)).toBe(2_000);
    expect(devAdoptFallbackPollMs(5_000)).toBe(5_000);
  });
});

describe("PluginRpcServing (the dev adopt's swap seam)", () => {
  it("a swapped cell serves the new generation without re-mounting", () => {
    const serving = new PluginRpcServing((router) => ({ router }) as never);
    const cell = { handler: { router: "router-gen-1" }, effectContext: "ctx-1" };
    serving.cells.set("votes", cell as never);

    expect(serving.swap("votes", "router-gen-2", "ctx-2")).toBe(true);
    expect(cell.handler).toEqual({ router: "router-gen-2" });
    expect(cell.effectContext).toBe("ctx-2");

    expect(serving.swap("unknown-plugin", "router-x", "ctx-x")).toBe(false);
  });
});
