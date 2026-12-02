import { Effect } from "effect";
import type { AdoptState } from "everything-dev/dev/adopt";
import type { RuntimeConfig } from "everything-dev/types";
import { describe, expect, it, vi } from "vitest";
import { PluginRpcServing } from "../../src/routes/api";
import {
  adoptSlotKeys,
  createAdoptTickScheduler,
  DEV_ADOPT_EVENT_COALESCE_MS,
  DEV_ADOPT_MIN_FALLBACK_POLL_MS,
  type DevAdoptSample,
  type DevAdoptTickDeps,
  devAdoptFallbackPollMs,
  localPluginSlots,
  runDevAdoptTick,
  runSlotRecoveryTick,
  type SlotRecoveryState,
  type SlotRecoveryTickDeps,
} from "../../src/services/dev-plugin-adopt";
import { failedLoadableSlots } from "../../src/services/plugins";

const dist = (digest: string) => ({
  digest,
  newestMtimeMs: 100,
  files: new Map(),
});

const sample = (key: string, container: string | null, label = key): DevAdoptSample => ({
  key,
  label,
  sample: container === null ? null : dist(container),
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

  it("a ready marker adopts on the first tick — no settle window (#1103)", async () => {
    const deps = makeDeps();
    deps.now = () => 0;
    let state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-a", "plugins/votes")] },
      { served: new Map(), pending: new Map() },
    );
    expect(deps.reload).not.toHaveBeenCalled();

    deps.now = () => 100;
    state = await runTick(
      {
        ...deps,
        samples: async () => [
          { ...sample("plugin:votes", "gen-b", "plugins/votes"), buildReady: true },
        ],
        sampleOne: async () =>
          ({ ...sample("plugin:votes", "gen-b", "plugins/votes"), buildReady: true }) as const,
      },
      state,
    );
    expect(deps.reload).toHaveBeenCalledTimes(1);
    expect(state.served.get("plugin:votes")?.generation).toBe(1);
  });

  it("a building marker never reloads — the ready flip re-arms (#1103)", async () => {
    const deps = makeDeps();
    deps.now = () => 0;
    let state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-a", "plugins/votes")] },
      { served: new Map(), pending: new Map() },
    );

    for (const now of [100, 5_000]) {
      deps.now = () => now;
      state = await runTick(
        {
          ...deps,
          samples: async () => [
            { ...sample("plugin:votes", "mid-rebuild", "plugins/votes"), buildReady: false },
          ],
        },
        state,
      );
    }
    expect(deps.reload).not.toHaveBeenCalled();
    expect(state.served.get("plugin:votes")?.content).toBe("gen-a");

    deps.now = () => 5_100;
    state = await runTick(
      {
        ...deps,
        samples: async () => [
          { ...sample("plugin:votes", "gen-b", "plugins/votes"), buildReady: true },
        ],
        sampleOne: async () =>
          ({ ...sample("plugin:votes", "gen-b", "plugins/votes"), buildReady: true }) as const,
      },
      state,
    );
    expect(deps.reload).toHaveBeenCalledTimes(1);
    expect(state.served.get("plugin:votes")?.generation).toBe(1);
  });

  it("a rebuild that starts between the sample and the commit defers the move (#1103)", async () => {
    const deps = makeDeps();
    deps.now = () => 0;
    let state = await runTick(
      { ...deps, samples: async () => [sample("plugin:votes", "gen-a", "plugins/votes")] },
      { served: new Map(), pending: new Map() },
    );

    deps.now = () => 100;
    state = await runTick(
      {
        ...deps,
        samples: async () => [
          { ...sample("plugin:votes", "gen-b", "plugins/votes"), buildReady: true },
        ],
        sampleOne: async () =>
          ({ ...sample("plugin:votes", "gen-b", "plugins/votes"), buildReady: false }) as const,
      },
      state,
    );
    expect(deps.reload).not.toHaveBeenCalled();
    expect(deps.logFailure).toHaveBeenCalledWith(
      expect.stringContaining("adopt deferred — a rebuild is in flight"),
    );
    expect(state.served.get("plugin:votes")?.content).toBe("gen-a");

    deps.now = () => 5_000;
    state = await runTick(
      {
        ...deps,
        samples: async () => [
          { ...sample("plugin:votes", "gen-b", "plugins/votes"), buildReady: true },
        ],
        sampleOne: async () =>
          ({ ...sample("plugin:votes", "gen-b", "plugins/votes"), buildReady: true }) as const,
      },
      state,
    );
    expect(deps.reload).toHaveBeenCalledTimes(1);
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

describe("adoptSlotKeys (#1032 — the api/auth app slots join the adopt set)", () => {
  const local = (localPath = "/repo/api") => ({ source: "local", localPath });

  it("orders auth first, plugins next, api last", () => {
    const config = {
      auth: local("/repo/plugins/auth"),
      api: local("/repo/api"),
      plugins: {
        votes: { source: "local", localPath: "/repo/plugins/votes" },
        registry: { source: "local", localPath: "/repo/plugins/registry" },
      },
    } as unknown as RuntimeConfig;
    const loaded = {
      auth: { loadArgs: { runtimeId: "auth", config: {} } },
      votes: { loadArgs: { runtimeId: "votes", config: {} } },
      registry: { loadArgs: { runtimeId: "registry", config: {} } },
      api: { loadArgs: { runtimeId: "api", config: {} } },
    } as never;
    expect(adoptSlotKeys(config, loaded)).toEqual(["auth", "votes", "registry", "api"]);
  });

  it("a slot that is remote or has no captured load args stays out (restart-only)", () => {
    const config = {
      auth: { source: "remote", localPath: undefined },
      api: local("/repo/api"),
      plugins: { votes: { source: "local", localPath: "/repo/plugins/votes" } },
    } as unknown as RuntimeConfig;
    const loaded = {
      votes: { loadArgs: { runtimeId: "votes", config: {} } },
      api: { key: "api" },
    } as never;
    expect(adoptSlotKeys(config, loaded)).toEqual(["votes"]);
  });
});

describe("runDevAdoptTick afterMoves (#1032 — the composed-surface refresh)", () => {
  it("runs afterMoves once with the committed keys, after the reloads", async () => {
    const deps = makeDeps();
    const order = deps.order as string[];
    const reload = vi.fn(async (key: string) => {
      order.push(`reload:${key}`);
    });
    const afterMoves = vi.fn(async (committed: readonly string[]) => {
      order.push(`afterMoves:${committed.join("+")}`);
    });

    let next = await runTick(
      {
        ...deps,
        samples: async () => [sample("auth", "gen-a"), sample("api", "gen-a")],
        reload,
        afterMoves,
      },
      { served: new Map(), pending: new Map() } as never,
    );
    deps.now = () => 100;
    next = await runTick(
      {
        ...deps,
        samples: async () => [sample("auth", "gen-b"), sample("api", "gen-b")],
        reload,
        afterMoves,
      },
      next as never,
    );
    deps.now = () => 2_000;
    next = await runTick(
      {
        ...deps,
        samples: async () => [sample("auth", "gen-b"), sample("api", "gen-b")],
        reload,
        afterMoves,
      },
      next as never,
    );

    expect(order).toEqual([
      "reload:auth",
      "move:[DevPluginAdopt] auth moved to generation 1",
      "reload:api",
      "move:[DevPluginAdopt] api moved to generation 1",
      "afterMoves:auth+api",
    ]);
    expect(afterMoves).toHaveBeenCalledTimes(1);
  });

  it("afterMoves is not called when no move commits, and its failure keeps the committed moves", async () => {
    const deps = makeDeps();
    const afterMoves = vi.fn(async () => {
      throw new Error("swap blew up");
    });
    let samples = async () => [sample("api", "gen-a")];

    let next = await runTick({ ...deps, samples, afterMoves }, {
      served: new Map(),
      pending: new Map(),
    } as never);
    expect(afterMoves).not.toHaveBeenCalled();

    deps.now = () => 100;
    samples = async () => [sample("api", "gen-b")];
    next = await runTick({ ...deps, samples, afterMoves }, next as never);
    deps.now = () => 2_000;
    next = await runTick({ ...deps, samples, afterMoves }, next as never);
    expect(afterMoves).toHaveBeenCalledTimes(1);
    expect(deps.order.some((line) => line.startsWith("fail:"))).toBe(true);
    expect(next.served.get("api")?.generation).toBe(1);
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

  it("swapApi rebuilds the api slot's handlers around the fresh router + merged context", () => {
    const serving = new PluginRpcServing((router) => ({ router }) as never);
    expect(serving.swapApi("router-x", {} as never, "ctx-x")).toBe(false);

    serving.api = serving.buildApiCell(
      "router-gen-1",
      { title: "Test", account: "acct", host: { url: "http://h" } } as never,
      "ctx-1",
    );
    const first = serving.api;
    expect(first.router).toBe("router-gen-1");
    expect(first.rpcHandler).toEqual({ router: "router-gen-1" });
    expect(first.effectContext).toBe("ctx-1");

    expect(serving.swapApi("router-gen-2", { title: "Test" } as never, "ctx-2")).toBe(true);
    expect(serving.api).toBe(first);
    expect(first.router).toBe("router-gen-2");
    expect(first.rpcHandler).toEqual({ router: "router-gen-2" });
    expect(first.effectContext).toBe("ctx-2");
  });
});

describe("failedLoadableSlots (#1259 done-when 2 — the boot-recovery set)", () => {
  it("local loadable slots without a loaded record are the recovery set", () => {
    const config = {
      auth: { source: "local", localPath: "/repo/plugins/auth", url: "http://l:3002" },
      api: { source: "local", localPath: "/repo/api", url: "http://l:3001" },
      plugins: {
        votes: { source: "local", localPath: "/repo/plugins/votes", url: "http://l:3010" },
      },
    } as unknown as RuntimeConfig;
    const loaded = {
      votes: { loadArgs: { runtimeId: "votes", config: {} } },
    } as never;
    expect(failedLoadableSlots(config, loaded)).toEqual(["auth", "api"]);
  });

  it("remote slots, call-only records, and loaded slots never join", () => {
    const config = {
      auth: { source: "local", localPath: "/repo/plugins/auth", url: "http://l:3002" },
      api: { source: "remote", localPath: undefined, url: "https://x" },
      plugins: {
        remote: {
          source: "remote",
          url: "https://x",
          localPath: undefined,
        },
        votes: {
          source: "local",
          localPath: "/repo/plugins/votes",
          url: "http://l:3010",
          contractUrl: "https://x/contract",
        },
      },
    } as unknown as RuntimeConfig;
    const loaded = {
      auth: { loadArgs: { runtimeId: "auth", config: {} } },
      votes: { proxy: { target: "https://x" } },
    } as never;
    expect(failedLoadableSlots(config, loaded)).toEqual([]);
  });
});

describe("runSlotRecoveryTick (#1259 done-when 2 — one recovery tick)", () => {
  const makeDeps = () => {
    const order: string[] = [];
    const deps = {
      order,
      buildReady: vi.fn(async () => true as boolean | undefined),
      attempt: vi.fn(async (key: string) => {
        order.push(`attempt:${key}`);
      }),
      logRecovered: vi.fn((line: string) => order.push(`recovered:${line}`)),
      logFailure: vi.fn((line: string) => order.push(`fail:${line}`)),
      elapsedMs: vi.fn(() => 0),
    } as SlotRecoveryTickDeps & {
      order: string[];
      attempt: ReturnType<typeof vi.fn>;
      logFailure: ReturnType<typeof vi.fn>;
      buildReady: (key: string) => Promise<boolean | undefined>;
      elapsedMs: () => number;
    };
    return deps;
  };

  const runTick = (deps: SlotRecoveryTickDeps, state: SlotRecoveryState) =>
    Effect.runPromise(runSlotRecoveryTick(deps, state) as Effect.Effect<SlotRecoveryState>);

  it("a ready slot attempts, logs one recovered line, and leaves the pending set", async () => {
    const deps = makeDeps();
    const state = await runTick(deps, { pending: ["auth"], announced: new Set() });
    expect(state.pending).toEqual([]);
    expect(deps.attempt).toHaveBeenCalledWith("auth");
    expect(deps.logRecovered).toHaveBeenCalledTimes(1);
  });

  it("a mid-build child defers without attempting; a missing signal still attempts", async () => {
    const deps = makeDeps();
    deps.buildReady = vi.fn(async () => false);
    const deferred = await runTick(deps, { pending: ["auth"], announced: new Set() });
    expect(deferred.pending).toEqual(["auth"]);
    expect(deps.attempt).not.toHaveBeenCalled();

    deps.buildReady = vi.fn(async () => undefined);
    const noSignal = await runTick(deps, { pending: ["auth"], announced: new Set() });
    expect(noSignal.pending).toEqual([]);
    expect(deps.attempt).toHaveBeenCalled();
  });

  it("a failed attempt logs once per key and retries quietly", async () => {
    const deps = makeDeps();
    deps.attempt = vi.fn(async () => {
      throw new Error("still broken");
    });
    const first = await runTick(deps, { pending: ["auth"], announced: new Set() });
    expect(first.pending).toEqual(["auth"]);
    expect(first.announced.has("auth")).toBe(true);
    expect(deps.logFailure).toHaveBeenCalledTimes(1);

    const second = await runTick(deps, { pending: first.pending, announced: first.announced });
    expect(second.pending).toEqual(["auth"]);
    expect(deps.logFailure).toHaveBeenCalledTimes(1);
  });

  it("past the deadline every pending key gives up with one loud line each", async () => {
    const deps = makeDeps();
    deps.elapsedMs = () => Number.MAX_SAFE_INTEGER;
    const state = await runTick(deps, { pending: ["auth", "api"], announced: new Set() });
    expect(state.pending).toEqual([]);
    expect(deps.attempt).not.toHaveBeenCalled();
    expect(deps.logFailure).toHaveBeenCalledTimes(2);
    expect(deps.order.some((line) => line.includes("gave up"))).toBe(true);
  });

  it("wall-clock time never trips the budget — only elapsed milliseconds do", async () => {
    const deps = makeDeps();
    deps.elapsedMs = () => 0;
    const state = await runTick(deps, { pending: ["auth"], announced: new Set() });
    expect(state.pending).toEqual([]);
    expect(deps.logFailure).not.toHaveBeenCalled();
    expect(deps.attempt).toHaveBeenCalled();
  });
});
