import { type FSWatcher, watch } from "node:fs";
import path from "node:path";
import { Deferred, Effect, Option, type Scope } from "effect";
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
import { ConfigService } from "./config";
import type { HostPluginEntry, PluginResult } from "./plugins";
import { failedLoadableSlots, loadFailedSlot } from "./plugins";
import { describeCauseChain } from "./snapshot-watch";

/**
 * The dev serving plane's adopt set (#942): local plugin slots with a loaded
 * record — call-only attachments never load; since #1032 the api/auth app
 * slots' serving seams read live entries and swap like any plugin.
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

/** The recovery budget for one boot-failed slot's retry loop. */
export const DEV_SLOT_RECOVERY_DEADLINE_MS = 120_000;

export interface SlotRecoveryState {
  readonly pending: readonly string[];
  readonly announced: ReadonlySet<string>;
}

export interface SlotRecoveryTickDeps {
  readonly buildReady: (key: string) => Promise<boolean | undefined>;
  readonly attempt: (key: string) => Promise<void>;
  readonly logRecovered: (line: string) => void;
  readonly logFailure: (line: string) => void;
  readonly elapsedMs?: () => number;
  readonly deadlineMs?: number;
}

/**
 * One boot-recovery tick (#1259 done-when 2): attempt each pending slot once
 * its child dist reports ready (`false` defers — mid-build); a failure logs
 * once per key and retries quietly; past the budget everything gives up with
 * one loud line. The move state machine is untouched.
 */
export const runSlotRecoveryTick = (
  deps: SlotRecoveryTickDeps,
  state: SlotRecoveryState,
): Effect.Effect<SlotRecoveryState> =>
  Effect.gen(function* () {
    const elapsed = (deps.elapsedMs ?? (() => 0))();
    const deadlineMs = deps.deadlineMs ?? DEV_SLOT_RECOVERY_DEADLINE_MS;
    if (elapsed >= deadlineMs) {
      for (const key of state.pending) {
        deps.logFailure(
          `[DevPluginAdopt] ${key} boot recovery gave up after ${Math.round(deadlineMs / 1000)}s of failed attempts — fix the slot and restart bos dev`,
        );
      }
      return { pending: [], announced: state.announced };
    }
    const pending: string[] = [];
    const announced = new Set(state.announced);
    for (const key of state.pending) {
      const ready = yield* Effect.tryPromise({
        try: () => deps.buildReady(key),
        catch: (cause) => cause,
      }).pipe(Effect.option);
      if (Option.getOrNull(ready) === false) {
        pending.push(key);
        continue;
      }
      const committed = yield* Effect.tryPromise(() => deps.attempt(key)).pipe(
        Effect.match({
          onSuccess: () => true,
          onFailure: (cause) => {
            if (!announced.has(key)) {
              announced.add(key);
              deps.logFailure(
                `[DevPluginAdopt] ${key} boot recovery failed — retrying every poll until the ${Math.round(deadlineMs / 1000)}s budget ends: ${describeCauseChain(cause)}`,
              );
            }
            return false;
          },
        }),
      );
      if (committed) {
        deps.logRecovered(
          `[DevPluginAdopt] ${key} recovered — the boot-failed slot loaded and swapped into serving`,
        );
      } else {
        pending.push(key);
      }
    }
    return { pending, announced };
  });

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
 * The dev host's adopt loop (#942; the shape lives in ADR 0051): a plugin
 * rebuild reaches serving only through a reload here — dev only, never proxy
 * mode, never armed alongside the production reconciler. Event-driven since
 * #1068, digest-verified settle, slow poll as the only recurring cadence.
 * Boot recovery (#1259): boot-failed federation slots get a deadline-bounded
 * retry loop — a success wires the entry into serving and graduates the slot
 * into the move machinery. Production never retries.
 */
export const forkDevPluginAdopt = (input: {
  readonly config: RuntimeConfig;
  readonly plugins: PluginResult;
  readonly serving: PluginRpcServing;
  readonly intervalMs?: number;
}): Effect.Effect<DevAdoptHandle, never, Scope.Scope | ConfigService> =>
  Effect.gen(function* () {
    if (input.config.env !== "development") return { generations: new Map() };
    if (!input.plugins.runtime) return { generations: new Map() };

    const slots = adoptSlotKeys(input.config, input.plugins.plugins);
    const recoveryKeys = failedLoadableSlots(input.config, input.plugins.plugins);
    if (slots.length === 0 && recoveryKeys.length === 0) return { generations: new Map() };
    const configService = yield* ConfigService;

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
    if (samplers.size === 0 && recoveryKeys.length === 0) return { generations: new Map() };

    // Boot-failed slots join the move machinery's maps only once recovery succeeds.
    const recoverySignals = new Map<string, () => Promise<DevBuildSignal>>();
    for (const key of recoveryKeys) {
      const localPath = localPathOf(key);
      if (!localPath) continue;
      recoverySignals.set(key, () => readDevBuildSignal(localPath));
    }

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
      // Sibling clients re-bind to the CURRENT entries, never boot-captured generations.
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

    const recoverSlot = async (key: string): Promise<void> => {
      const result = (await Effect.runPromise(
        loadFailedSlot(input.plugins, input.config, key).pipe(
          Effect.provideService(ConfigService, configService),
        ),
      )) as unknown as HostPluginEntry;
      input.plugins.plugins[key] = result;
      if (key === "auth") {
        input.plugins.auth = result;
        input.plugins.authClient = result.createClient;
      }
      if (key === "api") {
        input.plugins.api = result;
        input.plugins.status.available = true;
      }
      const status = input.plugins.status;
      status.failures = status.failures.filter((failure) => failure.pluginKey !== key);
      if (!status.loadedPlugins.includes(key)) status.loadedPlugins.push(key);
      const remaining = status.failures.map((failure) => failure.message);
      status.error = remaining.length > 0 ? remaining.join("; ") : null;
      status.errorDetails = remaining.length > 0 ? remaining.join("\n") : null;
      for (const warning of result.warnings) {
        logger.warn(
          `[Plugins][${warning.pluginKey}] ⚠ ${warning.message}${warning.hint ? ` — ${warning.hint}` : ""}`,
        );
      }
      input.serving.swap(key, result.router, result.initialized?.effectContext);
      // Graduate into the move machinery — later rebuilds adopt like any slot.
      const localPath = localPathOf(key);
      if (localPath) {
        samplers.set(key, createBackendDistSampler(localPath));
        buildSignals.set(key, () => readDevBuildSignal(localPath));
        attachFsWatch(key);
      }
      // A sibling arriving after boot invalidates the composed router — refresh api.
      if (key !== "api" && input.plugins.api && samplers.has("api")) await reload("api");
      const apiRouter = input.plugins.api?.router;
      if (apiRouter) {
        input.serving.swapApi(apiRouter, input.config, mergedEffectContextOf(input.plugins));
      }
    };

    const apiAdopted = samplers.has("api");
    const afterMoves = async (committedKeys: readonly string[]): Promise<void> => {
      // A sibling move invalidates the composed router — reload api when adopted,
      // then refresh the merged context cell.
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
    const attachFsWatch = (key: string): void => {
      const localPath = localPathOf(key);
      if (!localPath) return;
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
    };
    for (const key of samplers.keys()) attachFsWatch(key);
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

    if (recoveryKeys.length > 0) {
      logger.info(
        `[DevPluginAdopt] ${recoveryKeys.join(", ")} failed at boot — retrying the load ` +
          `every ${fallbackPollMs}ms while the child dist reports ready ` +
          `(${Math.round(DEV_SLOT_RECOVERY_DEADLINE_MS / 1000)}s budget)`,
      );
      let recoveryState: SlotRecoveryState = {
        pending: [...recoverySignals.keys()],
        announced: new Set(),
      };
      const recoveryStartedAt = Date.now();
      yield* Effect.forkScoped(
        Effect.gen(function* () {
          while (recoveryState.pending.length > 0) {
            yield* Effect.sleep(`${fallbackPollMs} millis`);
            recoveryState = yield* runSlotRecoveryTick(
              {
                buildReady: async (key) => {
                  const signal = recoverySignals.get(key);
                  if (!signal) return undefined;
                  const signalStatus = await signal();
                  return signalStatus === null ? undefined : signalStatus === "ready";
                },
                attempt: recoverSlot,
                logRecovered: (line) => logger.info(line),
                logFailure: (line) => logger.warn(line),
                elapsedMs: () => Date.now() - recoveryStartedAt,
              },
              recoveryState,
            ).pipe(
              Effect.catchDefect((defect) =>
                Effect.logError(
                  "[DevPluginAdopt] recovery tick defect — the loop continues:",
                  defect,
                ).pipe(Effect.as(recoveryState)),
              ),
            );
          }
        }),
      );
    }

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
