import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { Effect, Schema } from "effect";
import { emitCoreUiStubs } from "every-plugin/build/ui";
import { CORE_UI_PLUGIN_KEY } from "every-plugin/ui/manifest";
import { generateUiManifest } from "every-plugin/ui/manifest-generator";
import {
  RESOLVED_CONFIG_FILENAME,
  resolveLocalDevelopmentPath,
  writeResolvedConfig,
} from "../../config";
import type { BosConfig, RuntimeConfig } from "../../types";
import { formatUnknownError } from "../../utils/errors";
import { readLockfileIfExists } from "../lockfile/schema";
import type { BosEnv } from "../resolution/merge";
import { openResolution } from "../resolution/session";
import { type ContractBridgeStatus, syncApiContractBridge } from "./api-contract";
import { generateRuntimeMapEffect } from "./runtime-map";
import { emitUiFacadesEffect } from "./ui-facade";

export class ArtifactGenError extends Schema.TaggedError<ArtifactGenError>()("ArtifactGenError", {
  phase: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {
  override get message(): string {
    let detail: string;
    try {
      detail =
        this.cause instanceof Error
          ? this.cause.message
          : this.cause === undefined
            ? ""
            : formatUnknownError(this.cause);
    } catch {
      detail = "non-serializable cause";
    }
    return `artifact generation failed (${this.phase})${detail ? `: ${detail}` : ""}`;
  }
}

interface GeneratedArtifacts {
  resolvedConfigPath?: string;
  contractBridgePath: string;
  /** Authoring-surface stub paths (project-relative) the pass wrote this run — consumed by the types-gen report. */
  uiStubs: string[];
  /** Emitted `@/ui` facade paths (ADR 0059 §4) — consumed by the types-gen report. */
  uiFacades: string[];
  /** Facade skip/degrade notes — the CLI report surfaces them. */
  uiFacadeNotes: string[];
}

interface UiManifestTarget {
  workspaceRoot: string;
  pluginName: string;
  emitRouteTree: boolean;
  /** the source's component-expose convention file, when present */
  componentExposeFile?: { expose: string; file: string };
}

const UI_EXPORTS_ENTRY = "src/ui-exports.ts";
const CORE_EXPOSE_ENTRY = "src/components/expose.ts";

/** The source's component-expose convention file — the core publishes
 * `./components` from its primitives expose, a plugin publishes `./ui` from
 * the ui-exports convention file (ADR 0010 §3, issue #1265). */
const componentExposeFileOf = (
  workspaceRoot: string,
  isCore: boolean,
): { expose: string; file: string } | undefined => {
  const entry = isCore ? CORE_EXPOSE_ENTRY : UI_EXPORTS_ENTRY;
  return existsSync(join(workspaceRoot, entry))
    ? { expose: isCore ? "./components" : "./ui", file: entry }
    : undefined;
};

export function uiManifestTargets(
  runtimeConfig: RuntimeConfig,
  forceRouteTree?: boolean,
): UiManifestTarget[] {
  const targets: UiManifestTarget[] = [];
  const ui = runtimeConfig.ui;
  if (ui?.source === "local" && ui.localPath) {
    targets.push({
      workspaceRoot: ui.localPath,
      pluginName: CORE_UI_PLUGIN_KEY,
      emitRouteTree: forceRouteTree
        ? true
        : !existsSync(join(ui.localPath, "src/routeTree.gen.ts")),
      componentExposeFile: componentExposeFileOf(ui.localPath, true),
    });
  }
  const authUi = runtimeConfig.auth?.ui;
  if (
    authUi?.source === "local" &&
    authUi.localPath &&
    !targets.some((t) => t.workspaceRoot === authUi.localPath)
  ) {
    targets.push({
      workspaceRoot: authUi.localPath,
      pluginName: "auth",
      emitRouteTree: forceRouteTree
        ? true
        : !existsSync(join(authUi.localPath, "src/routeTree.gen.ts")),
    });
  }
  for (const [key, plugin] of Object.entries(runtimeConfig.plugins ?? {})) {
    const uiPath = plugin.ui?.localPath;
    if (plugin.ui?.source === "local" && uiPath && existsSync(join(uiPath, "src/routes"))) {
      targets.push({
        workspaceRoot: uiPath,
        pluginName: key,
        emitRouteTree: false,
        componentExposeFile: componentExposeFileOf(uiPath, false),
      });
    }
  }
  return targets;
}

export function authoringUiTargets(
  configDir: string,
  config: BosConfig,
  forceRouteTree?: boolean,
): UiManifestTarget[] {
  const targets: UiManifestTarget[] = [];
  const ui = config.app?.ui;
  const authoredCorePath = ui ? resolveLocalDevelopmentPath(ui.development, configDir) : null;
  const coreRoot = authoredCorePath ?? (ui?.development ? undefined : join(configDir, "ui"));
  if (coreRoot && existsSync(join(coreRoot, "package.json"))) {
    targets.push({
      workspaceRoot: coreRoot,
      pluginName: CORE_UI_PLUGIN_KEY,
      emitRouteTree: forceRouteTree ? true : !existsSync(join(coreRoot, "src/routeTree.gen.ts")),
      componentExposeFile: componentExposeFileOf(coreRoot, true),
    });
  }
  for (const [key, plugin] of Object.entries(config.plugins ?? {})) {
    if (typeof plugin === "string") continue;
    const uiRef = plugin.ui;
    if (!uiRef || uiRef === false) continue;
    const uiRoot = resolveLocalDevelopmentPath(uiRef.development, configDir);
    if (!uiRoot || !existsSync(join(uiRoot, "src/routes"))) continue;
    targets.push({
      workspaceRoot: uiRoot,
      pluginName: key,
      emitRouteTree: false,
      componentExposeFile: componentExposeFileOf(uiRoot, false),
    });
  }
  return targets;
}

export interface GenerateCodeArtifactsOptions {
  env?: BosEnv;
  extendsChain?: string[];
  runtimeConfig?: RuntimeConfig;
  forceRouteTree?: boolean;
  /** Strict runtime-map degradation (#594): an unresolvable remote manifest
   * fails the run instead of shrinking the map. `bos types gen` sets this —
   * dev/build/train paths degrade to a warning (a flaky remote must not
   * block a boot). */
  runtimeMapStrict?: boolean;
}

export const generateCodeArtifactsEffect = Effect.fn("generateCodeArtifacts")(function* (
  configDir: string,
  config: BosConfig,
  opts?: GenerateCodeArtifactsOptions,
): Effect.fn.Return<
  (GeneratedArtifacts & { contractStatus: ContractBridgeStatus[] }) | null,
  ArtifactGenError
> {
  const env = opts?.env;
  if (env) {
    yield* Effect.try({
      try: () => writeResolvedConfig(configDir, config, env, opts?.extendsChain),
      catch: (cause) => new ArtifactGenError({ phase: "write resolved config", cause }),
    });
  }

  const runtimeConfig =
    opts?.runtimeConfig ??
    (yield* Effect.tryPromise({
      try: () => openResolution({ cwd: configDir }),
      catch: (cause) => new ArtifactGenError({ phase: "load resolved config", cause }),
    }))?.runtime;
  if (!runtimeConfig) return null;

  const bridge = yield* Effect.tryPromise({
    try: () =>
      syncApiContractBridge({
        configDir,
        runtimeConfig,
        apiBaseUrl: runtimeConfig.api.url,
      }),
    catch: (cause) => new ArtifactGenError({ phase: "sync api contract bridge", cause }),
  });

  const uiStubs: string[] = [];
  for (const target of authoringUiTargets(configDir, config, opts?.forceRouteTree)) {
    if (target.pluginName !== CORE_UI_PLUGIN_KEY) {
      yield* Effect.tryPromise({
        try: () =>
          generateUiManifest({
            workspaceRoot: target.workspaceRoot,
            pluginName: target.pluginName,
            emitRouteTree: target.emitRouteTree,
            ...(target.componentExposeFile
              ? { componentExposeFiles: [target.componentExposeFile] }
              : {}),
          }),
        catch: (cause) =>
          new ArtifactGenError({ phase: `generate ui manifest (${target.pluginName})`, cause }),
      });
      continue;
    }
    const written = yield* Effect.try({
      try: () => emitCoreUiStubs(target.workspaceRoot),
      catch: (cause) =>
        new ArtifactGenError({ phase: `emit ui stubs (${target.pluginName})`, cause }),
    });
    uiStubs.push(...written.map((rel) => relative(configDir, join(target.workspaceRoot, rel))));
  }

  for (const target of uiManifestTargets(runtimeConfig, opts?.forceRouteTree)) {
    if (target.pluginName === CORE_UI_PLUGIN_KEY) {
      yield* Effect.try({
        try: () => emitCoreUiStubs(target.workspaceRoot),
        catch: (cause) =>
          new ArtifactGenError({ phase: `emit ui stubs (${target.pluginName})`, cause }),
      });
    }
    yield* Effect.tryPromise({
      try: () =>
        generateUiManifest({
          workspaceRoot: target.workspaceRoot,
          pluginName: target.pluginName,
          emitRouteTree: target.emitRouteTree,
          ...(target.componentExposeFile
            ? { componentExposeFiles: [target.componentExposeFile] }
            : {}),
        }),
      catch: (cause) =>
        new ArtifactGenError({ phase: `generate ui manifest (${target.pluginName})`, cause }),
    });
  }
  const lockfile = yield* Effect.tryPromise(() => readLockfileIfExists(configDir)).pipe(
    Effect.catch(() => Effect.succeed(null)),
  );
  yield* generateRuntimeMapEffect(configDir, runtimeConfig, {
    strict: opts?.runtimeMapStrict === true,
    env,
    release: config.release ?? null,
    ...(opts?.extendsChain ? { extendsChain: opts.extendsChain } : {}),
    lockfile,
  }).pipe(
    Effect.catch((error) => {
      if (opts?.runtimeMapStrict === true) {
        return Effect.fail(new ArtifactGenError({ phase: "generate runtime map", cause: error }));
      }
      console.warn(
        `[runtime-map] generation failed — continuing: ${error instanceof Error ? error.message : String(error)}`,
      );
      return Effect.succeed(null);
    }),
  );
  const facades = yield* emitUiFacadesEffect(configDir, runtimeConfig, {
    strict: opts?.runtimeMapStrict === true,
  }).pipe(
    Effect.catch((error) => {
      if (opts?.runtimeMapStrict === true) {
        return Effect.fail(new ArtifactGenError({ phase: "emit ui facades", cause: error }));
      }
      console.warn(
        `[ui-facade] generation failed — continuing: ${error instanceof Error ? error.message : String(error)}`,
      );
      return Effect.succeed({ generated: [], skipped: [error.message] });
    }),
  );

  return {
    resolvedConfigPath: env ? join(configDir, `.bos/${RESOLVED_CONFIG_FILENAME}`) : undefined,
    contractBridgePath: bridge.bridgePath,
    contractStatus: bridge.status,
    uiStubs,
    uiFacades: facades.generated,
    uiFacadeNotes: facades.skipped,
  };
});

export async function generateCodeArtifacts(
  configDir: string,
  config: BosConfig,
  opts?: GenerateCodeArtifactsOptions,
): Promise<(GeneratedArtifacts & { contractStatus: ContractBridgeStatus[] }) | null> {
  return Effect.runPromise(generateCodeArtifactsEffect(configDir, config, opts));
}
