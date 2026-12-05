import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { Data, Effect } from "effect";
import type { DevOptions, PhaseTiming } from "../../contract";
import defaults from "../../db/defaults.json";
import { getProcessEnv, operatorEnvRecord, setProcessEnv } from "../../env/process-env";
import {
  captureShellEnv,
  type EnvLoadError,
  ProjectEnv,
  type ProjectEnvService,
} from "../../env/project-env";
import { materializeViaLayer } from "../../infra/materializer";
import { planInfra } from "../../infra/planner";
import {
  type PgliteOpener,
  pgliteOpenerCollisions,
  preflightLocalInfra,
} from "../../infra/preflight";
import {
  checkEnvironmentStaleness,
  formatStalenessFinding,
  isBlockingStaleness,
  type StalenessReport,
} from "../../infra/staleness";
import type { InfraPlan } from "../../infra/types";
import type { BosConfig, RuntimeConfig, SourceMode } from "../../types";
import { run } from "../../utils/run";
import { mergeGeneratedOverFileEnv } from "../boot/process";
import { generateCodeArtifacts } from "../codegen/artifacts";
import { openResolution, type ResolutionSession } from "../resolution/session";
import { runSeedPhase } from "../seed/runner";
import { detectLocalPackages } from "../workspace/linked-packages";
import { remoteBuildCacheFromEnv } from "../workspace/remote-build-cache";
import { syncResolvedSharedDeps } from "../workspace/shared-deps";
import { ensureFreshDeps, findWorkspaceRoot } from "../workspace/workspace";
import { devUiCoherenceFailures } from "./coherence";
import { isDebug } from "./logs";
import { timedPhase } from "./progress";
import {
  buildDescription,
  buildServiceDescriptorMapFromPlan,
  isHostPathSlotUrl,
} from "./service-descriptor";
import type { DevSessionData } from "./session";
export interface BootstrapDeps {
  readonly session: ResolutionSession | null;
}

export class DevStepError extends Data.TaggedError("DevStepError")<{
  phase: string;
  cause: unknown;
}> {}

export class DevConfigMissing extends Data.TaggedError("DevConfigMissing")<Record<string, never>> {}

export class DevProxyMissing extends Data.TaggedError("DevProxyMissing")<Record<string, never>> {}

export class DevPreflightFailed extends Data.TaggedError("DevPreflightFailed")<{
  messages: string[];
}> {}

function parseSourceMode(value: string | undefined, defaultValue: SourceMode): SourceMode {
  if (value === "local" || value === "remote") return value;
  return defaultValue;
}

function isValidProxyUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function resolveProxyUrl(bosConfig: BosConfig | null): string | null {
  if (!bosConfig) return null;
  const apiConfig = bosConfig.app.api;
  if (!apiConfig) return null;
  if (apiConfig.proxy && isValidProxyUrl(apiConfig.proxy)) return apiConfig.proxy;
  if (apiConfig.production && isValidProxyUrl(apiConfig.production)) return apiConfig.production;
  return null;
}

const step = <A>(timings: PhaseTiming[], name: string, fn: () => Promise<A>) =>
  timedPhase(
    timings,
    name,
    Effect.tryPromise({
      try: fn,
      catch: (cause) => new DevStepError({ phase: name, cause }),
    }),
  );

export const loadEnvStep = (projectEnv: ProjectEnvService, configDir: string) =>
  projectEnv
    .load(configDir)
    .pipe(Effect.mapError((cause: EnvLoadError) => new DevStepError({ phase: "load env", cause })));

/** KEEP: Zero-config auth seed (#1076) — absolute path: host and child have different cwds. */
export const authPgliteSeedUrl = (
  authSlot: RuntimeConfig["auth"],
  ambient: { AUTH_DATABASE_URL?: string; AUTH_ALLOW_PGLITE_DEFAULT?: string },
): string | null => {
  if (authSlot?.source !== "local" || !authSlot.localPath) return null;
  if (ambient.AUTH_DATABASE_URL || ambient.AUTH_ALLOW_PGLITE_DEFAULT) return null;
  return `pglite:${resolve(authSlot.localPath, defaults.pgliteDefaultDir, "auth")}`;
};

/** #1259: the child is the artifact server (ADR 0051) — two live openers refuse each other's flock (ADR 0044). */
export const AUTH_DEV_CHILD_DATABASE_URL = "pglite::memory:";

/** Prospective openers of the auth slot's database; empty without the seed. `childDbUrl` is the child's effective URL — null when it runs no runtime. */
export const authSlotDbOpeners = (
  authSeedUrl: string | null,
  childDbUrl: string | null | undefined,
  childCwd?: string,
): PgliteOpener[] => {
  if (!authSeedUrl) return [];
  const openers: PgliteOpener[] = [];
  if (childDbUrl) {
    openers.push({
      label: "the auth dev child (every-plugin dev)",
      url: childDbUrl,
      cwd: childCwd,
    });
  }
  openers.push({ label: "the host's in-process auth slot", url: authSeedUrl });
  return openers;
};

export const sessionSsrIntent = (uiSource: SourceMode, requested: boolean | undefined): boolean =>
  uiSource === "local" && requested !== false;

export const sessionSsrEnabled = (
  uiSource: SourceMode,
  requested: boolean | undefined,
  ui: { ssrUrl?: string } | undefined,
): boolean => requested !== false && (Boolean(ui?.ssrUrl) || sessionSsrIntent(uiSource, requested));

export const remoteUiCsrNotice = (uiSource: SourceMode): string | null =>
  uiSource === "remote"
    ? "remote ui renders client-side (CSR) — production does the same for unpinned remotes; --no-ssr opts a local session out of SSR"
    : null;

export const devBootstrap = (deps: BootstrapDeps, input: DevOptions, timings: PhaseTiming[]) =>
  Effect.gen(function* () {
    const shell = yield* captureShellEnv;
    const projectEnv = yield* ProjectEnv;

    if (!deps.session) {
      return yield* new DevConfigMissing({});
    }
    let session: ResolutionSession = deps.session;

    yield* loadEnvStep(projectEnv, session.root);

    const operatorEnv = operatorEnvRecord();

    const localPackages = detectLocalPackages(
      session.config ?? undefined,
      session.runtime ?? undefined,
      session.root,
    );
    const localPackageNames = new Set(localPackages.map((entry) => entry.name));
    const localDirs = localPackages.map((entry) => entry.dir);

    const hostSource: SourceMode = localPackageNames.has("host")
      ? parseSourceMode(input.host, "local")
      : "remote";
    const uiSource: SourceMode = localPackageNames.has("ui")
      ? parseSourceMode(input.ui, "local")
      : "remote";
    const apiSource: SourceMode = localPackageNames.has("api")
      ? parseSourceMode(input.api, "local")
      : "remote";
    const authSource: SourceMode = localPackageNames.has("auth")
      ? parseSourceMode(input.auth, "local")
      : "remote";
    const proxy = input.proxy ?? false;

    if (input.logLevel) {
      yield* Effect.sync(() => {
        setProcessEnv("BOS_LOG_LEVEL", input.logLevel!);
      });
    }

    const sharedSync = yield* step(timings, "shared deps", () =>
      syncResolvedSharedDeps({
        configDir: session.root,
        hostMode: hostSource,
        bosConfig: session.config ?? undefined,
        extendsChain: [],
      }),
    );
    let configMayHaveChanged = false;
    if (sharedSync.catalogChanged) {
      yield* step(timings, "install", () =>
        run("pnpm", ["install"], { cwd: findWorkspaceRoot(session.root)?.dir ?? session.root }),
      );
      configMayHaveChanged = true;
    }

    yield* step(timings, "build", async () => {
      const report = await ensureFreshDeps(session.root, localDirs, {
        remote: remoteBuildCacheFromEnv({
          account: session.config?.account ?? null,
          gateway: session.config?.domain ?? null,
        }),
      });
      if (report.rebuilt.some((member) => member.name === "everything-dev")) {
        // Only the bos process itself runs the everything-dev dist (plugin
        // children spawn after this step); a source run never imported dist.
        const runningFromDist = import.meta.url.includes("/dist/");
        if (runningFromDist) {
          console.log(
            "[dev] everything-dev was rebuilt — this session still runs the previous " +
              "orchestrator build. Restart `bos dev` once to pick it up.",
          );
        }
      }
    });

    let devExtendsChain: string[] | undefined;
    if (configMayHaveChanged || input.remotePlugins !== undefined) {
      yield* step(timings, "resolve config", async () => {
        const opened = await openResolution({
          cwd: session.root,
          remotePlugins: input.remotePlugins,
        });
        if (opened) {
          session = opened;
          devExtendsChain = [...opened.chain];
        }
      });
    }

    if (!session.config) {
      return yield* new DevConfigMissing({});
    }
    const bosConfig: BosConfig = session.config;

    if (proxy && !resolveProxyUrl(bosConfig)) {
      return yield* new DevProxyMissing({});
    }

    const developmentRuntime = yield* Effect.tryPromise({
      try: async () => {
        return session.buildRuntime({
          uiSource,
          apiSource,
          authSource,
          hostSource,
          env: "development",
          plugins: session.runtime?.plugins,
        });
      },
      catch: (cause) => new DevStepError({ phase: "build runtime config", cause }),
    });
    for (const message of session.warnings) {
      yield* Effect.logWarning(message);
    }

    const ssr = sessionSsrEnabled(uiSource, input.ssr, developmentRuntime.ui);

    const plan: InfraPlan = yield* timedPhase(
      timings,
      "ports",
      planInfra({
        configDir: session.root,
        bosConfig: developmentRuntime,
        operatorEnv,
        cli: {
          port: input.port,
          apiPort: input.apiPort,
          authPort: input.authPort,
          uiPort: input.uiPort,
          pluginPortStart: input.pluginPortStart,
          ssr,
          proxy,
          hostSource,
          uiSource,
          apiSource,
          authSource,
        },
      }),
    );

    yield* Effect.tryPromise({
      try: () => materializeViaLayer(session.root, plan.runtimeConfig),
      catch: (cause) => new DevStepError({ phase: "materialize infra", cause }),
    });

    yield* loadEnvStep(projectEnv, session.root);

    yield* projectEnv
      .sync(session.root, plan.envGenerated, shell)
      .pipe(
        Effect.catchTag("EnvSyncError", (error) =>
          Effect.logWarning(
            `[env] failed to refresh .env from resolved ports: ${String(error.cause)}`,
          ),
        ),
      );

    const needsEphemeralSecret =
      !("BETTER_AUTH_SECRET" in operatorEnv) || operatorEnv.BETTER_AUTH_SECRET === "";
    const authSeedUrl = authPgliteSeedUrl(plan.runtimeConfig.auth, {
      AUTH_DATABASE_URL: operatorEnv.AUTH_DATABASE_URL ?? shell.AUTH_DATABASE_URL,
      AUTH_ALLOW_PGLITE_DEFAULT:
        operatorEnv.AUTH_ALLOW_PGLITE_DEFAULT ?? shell.AUTH_ALLOW_PGLITE_DEFAULT,
    });
    if (authSeedUrl) {
      plan.envGenerated.AUTH_DATABASE_URL = authSeedUrl;
    }

    const services = buildServiceDescriptorMapFromPlan(plan, { ssr, proxy });

    const coherenceFailures = devUiCoherenceFailures(plan.runtimeConfig);

    const authDescriptor = authSeedUrl ? services.get("auth") : undefined;
    // The child opens nothing when it runs no plugin runtime (static slot, watcher).
    const childRunsRuntime = Boolean(
      authDescriptor &&
        authDescriptor.source === "local" &&
        authDescriptor.env?.BOS_DEV_STATIC !== "1" &&
        !isHostPathSlotUrl(authDescriptor.url),
    );
    let authChildDbUrl: string | null = null;
    if (authSeedUrl && authDescriptor && childRunsRuntime) {
      authDescriptor.env = {
        ...authDescriptor.env,
        AUTH_DATABASE_URL: AUTH_DEV_CHILD_DATABASE_URL,
      };
      // The child's effective URL — losing the override falls back to the seed, which the preflight rejects.
      authChildDbUrl = authDescriptor.env.AUTH_DATABASE_URL ?? authSeedUrl;
    }

    const mergedEnv = yield* Effect.sync(() => {
      if (needsEphemeralSecret) {
        plan.envGenerated.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
      }
      return mergeGeneratedOverFileEnv(plan.envGenerated, operatorEnvRecord(), shell);
    });
    if (authSeedUrl) {
      yield* Effect.logInfo(
        "[env] AUTH_DATABASE_URL seeded for zero-config auth — the host's in-process auth load " +
          "is the session's sole opener of the auth workspace's pglite dir; the auth dev child " +
          "runs against a throwaway in-memory database (dev-only, not persisted)",
      );
    }
    if (needsEphemeralSecret) {
      yield* Effect.logInfo(
        "[env] BETTER_AUTH_SECRET generated per-run (dev-only, not persisted — create a .env to keep it stable)",
      );
    }
    yield* Effect.sync(() => {
      for (const [key, value] of Object.entries(mergedEnv) as [string, string][]) {
        if (key === "BASE_URL" || key === "CORS_ORIGIN") setProcessEnv(key, value);
      }
    });
    const preflightFailures = [
      ...(yield* preflightLocalInfra(plan.envGenerated, mergedEnv)),
      ...pgliteOpenerCollisions(
        authSlotDbOpeners(authSeedUrl, authChildDbUrl, authDescriptor?.localPath),
      ),
    ];
    const stalenessReport: StalenessReport = yield* Effect.tryPromise(() =>
      checkEnvironmentStaleness(session.root),
    ).pipe(Effect.orElseSucceed(() => ({ findings: [] })));
    for (const finding of stalenessReport.findings) {
      if (!isBlockingStaleness(finding)) {
        yield* Effect.logWarning(formatStalenessFinding(finding));
      }
    }
    const preflightMessages = [
      ...preflightFailures.map((f) => f.error),
      ...stalenessReport.findings.filter(isBlockingStaleness).map(formatStalenessFinding),
      ...coherenceFailures,
    ];
    if (preflightMessages.length > 0) {
      return yield* new DevPreflightFailed({ messages: preflightMessages });
    }

    // Seed before any service spawns — services hold their PGlite dirs open
    // for their lifetime, so nothing here can run after them (#865).
    if (bosConfig.seed) {
      const authVariables = plan.runtimeConfig.auth?.variables as
        | { siwn?: { recipient?: string; recipients?: Record<string, string> } }
        | undefined;
      const seedResult = yield* step(timings, "seed", () =>
        runSeedPhase({
          configDir: session.root,
          seed: bosConfig.seed!,
          runtime: plan.runtimeConfig,
          fallbackAccount: bosConfig.account,
          siwnRecipient:
            authVariables?.siwn?.recipients?.[plan.runtimeConfig.networkId] ??
            authVariables?.siwn?.recipient,
          env: mergedEnv,
        }),
      );
      if (seedResult.status === "seeded") {
        yield* Effect.logInfo(
          `[seed] version ${seedResult.version} applied` +
            (seedResult.owner ? ` — owner admin provisioned (${seedResult.owner.mode})` : "") +
            (seedResult.steps.length > 0 ? ` — ${seedResult.steps.length} step(s) ran` : ""),
        );
      }
    }

    // The unit list is the spawnable set — the planner's phantom keys never ride.
    const packages = [...services.keys()];
    if (isDebug(getProcessEnv("DEBUG"))) {
      yield* Effect.logError(`[DEBUG dev] services keys: ${packages.join(", ")}`);
    }
    const apiSvc = services.get("api");
    if (apiSvc?.proxy) {
      const proxyUrl = resolveProxyUrl(bosConfig);
      if (proxyUrl) plan.orchestrator.env.API_PROXY = proxyUrl;
    }

    yield* step(timings, "generate artifacts", () =>
      generateCodeArtifacts(session.root, bosConfig, {
        env: "development",
        extendsChain: devExtendsChain,
        runtimeConfig: plan.runtimeConfig,
      }),
    );

    return {
      session: {
        orchestrator: plan.orchestrator,
        services,
        runtimeConfig: plan.runtimeConfig,
        envGenerated: plan.envGenerated,
        shellEnv: shell,
        timings,
      } satisfies DevSessionData,
      description: buildDescription(services) || plan.description,
      processes: packages,
    };
  });
