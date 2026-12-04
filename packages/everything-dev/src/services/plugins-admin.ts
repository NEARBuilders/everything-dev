import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Context, Data, Effect, Layer } from "effect";
import { type BosEnv, localConfigEntryPath, MISSING_CONFIG_MESSAGE } from "../config";
import type {
  PluginAddResult,
  PluginListResult,
  PluginPublishResult,
  PluginRemoveResult,
} from "../contract";
import type { BosConfig, RuntimePluginConfig } from "../types";
import { formatUnknownError } from "../utils/errors";
import { saveBosConfig } from "../utils/save-config";
import { generateCodeArtifacts } from "./codegen/artifacts";
import { DeployTrainService } from "./deploy/train";
import {
  entryMountsAndSecrets,
  expressChainEntry,
  intentSkillFor,
  isAppLevelPluginKey,
  isPlainObject,
  looksLikePluginSource,
  resolvePluginEntryFromChain,
  type Scope,
} from "./plugin-composition";
import { fetchRemotePluginManifest } from "./registry/fastkv";
import { isAppDescriptorPath, parseAppDescriptorModule } from "./resolution/load";
import { buildRuntimePluginsForConfig } from "./resolution/runtime";
import { openResolution, type ResolutionSession } from "./resolution/session";
import { renameLegacyDevOverlay } from "./scaffold/dev-overlay-migration";
import { runPnpmInstall } from "./scaffold/init";
import { ensureWorkspacePackageGlob } from "./scaffold/workspace-packages";
import { getPluginRef } from "./workspace/build-train";

export class PluginAdminError extends Data.TaggedError("PluginAdminError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const persisted = <A>(thunk: () => Promise<A>): Effect.Effect<A, PluginAdminError> =>
  Effect.tryPromise({
    try: thunk,
    catch: (cause) => new PluginAdminError({ message: formatUnknownError(cause), cause }),
  });

const stringField = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const entryRef = (entry: Record<string, unknown>): string | undefined =>
  stringField(entry.extends) ?? stringField(entry.production) ?? stringField(entry.development);

const composedEntryFields = (entry: unknown) => ({
  development: stringField(isPlainObject(entry) ? entry.development : undefined),
  production: stringField(isPlainObject(entry) ? entry.production : undefined),
  integrity: stringField(isPlainObject(entry) ? entry.integrity : undefined),
  version: stringField(isPlainObject(entry) ? entry.version : undefined),
});

export class PluginAdminService extends Context.Service<
  PluginAdminService,
  {
    add: (
      session: ResolutionSession | null,
      input: {
        key?: string | undefined;
        source?: string | undefined;
        as?: string | undefined;
        production?: string | undefined;
      },
    ) => Effect.Effect<PluginAddResult, PluginAdminError>;
    remove: (
      session: ResolutionSession | null,
      input: { key: string },
    ) => Effect.Effect<PluginRemoveResult, PluginAdminError>;
    list: (session: ResolutionSession | null) => Effect.Effect<PluginListResult["plugins"], never>;
    publish: (
      session: ResolutionSession | null,
      input: { key: string },
    ) => Effect.Effect<PluginPublishResult, PluginAdminError>;
  }
>()("bos/PluginAdminService") {
  static Live = Layer.effect(
    PluginAdminService,
    Effect.map(DeployTrainService, (train) =>
      PluginAdminService.of({
        add: (session, input) =>
          Effect.gen(function* () {
            if (!session?.config) {
              return {
                status: "error" as const,
                key: input.as ?? input.key ?? input.source ?? "",
                error: MISSING_CONFIG_MESSAGE,
              };
            }

            const config = session.config;
            const root = session.root;
            const authored = session.rawConfig;

            const namedKey =
              input.key !== undefined && !looksLikePluginSource(input.key) ? input.key : undefined;
            const sourceInput =
              input.source ??
              (input.key !== undefined && looksLikePluginSource(input.key) ? input.key : undefined);
            if (!namedKey && !sourceInput) {
              return {
                status: "error" as const,
                key: "",
                error: "specify a plugin key (bos plugin add <key>) or an explicit --source",
              };
            }
            const key = sanitizePluginKey(
              input.as ?? namedKey ?? (sourceInput ? defaultPluginKey(sourceInput) : ""),
            );
            const scope: Scope = isAppLevelPluginKey(key) ? "app" : "plugins";

            const regenerate = () =>
              persisted(async () => {
                await generateCodeArtifacts(root, config);
              }).pipe(
                Effect.catch((failure) => Effect.succeed(failure)),
                Effect.map((result) => (result instanceof PluginAdminError ? result : null)),
              );

            const saveAuthoredEntry = (entry: Record<string, unknown>) =>
              persisted(() =>
                saveBosConfig(
                  root,
                  authored
                    ? scope === "app"
                      ? { ...authored, app: { ...(authored.app ?? {}), auth: entry } }
                      : {
                          ...authored,
                          plugins: { ...(authored.plugins ?? {}), [key]: entry },
                        }
                    : scope === "app"
                      ? { ...config, app: { ...config.app, auth: entry } }
                      : {
                          ...config,
                          plugins: { ...config.plugins, [key]: entry },
                        },
                ),
              );

            const addedResult = (
              entry: Record<string, unknown>,
              mounts: string[],
              secrets: string[],
              resolved?: string,
              notices?: string[],
            ): PluginAddResult => ({
              status: "added" as const,
              key,
              scope,
              development: stringField(entry.development),
              production: stringField(entry.production),
              integrity: stringField(entry.integrity),
              version: stringField(entry.version),
              delta: {
                event: "added" as const,
                key,
                scope,
                mounts,
                secrets,
                ref: entryRef(entry),
                skill: intentSkillFor(key),
              },
              ...(resolved ? { resolved } : {}),
              ...(notices && notices.length > 0 ? { notices } : {}),
            });

            const regenerationFailed = (
              cause: PluginAdminError,
              delta: PluginAddResult["delta"],
            ) => ({
              status: "error" as const,
              key,
              scope,
              delta,
              error: `composition saved, but types regeneration failed — run \`bos types gen\` and retry: ${formatUnknownError(cause)}`,
            });

            if (!sourceInput) {
              const composed = scope === "app" ? config.app?.auth : config.plugins?.[key];
              if (composed) {
                return {
                  status: "already-composed" as const,
                  key,
                  scope,
                  ...composedEntryFields(composed),
                  delta: {
                    event: "unchanged" as const,
                    key,
                    scope,
                    reason: "already-composed" as const,
                    skill: intentSkillFor(key),
                  },
                };
              }

              const lookup = yield* persisted(() => resolvePluginEntryFromChain(root, key));
              if (lookup.status === "not-found") {
                const lookedIn =
                  lookup.lookedIn.length > 0 ? lookup.lookedIn.join(", ") : "no extends chain";
                return {
                  status: "error" as const,
                  key,
                  error: `plugin '${key}' is not declared by this config or any runtime in its extends chain (${lookedIn}) — pass --source to compose it from an explicit source (ADR 0058)`,
                };
              }
              const match = lookup.match;
              const expressed = expressChainEntry(
                match.targetPath,
                match.entry,
                match.declaringRef,
              );
              if (expressed.unexpressible || !expressed.entry) {
                return {
                  status: "error" as const,
                  key,
                  error: `cannot compose '${key}' from ${
                    match.declaringRef ?? "the extends chain"
                  }: ${expressed.unexpressible ?? "entry could not be expressed"}`,
                };
              }
              const { mounts, secrets } = entryMountsAndSecrets(match.entry);
              yield* saveAuthoredEntry(expressed.entry);
              const genFailure = yield* regenerate();
              if (genFailure) {
                return regenerationFailed(genFailure, {
                  event: "added",
                  key,
                  scope,
                  mounts,
                  secrets,
                  ref: entryRef(expressed.entry),
                  skill: intentSkillFor(key),
                });
              }
              return addedResult(expressed.entry, mounts, secrets);
            }

            const isBosRef = sourceInput.startsWith("bos://");
            const isLocal = sourceInput.startsWith("local:");
            const localDir = isLocal ? resolve(root, sourceInput.slice("local:".length)) : null;
            if (localDir && (!existsSync(localDir) || !statSync(localDir).isDirectory())) {
              return {
                status: "error" as const,
                key,
                error: `local source "${sourceInput}" resolves to ${localDir} which does not exist — create the plugin workspace first, or pass a source that exists`,
              };
            }
            const manifestSecrets =
              isLocal && localDir
                ? readManifestSecretNames(localDir)
                : { names: [] as string[], present: true };
            // Adding a source is a switch, not an additive patch: a remote URL (or
            // bos:// ref) replaces a conflicting local development ref. Dual-mode
            // (local in dev, production URL in prod) remains expressible by
            // hand-editing the authored config.
            const applyEntryDelta = (base: Record<string, unknown>): Record<string, unknown> => {
              if (isBosRef) {
                const { development: _dropped, ...rest } = base;
                return { ...rest, extends: sourceInput };
              }
              if (isLocal) {
                const { extends: _dropped, ...rest } = base;
                return { ...rest, development: sourceInput };
              }
              const { development: _dropped, ...rest } = base;
              return { ...rest, production: input.production ?? sourceInput };
            };

            const authoredBase = (): Record<string, unknown> => {
              if (!authored) return {};
              const existing =
                scope === "app"
                  ? isPlainObject(authored.app)
                    ? authored.app.auth
                    : undefined
                  : authored.plugins?.[key];
              if (typeof existing === "string") return { extends: existing };
              return isPlainObject(existing) ? existing : {};
            };

            const entry = applyEntryDelta(authoredBase());
            if (manifestSecrets.names.length > 0) {
              mergeSecretNames(entry, manifestSecrets.names);
            }
            const beforeWrite = authoredConfigState(root);
            yield* saveAuthoredEntry(entry);
            let resolvedRef: string | undefined;
            if (scope === "plugins" && !isBosRef) {
              const gate = yield* persisted(() =>
                resolveAddedEntry(root, config, key, session.runtime?.env ?? "development"),
              ).pipe(Effect.catch((failure) => Effect.succeed(failure)));
              if (gate instanceof PluginAdminError) {
                yield* persisted(async () => restoreAuthoredConfig(beforeWrite));
                return {
                  status: "error" as const,
                  key,
                  scope,
                  error: `added entry does not resolve — rolled the authored config back: ${gate.message}`,
                };
              }
              resolvedRef = gate.localPath ?? gate.url;
            }
            const genFailure = yield* regenerate();
            if (genFailure) {
              return regenerationFailed(genFailure, {
                event: "added",
                key,
                scope,
                ...entryMountsAndSecrets(entry),
                ref: entryRef(entry),
                skill: intentSkillFor(key),
              });
            }
            const notices: string[] = [];
            if (isLocal && localDir) {
              const packageGlob = sourceInput.slice("local:".length).replace(/\/+$/, "");
              const renamedOverlay = yield* persisted(async () =>
                renameLegacyDevOverlay(root, packageGlob),
              ).pipe(Effect.catch(() => Effect.succeed(null)));
              if (renamedOverlay) {
                notices.push(
                  `renamed ${renamedOverlay} to ${join(packageGlob, "bos.dev.ts")} (original preserved under .bos/sync-backup/${packageGlob})`,
                );
              }
              if (!manifestSecrets.present) {
                notices.push(
                  `no built dist/plugin.manifest.json for ${packageGlob} — run pnpm --dir ${packageGlob} build to surface declared secrets`,
                );
              }
              const placeholderNames = yield* persisted(async () =>
                appendEnvPlaceholders(root, manifestSecrets.names),
              ).pipe(Effect.catch(() => Effect.succeed([] as string[])));
              if (placeholderNames.length > 0) {
                notices.push(`wrote commented .env placeholder(s): ${placeholderNames.join(", ")}`);
              }
              const globOutcome = yield* persisted(async () =>
                ensureWorkspacePackageGlob(root, packageGlob),
              ).pipe(Effect.catch(() => Effect.succeed("absent" as const)));
              if (globOutcome === "absent") {
                notices.push(
                  "no pnpm-workspace.yaml here — not a pnpm workspace; skipping workspace registration and install",
                );
              } else {
                if (globOutcome === "added") {
                  notices.push(`registered ${packageGlob} in pnpm-workspace.yaml`);
                }
                const installFailure = yield* persisted(() => runPnpmInstall(root)).pipe(
                  Effect.catch((failure) => Effect.succeed(failure)),
                );
                if (installFailure instanceof PluginAdminError) {
                  return {
                    status: "error" as const,
                    key,
                    scope,
                    delta: {
                      event: "added" as const,
                      key,
                      scope,
                      ...entryMountsAndSecrets(entry),
                      ref: entryRef(entry),
                      skill: intentSkillFor(key),
                    },
                    error: `composition saved, but the workspace install failed — run \`pnpm install\` and retry: ${formatUnknownError(installFailure)}`,
                  };
                }
              }
            }
            const { mounts, secrets } = entryMountsAndSecrets(entry);
            return addedResult(entry, mounts, secrets, resolvedRef, notices);
          }),

        remove: (session, input) =>
          Effect.gen(function* () {
            if (!session?.config) {
              return {
                status: "error" as const,
                key: input.key,
                error: MISSING_CONFIG_MESSAGE,
              };
            }

            const config = session.config;
            const root = session.root;
            const authored = session.rawConfig;
            const key = input.key;
            const scope: Scope = isAppLevelPluginKey(key) ? "app" : "plugins";

            const notComposed = (): PluginRemoveResult => ({
              status: "not-composed" as const,
              key,
              scope,
              delta: {
                event: "unchanged" as const,
                key,
                scope,
                reason: "not-composed" as const,
                skill: intentSkillFor(key),
              },
            });

            const removedResult = (removed: unknown, error?: string): PluginRemoveResult => {
              const { mounts, secrets } = entryMountsAndSecrets(removed);
              return {
                status: error ? ("error" as const) : ("removed" as const),
                key,
                scope,
                delta: {
                  event: "removed" as const,
                  key,
                  scope,
                  mounts,
                  secrets,
                  skill: intentSkillFor(key),
                },
                ...(error ? { error } : {}),
              };
            };

            const regenerate = () =>
              persisted(async () => {
                await generateCodeArtifacts(root, config);
              }).pipe(
                Effect.catch((failure) => Effect.succeed(failure)),
                Effect.map((result) => (result instanceof PluginAdminError ? result : null)),
              );

            if (scope === "app") {
              const authoredAuth =
                authored && isPlainObject(authored.app) ? authored.app.auth : undefined;
              const resolvedAuth = config.app?.auth;
              if (!authoredAuth && !resolvedAuth) {
                return notComposed();
              }
              const removed = authoredAuth ?? resolvedAuth;
              if (authored) {
                yield* persisted(() =>
                  saveBosConfig(root, {
                    ...authored,
                    app: { ...(isPlainObject(authored.app) ? authored.app : {}), auth: null },
                  }),
                );
              } else {
                yield* persisted(() =>
                  saveBosConfig(root, {
                    ...config,
                    app: { ...config.app, auth: undefined },
                  }),
                );
              }
              const genFailure = yield* regenerate();
              return genFailure
                ? removedResult(removed, formatUnknownError(genFailure))
                : removedResult(removed);
            }

            const authoredEntry =
              authored && isPlainObject(authored.plugins) ? authored.plugins[key] : undefined;
            if (authoredEntry === null) {
              return notComposed();
            }
            if (authoredEntry === undefined && !config.plugins?.[key]) {
              return notComposed();
            }
            const removed = authoredEntry ?? config.plugins?.[key];

            if (authored) {
              const authoredPlugins: Record<string, unknown> = { ...authored.plugins };
              if (authoredEntry === undefined) {
                authoredPlugins[key] = null;
              } else {
                delete authoredPlugins[key];
              }
              yield* persisted(() =>
                saveBosConfig(root, { ...authored, plugins: authoredPlugins }),
              );
            } else {
              const nextPlugins = { ...config.plugins };
              delete nextPlugins[key];
              yield* persisted(() => saveBosConfig(root, { ...config, plugins: nextPlugins }));
            }
            const genFailure = yield* regenerate();
            return genFailure
              ? removedResult(removed, formatUnknownError(genFailure))
              : removedResult(removed);
          }),

        list: (session) => Effect.succeed(listPluginAttachments(session?.config ?? null)),

        publish: (session, input) =>
          Effect.gen(function* () {
            if (!session?.config) {
              return {
                status: "error" as const,
                key: input.key,
                error: MISSING_CONFIG_MESSAGE,
              };
            }

            const attachment = session.config?.plugins?.[input.key];
            if (!attachment) {
              return {
                status: "error" as const,
                key: input.key,
                error: `Plugin '${input.key}' is not configured`,
              };
            }

            const localPath = pluginLocalPath(session.root, attachment);
            if (!localPath) {
              return {
                status: "error" as const,
                key: input.key,
                error: `Plugin '${input.key}' does not have a local development path`,
              };
            }

            const result = yield* train
              .publish({
                bosConfig: session.config,
                runtimeConfig: session.runtime,
                configDir: session.root,
                env: "production",
                build: true,
                dryRun: false,
                verbose: false,
                packages: input.key,
              })
              .pipe(
                Effect.catchTag("PublishTrainError", (error) => Effect.succeed(error.toResult())),
              );
            if (result.status === "error") {
              return {
                status: "error" as const,
                key: input.key,
                error: result.error,
              };
            }

            const nextSession =
              (yield* Effect.promise(() =>
                openResolution({ cwd: session.root }).catch(() => null),
              )) ?? session;
            const production = (
              nextSession.config?.plugins?.[input.key] as
                | {
                    production?: string;
                  }
                | undefined
            )?.production;

            const manifest = production
              ? yield* Effect.promise(() => fetchRemotePluginManifest(production).catch(() => null))
              : null;
            const nextConfig = nextSession.config;
            if (production && nextConfig) {
              yield* Effect.promise(async () => {
                try {
                  await generateCodeArtifacts(session.root, nextConfig);
                } catch {
                  return null;
                }
              });
            }

            return {
              status: "published" as const,
              key: input.key,
              path: localPath,
              production,
              pointerDigest: result.pointerDigest,
              version: manifest?.plugin.version,
            };
          }),
      }),
    ),
  );
}

type PluginAttachmentConfig = NonNullable<BosConfig["plugins"]>[string];

interface AuthoredConfigState {
  path: string;
  bytes: Buffer | null;
}

function authoredConfigState(root: string): AuthoredConfigState | null {
  const entryPath = localConfigEntryPath(root);
  if (!entryPath) return null;
  return { path: entryPath, bytes: existsSync(entryPath) ? readFileSync(entryPath) : null };
}

function restoreAuthoredConfig(state: AuthoredConfigState | null): void {
  if (!state) return;
  if (state.bytes === null) {
    rmSync(state.path, { force: true });
    return;
  }
  const tempPath = `${state.path}.${process.pid}.tmp`;
  writeFileSync(tempPath, state.bytes);
  renameSync(tempPath, state.path);
}

async function readAuthoredEntryAfterWrite(
  projectDir: string,
  pluginKey: string,
): Promise<unknown> {
  const entryPath = localConfigEntryPath(projectDir);
  if (!entryPath) {
    throw new PluginAdminError({
      message: "no authored config file to validate the write against",
    });
  }
  if (isAppDescriptorPath(entryPath)) {
    const mod = (await import(
      `${pathToFileURL(entryPath).href}?writeGate=${Date.now()}`
    )) as Record<string, unknown>;
    const authored = parseAppDescriptorModule(mod, entryPath);
    return isPlainObject(authored.plugins) ? authored.plugins[pluginKey] : undefined;
  }
  const authored = JSON.parse(readFileSync(entryPath, "utf-8")) as Record<string, unknown>;
  return isPlainObject(authored.plugins) ? authored.plugins[pluginKey] : undefined;
}

const AUTHORED_REF_FIELDS = ["development", "extends", "production", "proxy"] as const;

function readManifestSecretNames(pluginDir: string): { names: string[]; present: boolean } {
  const manifestPath = join(pluginDir, "dist", "plugin.manifest.json");
  if (!existsSync(manifestPath)) return { names: [], present: false };
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as { secrets?: unknown };
    const names = Array.isArray(manifest.secrets)
      ? manifest.secrets.filter(
          (name): name is string => typeof name === "string" && name.length > 0,
        )
      : [];
    return { names, present: true };
  } catch {
    return { names: [], present: true };
  }
}

function mergeSecretNames(entry: Record<string, unknown>, names: string[]): void {
  if (names.length === 0) return;
  const existing = Array.isArray(entry.secrets)
    ? entry.secrets.filter((name): name is string => typeof name === "string")
    : [];
  entry.secrets = [...new Set([...existing, ...names])];
}

function appendEnvPlaceholders(projectDir: string, names: string[]): string[] {
  if (names.length === 0) return [];
  const envPath = join(projectDir, ".env");
  let content = "";
  try {
    content = readFileSync(envPath, "utf-8");
  } catch {}
  const present = new Set(
    content
      .split("\n")
      .map((line) => line.replace(/^#+/, "").split("=")[0]?.trim() ?? "")
      .filter(Boolean),
  );
  const missing = names.filter((name) => !present.has(name));
  if (missing.length === 0) return [];
  const lines = missing.map((name) => `# ${name}=`);
  const next = `${content}${content === "" || content.endsWith("\n") ? "" : "\n"}${lines.join("\n")}\n`;
  writeFileSync(envPath, next);
  return missing;
}

async function resolveAddedEntry(
  projectDir: string,
  baseConfig: BosConfig,
  pluginKey: string,
  env: BosEnv,
): Promise<RuntimePluginConfig> {
  const raw = await readAuthoredEntryAfterWrite(projectDir, pluginKey);
  if (raw === undefined || raw === null) {
    throw new PluginAdminError({
      message: `plugins.${pluginKey} did not survive the authored-config write`,
    });
  }
  const entry: Record<string, unknown> =
    typeof raw === "string" ? { extends: raw } : isPlainObject(raw) ? raw : {};
  const carriesRef = AUTHORED_REF_FIELDS.some(
    (field) => typeof entry[field] === "string" && (entry[field] as string).length > 0,
  );
  if (!carriesRef) {
    throw new PluginAdminError({
      message: `the authored surface carries no resolvable ref for plugins.${pluginKey} (production URLs are pipeline-owned, never authored) — vendor the plugin with a local: source or compose it from the extends chain`,
    });
  }
  const plugins = await buildRuntimePluginsForConfig(
    { ...baseConfig, plugins: { [pluginKey]: entry } } as unknown as BosConfig,
    projectDir,
    env,
    undefined,
    new Set([pluginKey]),
  );
  const resolved = plugins?.[pluginKey];
  if (!resolved) {
    throw new PluginAdminError({
      message: `plugins.${pluginKey} resolves to nothing after the write`,
    });
  }
  return resolved;
}

function sanitizePluginKey(value: string): string {
  return value
    .replace(/[^A-Za-z0-9/_-]/g, "-")
    .replace(/\/+/g, "/")
    .split("/")
    .filter(Boolean)
    .map((segment) => segment.replace(/[^A-Za-z0-9_-]/g, "-"))
    .join("/")
    .replace(/^\/+|\/+$/g, "");
}

function defaultPluginKey(source: string): string {
  const normalized = source.replace(/^local:/, "").replace(/\/$/, "");
  if (source.startsWith("local:")) {
    return sanitizePluginKey(basename(normalized)) || "plugin";
  }

  try {
    const url = new URL(source);
    return sanitizePluginKey(basename(url.pathname) || url.hostname) || "plugin";
  } catch {
    return sanitizePluginKey(source) || "plugin";
  }
}

function pluginLocalPath(configDir: string, attachment: PluginAttachmentConfig): string | null {
  const ref = getPluginRef(attachment);
  const source = ref?.development ?? ref?.production;
  if (!source?.startsWith("local:")) {
    return null;
  }

  return join(configDir, source.slice("local:".length));
}

function listPluginAttachments(config: BosConfig | null) {
  return (Object.entries(config?.plugins ?? {}) as Array<[string, PluginAttachmentConfig]>)
    .map(([key, attachment]) => {
      const ref = getPluginRef(attachment);
      return {
        key,
        development: ref?.development,
        production: ref?.production,
        localPath: ref?.development?.startsWith("local:")
          ? ref.development.slice("local:".length)
          : undefined,
        source: ref?.development?.startsWith("local:") ? ("local" as const) : ("remote" as const),
        integrity: ref?.integrity,
        version: ref?.version,
        name: ref?.name,
      };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}
