import { type FSWatcher, watch } from "node:fs";
import path from "node:path";
import { Deferred, Effect, type Scope } from "effect";
import {
  type AdoptState,
  advanceAdopt,
  type BackendDistSample,
  createBackendDistSampler,
  DEV_ADOPT_POLL_MS,
  DEV_ADOPT_SETTLE_MS,
  type DevBuildSignal,
  distDigestOf,
  initialAdoptState,
  readDevBuildSignal,
} from "everything-dev/dev/adopt";
import type { RuntimeConfig } from "everything-dev/types";
import type { PluginRpcServing } from "../routes/api";
import { mergedEffectContextOf } from "../routes/api";
import { logger } from "../utils/logger";
import { recordCompositionEvent } from "./composition-events";
import type { HostPluginEntry, PluginResult } from "./plugins";
import { describeCauseChain } from "./snapshot-watch";

/**
 * The dev serving plane's adopt set (issue #942): plugin children the host
 * federation-loads in-process. Since #1032 the adopt set also covers the
 * `api` and `auth` app slots — their serving seams (the api slot cell, the
 * auth rpc cell, the session middleware's per-request factory read, the
 * per-request auth services resolution) read live entries, so a reload can
 * swap them like any plugin. Call-only attachments never load.
 */
export const localPluginSlots = (
  config: RuntimeConfig,
  loaded: PluginResult["plugins"],
): string[] => {
  const slots: string[] = [];
  for (const [key, plugin] of Object.entries(config.plugins ?? {})) {
    if (plugin.source !== "local" || !plugin.localPath) continue;
    const record = loaded[key];
    if (!record || record.proxy) continue;
    slots.push(key);
  }
  return slots;
};

/**
 * The full adopt set in reload order (#1032): auth → plugins → api — the api
 * shell re-binds sibling clients at initialize, so it reloads after them.
 * Local AND loaded only (a boot failure has no load args to reload).
 */
export const adoptSlotKeys = (config: RuntimeConfig, loaded: PluginResult["plugins"]): string[] => {
  const keys: string[] = [];
  const auth = config.auth;
  if (auth?.source === "local" && auth.localPath && loaded.auth?.loadArgs) keys.push("auth");
  keys.push(...localPluginSlots(config, loaded));
  const api = config.api;
  if (api?.source === "local" && api.localPath && loaded.api?.loadArgs) keys.push("api");
  return keys;
};

export interface DevAdoptSample {
  readonly key: string;
  readonly label: string;
  readonly sample: BackendDistSample | null;
  readonly buildReady?: boolean;
}

export interface DevAdoptTickDeps {
  /** Sample every watched workspace's built dist (one sampler per slot). */
  readonly samples: () => Promise<readonly DevAdoptSample[]>;
  /** Re-sample ONE slot immediately before committing its move (#1103) —
   * a rebuild that started since the tick's sample defers the move. */
  readonly sampleOne?: (key: string) => Promise<DevAdoptSample | null>;
  /** Commit the adopt: reload the instance and swap the serving cell.
   * Failure keeps the old generation serving; the move re-ows next tick. */
  readonly reload: (key: string) => Promise<void>;
  /** Run once after the tick's moves commit (#1032): the api slot re-loads
   * when siblings moved, and the merged context cell follows. */
  readonly afterMoves?: (committedKeys: readonly string[]) => Promise<void>;
  readonly logMove: (line: string) => void;
  readonly logFailure: (line: string) => void;
  /** The settle window and the clock — seams for the tick tests. */
  readonly settleMs?: number;
  readonly now?: () => number;
}

/**
 * One dev adopt tick (issue #942): sample → settle → reload each moved
 * plugin; a move commits only after the new dist content settles (the
 * shared state machine), and a failed reload rolls back so the next tick
 * re-owes it — the old generation keeps serving until the fresh one loads.
 */
export const runDevAdoptTick = (deps: DevAdoptTickDeps, state: AdoptState) =>
  Effect.gen(function* () {
    const samples = yield* Effect.tryPromise(deps.samples).pipe(
      Effect.catch((cause) => {
        deps.logFailure(
          `[DevPluginAdopt] dist sampling failed — keeping the serving generation: ${
            cause instanceof Error ? cause.message : String(cause)
          }`,
        );
        return Effect.succeed(null);
      }),
    );
    if (!samples) return state;

    const advanced = advanceAdopt(state, {
      now: (deps.now ?? Date.now)(),
      settleMs: deps.settleMs ?? DEV_ADOPT_SETTLE_MS,
      observations: samples.map((sample) => ({
        key: sample.key,
        sample: sample.sample,
        buildReady: sample.buildReady,
      })),
    });
    if (advanced.moves.length === 0) return advanced.state;

    let working = advanced.state;
    const committedKeys: string[] = [];
    for (const move of advanced.moves) {
      const sample = samples.find((candidate) => candidate.key === move.key);
      const label = sample?.label ?? move.key;
      const previous = state.served.get(move.key);

      // Pre-commit re-verify (#1103): a signal that went building — or
      // content that moved on — since the tick's sample defers the move;
      // the ready flip wakes the next tick and it re-arms.
      if (deps.sampleOne && sample?.buildReady !== undefined) {
        const still = yield* Effect.tryPromise(() => deps.sampleOne!(move.key)).pipe(
          Effect.match({
            onSuccess: (value) => value,
            onFailure: () => null,
          }),
        );
        if (!still || still.buildReady !== true || distDigestOf(still.sample) !== move.content) {
          deps.logFailure(
            `[DevPluginAdopt] ${label} adopt deferred — a rebuild is in flight; the next ready signal re-arms it`,
          );
          const served = new Map(working.served);
          if (previous) served.set(move.key, previous);
          else served.delete(move.key);
          working = { ...working, served };
          continue;
        }
      }

      const committed = yield* Effect.tryPromise(() => deps.reload(move.key)).pipe(
        Effect.match({
          onSuccess: () => true,
          onFailure: (cause) => {
            deps.logFailure(
              `[DevPluginAdopt] ${label} reload failed — keeping the serving generation: ${describeCauseChain(cause)}`,
            );
            return false;
          },
        }),
      );
      if (!committed) {
        const served = new Map(working.served);
        if (previous) served.set(move.key, previous);
        else served.delete(move.key);
        working = { ...working, served };
        continue;
      }
      committedKeys.push(move.key);
      deps.logMove(`[DevPluginAdopt] ${label} moved to generation ${move.generation}`);
    }
    const afterMoves = deps.afterMoves;
    if (committedKeys.length > 0 && afterMoves) {
      yield* Effect.tryPromise(() => afterMoves(committedKeys)).pipe(
        Effect.match({
          onSuccess: () => true,
          onFailure: (cause) => {
            deps.logFailure(
              `[DevPluginAdopt] post-move refresh failed — the composed /api surface keeps its current generation: ${describeCauseChain(cause)}`,
            );
            return false;
          },
        }),
      );
    }
    return working;
  });

const workspaceLabel = (localPath: string, rootHint?: string): string => {
  const root = rootHint ?? process.cwd();
  const relative = path.relative(root, path.resolve(root, localPath));
  if (relative && !relative.startsWith("..")) return relative;
  return path.basename(localPath);
};

/** The trailing window that collapses one rebuild's fs.watch burst into one tick (issue #1068). */
export const DEV_ADOPT_EVENT_COALESCE_MS = 75;

/** The fallback poll's floor — the loop's only recurring cadence, never a fast poll again. */
export const DEV_ADOPT_MIN_FALLBACK_POLL_MS = 2_000;

export const devAdoptFallbackPollMs = (intervalMs: number): number =>
  Math.max(intervalMs, DEV_ADOPT_MIN_FALLBACK_POLL_MS);

/**
 * The event-driven tick debt (issue #1068): an fs.watch event owes a tick
 * after the trailing window — a rebuild's burst coalesces into ONE tick —
 * and the slow poll drains settles when no event fires; a wake before the
 * window elapses leaves the debt owed (ticks never overlap, one per `true`).
 */
export interface AdoptTickScheduler {
  readonly onDistEvent: (nowMs: number) => void;
  readonly waitMs: (nowMs: number) => number;
  readonly takeDueTick: (nowMs: number) => boolean;
}

export const createAdoptTickScheduler = (input: {
  readonly coalesceMs: number;
  readonly pollMs: number;
}): AdoptTickScheduler => {
  let owed = false;
  let dueAtMs = 0;
  return {
    onDistEvent: (nowMs) => {
      owed = true;
      dueAtMs = nowMs + input.coalesceMs;
    },
    waitMs: (nowMs) => (owed ? Math.max(0, dueAtMs - nowMs) : input.pollMs),
    takeDueTick: (nowMs) => {
      if (owed && nowMs < dueAtMs) return false;
      owed = false;
      return true;
    },
  };
};

export interface DevAdoptHandle {
  /** Serving generation per adopted key (1 = first adopted move past boot). */
  readonly generations: Map<string, number>;
}

/**
 * The dev host's adopt loop (issue #942): the host federation-loads plugin
 * children in-process, so a plugin rebuild reaches serving only through a
 * reload HERE (dev only, never proxy mode). The loop owns the generation
 * state; each tick reloads moved plugins sequentially and swaps the serving
 * cell atomically — old handler or new, never a mix (#941's production
 * analogue; the two never arm together). Event-driven since #1068: fs.watch
 * on every sampled dist owes one coalesced tick per rebuild burst; the
 * digest-verified settle machine (ADR 0051) is untouched; the slow
 * poll (floored at 2s) is the only recurring cadence, draining settle
 * windows and covering watcher gaps — watcher failure degrades that dist
 * to poll-only, never to no-adoption. A disarmed arm returns an empty map
 * (/health reports `devAdopt` only when non-empty).
 */
export const forkDevPluginAdopt = (input: {
  readonly config: RuntimeConfig;
  readonly plugins: PluginResult;
  readonly serving: PluginRpcServing;
  readonly intervalMs?: number;
}): Effect.Effect<DevAdoptHandle, never, Scope.Scope> =>
  Effect.gen(function* () {
    if (input.config.env !== "development") return { generations: new Map() };
    if (!input.plugins.runtime) return { generations: new Map() };

    const slots = adoptSlotKeys(input.config, input.plugins.plugins);
    if (slots.length === 0) return { generations: new Map() };

    const localPathOf = (key: string): string | undefined =>
      key === "api"
        ? input.config.api?.source === "local"
          ? input.config.api.localPath
          : undefined
        : key === "auth"
          ? input.config.auth?.source === "local"
            ? input.config.auth.localPath
            : undefined
          : input.config.plugins?.[key]?.localPath;

    const samplers = new Map<string, () => Promise<BackendDistSample | null>>();
    const buildSignals = new Map<string, () => Promise<DevBuildSignal>>();
    for (const key of slots) {
      const localPath = localPathOf(key);
      if (!localPath) continue;
      samplers.set(key, createBackendDistSampler(localPath));
      buildSignals.set(key, () => readDevBuildSignal(localPath));
    }
    if (samplers.size === 0) return { generations: new Map() };

    const sampleSlot = async (key: string): Promise<DevAdoptSample | null> => {
      const sample = samplers.get(key);
      const signal = buildSignals.get(key);
      if (!sample) return null;
      const status = signal ? await signal() : null;
      return {
        key,
        label: labelOf(key),
        sample: await sample(),
        buildReady: status === null ? undefined : status === "ready",
      };
    };

    const fallbackPollMs = devAdoptFallbackPollMs(input.intervalMs ?? DEV_ADOPT_POLL_MS);
    const scheduler = createAdoptTickScheduler({
      coalesceMs: DEV_ADOPT_EVENT_COALESCE_MS,
      pollMs: fallbackPollMs,
    });
    const pluginRuntime = input.plugins.runtime;
    // The label root: the host child's cwd is one level under the config
    // root — derive from the host slot so labels are repo-relative.
    const hostLocalPath =
      input.config.host?.source === "local" ? input.config.host.localPath : undefined;
    const rootHint = hostLocalPath
      ? path.dirname(path.resolve(process.cwd(), hostLocalPath))
      : undefined;
    const labelOf = (key: string) =>
      key === "api" || key === "auth"
        ? key
        : workspaceLabel(input.config.plugins?.[key]?.localPath ?? key, rootHint);

    const reload = async (key: string): Promise<void> => {
      const record: HostPluginEntry | undefined = input.plugins.plugins[key];
      const loadArgs = record?.loadArgs;
      if (!record || !loadArgs) {
        throw new Error(`no captured load args for ${key} — cannot reload`);
      }
      // Sibling clients re-bind to the CURRENT entries — the boot-captured
      // map would re-bind old generations into the fresh initialize.
      const freshSiblings = Object.fromEntries(
        Object.entries(loadArgs.plugins ?? {}).map(([depKey, captured]) => {
          const current = input.plugins.plugins[depKey];
          return [
            depKey,
            current ? { client: current.createClient, router: current.router } : captured,
          ];
        }),
      );
      const fresh = (await pluginRuntime.reloadPlugin(
        loadArgs.runtimeId,
        loadArgs.config as never,
        Object.keys(freshSiblings).length > 0 ? freshSiblings : undefined,
      )) as unknown as {
        createClient: (context?: unknown) => unknown;
        router: unknown;
        metadata: { remoteUrl: string; version?: string };
        initialized?: { effectContext?: unknown; warnings?: unknown };
      };
      const updated: HostPluginEntry = {
        ...record,
        createClient: fresh.createClient,
        router: fresh.router,
        metadata: fresh.metadata,
        initialized: fresh.initialized as HostPluginEntry["initialized"],
        loadArgs: { ...loadArgs, plugins: freshSiblings },
      };
      input.plugins.plugins[key] = updated;
      if (key === "auth") {
        input.plugins.auth = updated;
        input.plugins.authClient = fresh.createClient as HostPluginEntry["createClient"];
      }
      if (key === "api") {
        input.plugins.api = updated;
      }
      input.serving.swap(key, updated.router, fresh.initialized?.effectContext);
    };

    const apiAdopted = samplers.has("api");
    const afterMoves = async (committedKeys: readonly string[]): Promise<void> => {
      // A sibling move invalidates the composed router (it embeds the sibling
      // procedures captured at initialize) — reload api when adopted, then
      // refresh the merged context cell.
      if (apiAdopted && committedKeys.some((key) => key !== "api")) {
        await reload("api");
      }
      const apiRouter = input.plugins.api?.router;
      if (apiRouter) {
        input.serving.swapApi(apiRouter, input.config, mergedEffectContextOf(input.plugins));
      }
    };

    // One recursive fs.watch per sampled dist; failure degrades that dist to
    // the slow poll — never to no-adoption ('error' events crash unhandled).
    const watchers = new Set<FSWatcher>();
    const effectContext = yield* Effect.context();
    let notifyWake: (() => void) | null = null;
    const onDistEvent = () => {
      scheduler.onDistEvent(Date.now());
      notifyWake?.();
    };
    for (const key of samplers.keys()) {
      const localPath = localPathOf(key);
      if (!localPath) continue;
      try {
        const watcher = watch(path.join(localPath, "dist"), { recursive: true }, onDistEvent);
        watcher.on("error", (cause) => {
          watchers.delete(watcher);
          logger.warn(
            `[DevPluginAdopt] ${labelOf(key)} fs.watch lost — the slow poll covers this dist: ${describeCauseChain(cause)}`,
          );
        });
        watchers.add(watcher);
      } catch (cause) {
        logger.warn(
          `[DevPluginAdopt] ${labelOf(key)} fs.watch unavailable — the slow poll covers this dist: ${describeCauseChain(cause)}`,
        );
      }
    }
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const watcher of watchers) watcher.close();
        watchers.clear();
      }),
    );

    logger.info(
      `[DevPluginAdopt] armed — watching ${[...samplers.keys()].join(", ")} for rebuilt plugin generations (${
        watchers.size > 0
          ? `fs.watch events, slow-poll fallback ${fallbackPollMs}ms`
          : `fs.watch unavailable, slow poll ${fallbackPollMs}ms`
      })`,
    );

    const generations = new Map<string, number>();
    let state = initialAdoptState;
    const tickOnce = Effect.gen(function* () {
      const outcome = yield* runDevAdoptTick(
        {
          samples: async () =>
            (await Promise.all([...samplers.keys()].map((key) => sampleSlot(key)))).filter(
              (entry): entry is DevAdoptSample => entry !== null,
            ),
          sampleOne: sampleSlot,
          reload,
          afterMoves,
          logMove: (line) => logger.info(line),
          logFailure: (line) => logger.warn(line),
        },
        state,
      ).pipe(
        Effect.catchDefect((defect) =>
          Effect.logError(
            "[DevPluginAdopt] tick defect — the loop continues with the served generation:",
            defect,
          ).pipe(Effect.as(state)),
        ),
      );
      state = outcome;
      for (const [key, served] of outcome.served) {
        if (served.generation > 0) {
          generations.set(key, served.generation);
          recordCompositionEvent("adopt", key, `dev adopt → generation ${served.generation}`);
        }
      }
    });

    yield* Effect.forkScoped(
      Effect.gen(function* () {
        yield* tickOnce;
        while (true) {
          const wake = yield* Deferred.make<void>();
          notifyWake = () => {
            void Effect.runPromiseWith(effectContext)(Deferred.succeed(wake, undefined));
          };
          yield* Effect.race(
            Effect.sleep(`${scheduler.waitMs(Date.now())} millis`),
            Deferred.await(wake),
          );
          if (scheduler.takeDueTick(Date.now())) yield* tickOnce;
        }
      }),
    );
    return { generations };
  });
