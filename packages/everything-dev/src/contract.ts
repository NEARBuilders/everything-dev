import "@orpc/openapi/extensions/route";
import { oc } from "@orpc/contract";
import * as z from "zod";
import { DEFAULT_HOST_PORT } from "./infra/ports";
import { isValidImageDigest } from "./services/deploy/image";
import type { DevSessionData, StartSummary } from "./services/dev/session";
import {
  BosConfigInputSchema,
  BosConfigSchema,
  SourceModeSchema,
  StarterLevelSchema,
} from "./types";

export const PhaseTimingSchema = z.object({
  name: z.string(),
  durationMs: z.number(),
});

export const DevOptionsSchema = z.object({
  host: SourceModeSchema.default("local"),
  ui: SourceModeSchema.default("local"),
  api: SourceModeSchema.default("local"),
  auth: SourceModeSchema.default("local"),
  remotePlugins: z
    .array(z.string())
    .optional()
    .describe("Comma-separated plugin IDs to force remote (e.g. --remote-plugins auth,registry)"),

  proxy: z.boolean().default(false),
  ssr: z
    .boolean()
    .optional()
    .describe(
      "Compat no-op when true; --no-ssr opts a ui-local dev session out of the SSR container (web-only build, CSR rendering)",
    ),
  port: z.number().optional(),
  apiPort: z.number().optional(),
  uiPort: z.number().optional(),
  authPort: z.number().optional(),
  pluginPortStart: z.number().optional(),
  interactive: z.boolean().optional(),
  logLevel: z
    .enum(["error", "warn", "info", "debug"])
    .optional()
    .describe(
      "Log tail level: error, warn (default), info, or debug (overrides BOS_LOG_LEVEL; the file always gets everything)",
    ),
});

export const DevResultSchema = z.object({
  status: z.enum(["started", "error"]),
  description: z.string(),
  processes: z.array(z.string()),
  timings: z.array(PhaseTimingSchema).optional(),
  session: z.custom<DevSessionData>().optional(),
});

export const StartOptionsSchema = z.object({
  port: z.number().optional(),
  interactive: z.boolean().optional(),
  account: z.string().optional().describe("New project NEAR account (auto-derived from extends)"),

  domain: z.string().optional(),
  env: z
    .enum(["production", "staging"])
    .default("production")
    .describe("Environment: production or staging"),

  registry: z
    .string()
    .optional()
    .describe(
      "Override FastKV registry contract account (defaults: dev.everything.near / dev.allthethings.testnet)",
    ),

  configPath: z
    .string()
    .optional()
    .describe(
      "Boot from a local bos config file — skips FastKV resolution and SRI integrity verification",
    ),
});

export const StartResultSchema = z.object({
  status: z.enum(["running", "error"]),
  url: z.string(),
  error: z.string().optional(),
  session: z.custom<DevSessionData>().optional(),
  summary: z.custom<StartSummary>().optional(),
});

export const BuildOptionsSchema = z.object({
  packages: z
    .string()
    .default("all")
    .describe(
      "Comma-separated keys, 'all' (default), or 'local' (only this repo's local plugins hosted via 'local:…')",
    ),
  force: z
    .boolean()
    .default(false)
    .describe(
      "Allow pre-Phase-A snapshots without verifiable manifest pins (their bytes were overwritten in place)",
    ),
  dryRun: z
    .boolean()
    .default(false)
    .describe(
      "Report staleness verdicts for every member in the prerequisite closure without building (exit 0 regardless of verdicts)",
    ),
});

export const BuildResultSchema = z.object({
  status: z.enum(["success", "error"]),
  error: z.string().optional(),
  built: z.array(z.string()),
  skipped: z.array(z.string()).optional(),
});

export const ConfigOptionsSchema = z.object({
  full: z.boolean().default(false).describe("Print the fully resolved configuration"),
});

export const ConfigResultSchema = z.object({
  config: z.union([BosConfigInputSchema, BosConfigSchema]).nullable(),
  packages: z.array(z.string()),
  remotes: z.array(z.string()),
  full: z.boolean().default(false),
});

export const RegistryUseOptionsSchema = z.object({
  from: z.string().describe("Published runtime to compose from (account/gateway or bos:// URL)"),
  sections: z
    .array(z.string())
    .min(1)
    .describe("Sections to compose: app.ui, app.host, app.api, app.auth, plugins.<key>"),
  dryRun: z.boolean().default(false).describe("Preview the merged config without writing"),
});

export const RegistryUseResultSchema = z.object({
  status: z.enum(["updated", "dry-run", "error"]),
  from: z.string(),
  applied: z.array(z.string()),
  configPath: z.string().optional(),
  error: z.string().optional(),
});

export const PluginCompositionDeltaSchema = z.object({
  event: z.enum(["added", "removed", "unchanged"]),
  key: z.string(),
  scope: z.enum(["app", "plugins"]),
  reason: z.enum(["already-composed", "not-composed"]).optional(),
  mounts: z.array(z.string()).optional().describe("Declared routes the entry claims"),
  secrets: z
    .array(z.string())
    .optional()
    .describe("Declared secret NAMES only — values never leave the vault"),
  ref: z.string().optional().describe("The written extends/production/development ref"),
  skill: z.string().optional().describe("Suggested intent skill to read next"),
});

export const PluginAddOptionsSchema = z.object({
  key: z
    .string()
    .optional()
    .describe(
      "Plugin key to compose (positional) — resolved from the extends chain when no --source is given (ADR 0058); a source-shaped value (local:/bos://https://) is treated as the source",
    ),
  source: z
    .string()
    .optional()
    .describe(
      "Explicit plugin source (local:path, bos://account/domain, or URL) — wins over extends-chain resolution",
    ),
  as: z.string().optional().describe("Plugin alias"),

  production: z.string().optional().describe("Production URL override"),
});

export const PluginAddResultSchema = z.object({
  status: z.enum(["added", "already-composed", "error"]),
  key: z.string(),
  scope: z.enum(["app", "plugins"]).optional(),
  development: z.string().optional(),
  production: z.string().optional(),
  integrity: z.string().optional(),
  version: z
    .string()
    .optional()
    .describe("Block height (or timestamp) of the snapshot from the listing"),
  resolved: z
    .string()
    .optional()
    .describe("The ref resolution produced when the write validated itself"),
  notices: z.array(z.string()).optional().describe("Loud one-line follow-ups from the add"),
  delta: PluginCompositionDeltaSchema.optional(),
  error: z.string().optional(),
});

export const PluginRemoveOptionsSchema = z.object({
  key: z
    .string()
    .describe(
      "Plugin key to drop from the composition — the app-level plugin (auth) is removed with the explicit auth: null omit; declared keys are deleted from the plugins map",
    ),
});

export const PluginRemoveResultSchema = z.object({
  status: z.enum(["removed", "not-composed", "error"]),
  key: z.string(),
  scope: z.enum(["app", "plugins"]).optional(),
  delta: PluginCompositionDeltaSchema.optional(),
  error: z.string().optional(),
});

export const CapabilityAddOptionsSchema = z.object({
  capability: z
    .enum(["auth", "i18n", "docs"])
    .describe(
      "Capability recipe to add (positional): auth (compose + sign-in affordance + secrets printout), i18n (catalogs + provider + language selector), docs (compose + content-source reminder) — ADR 0058",
    ),
  json: z.boolean().default(false).describe("Print the result as JSON"),
});

export const CapabilityAffordanceSchema = z.object({
  status: z
    .enum(["present", "scaffolded", "none"])
    .describe(
      "present: the authored shell already carries the affordance; scaffolded: the recipe wrote it; none: the recipe has no affordance (docs)",
    ),
  files: z.array(z.string()).describe("Authored-surface files involved (read or written)"),
});

export const CapabilityAddResultSchema = z.object({
  status: z.enum(["added", "unchanged", "error"]),
  capability: z.string(),
  delta: PluginCompositionDeltaSchema.optional(),
  affordance: CapabilityAffordanceSchema.optional(),
  mounts: z.array(z.string()).optional().describe("Declared routes the composed entry claims"),
  secrets: z
    .array(z.string())
    .optional()
    .describe("Secret names to set for the composed capability (values never printed)"),
  env: z
    .array(z.string())
    .optional()
    .describe("Additional environment/config variables the capability consumes"),
  skill: z.string().optional().describe("Suggested intent skill to read next"),
  notes: z.array(z.string()).optional().describe("Recipe-specific guidance lines"),
  error: z.string().optional(),
});

export const PluginListResultSchema = z.object({
  status: z.enum(["listed", "error"]),
  plugins: z.array(
    z.object({
      key: z.string(),
      development: z.string().optional(),
      production: z.string().optional(),
      localPath: z.string().optional(),
      source: z.enum(["local", "remote"]),
      integrity: z.string().optional(),
      version: z.string().optional(),
      name: z.string().optional(),
    }),
  ),
  error: z.string().optional(),
});

export const PluginPublishOptionsSchema = z.object({
  key: z.string(),
});

export const PluginPublishResultSchema = z.object({
  status: z.enum(["published", "error"]),
  key: z.string(),
  path: z.string().optional(),
  production: z.string().optional(),
  version: z
    .string()
    .optional()
    .describe("Block height (or timestamp) of the snapshot from the listing"),

  pointerDigest: z.string().optional(),
  error: z.string().optional(),
});

export const WorkspaceDeployResultSchema = z.object({
  key: z.string(),
  kind: z.enum(["app", "plugin"]),
  success: z.boolean(),
  error: z.string().optional(),
  durationMs: z.number().optional(),
  /** Workspace build warnings, attributed — never raw stderr. */
  warnings: z.array(z.string()).default([]),
});

export const PublishOptionsSchema = z.object({
  dryRun: z.boolean().default(false).describe("Preview what would be published without writing"),

  verbose: z.boolean().default(false).describe("Show full build output instead of clean summary"),

  network: z.enum(["mainnet", "testnet"]).optional().describe("NEAR network: mainnet or testnet"),

  privateKey: z.string().optional(),

  env: z
    .enum(["production", "staging"])
    .default("production")
    .describe("Environment: production or staging"),

  registry: z
    .string()
    .optional()
    .describe(
      "Override FastKV registry contract account (defaults: dev.everything.near / dev.allthethings.testnet)",
    ),
});

export const RollbackOptionsSchema = z.object({
  listOnly: z.boolean().default(false),
  version: z.string().optional(),
  previous: z
    .boolean()
    .default(false)
    .describe("Roll back to the write immediately before the current one"),

  force: z
    .boolean()
    .default(false)
    .describe(
      "Allow pre-Phase-A snapshots without verifiable manifest pins (their bytes were overwritten in place)",
    ),

  limit: z.number().int().min(1).max(200).default(20).describe("Listing depth (1-200, default 20)"),

  dryRun: z.boolean().default(false).describe("Preview the rollback without publishing"),

  verbose: z.boolean().default(false).describe("Show full build output instead of clean summary"),

  network: z.enum(["mainnet", "testnet"]).optional().describe("NEAR network: mainnet or testnet"),

  privateKey: z.string().optional(),

  env: z
    .enum(["production", "staging"])
    .default("production")
    .describe("Environment: production or staging"),

  registry: z
    .string()
    .optional()
    .describe(
      "Override FastKV registry contract account (defaults: dev.everything.near / dev.allthethings.testnet)",
    ),
});

export const RollbackHistoryEntrySchema = z.object({
  blockHeight: z.number(),
  blockTimestamp: z.string(),
  txHash: z.string().optional(),
  summary: z.string(),
});

export const RollbackRemoteCheckSchema = z.object({
  remote: z.string(),
  ok: z.boolean(),
  reason: z.string().optional(),
});

export const RollbackResultSchema = z.object({
  status: z.enum(["published", "error", "dry-run", "list"]),
  registryUrl: z.string(),
  txHash: z.string().optional(),
  error: z.string().optional(),
  history: z.array(RollbackHistoryEntrySchema).optional(),
  verification: z.array(RollbackRemoteCheckSchema).optional(),
});

export const PromoteOptionsSchema = z.object({
  version: z
    .string()
    .describe(
      "The deployment to activate — a block height (or timestamp prefix) from the publish history",
    ),
  force: z
    .boolean()
    .default(false)
    .describe(
      "Allow pre-Phase-A snapshots without verifiable manifest pins (their bytes were overwritten in place)",
    ),
  dryRun: z.boolean().default(false).describe("Preview the promotion without publishing"),
  verbose: z.boolean().default(false).describe("Show full output instead of clean summary"),
  env: z
    .enum(["production", "staging"])
    .default("production")
    .describe("Environment: production or staging"),
  network: z.enum(["mainnet", "testnet"]).optional().describe("NEAR network: mainnet or testnet"),
  privateKey: z.string().optional(),
  registry: z
    .string()
    .optional()
    .describe(
      "Override FastKV registry contract account (defaults: dev.everything.near / dev.allthethings.testnet)",
    ),
});

export const PromoteResultSchema = RollbackResultSchema;

export const PublishResultSchema = z.object({
  status: z.enum(["published", "error", "dry-run"]),
  registryUrl: z.string(),
  txHash: z.string().optional(),
  txUrl: z.string().optional(),
  kind: z.string().optional(),
  pointerDigest: z.string().optional(),
  remoteDigests: z.record(z.string(), z.string()).optional(),
  error: z.string().optional(),
  built: z.array(z.string()).optional(),
  skipped: z.array(z.string()).optional(),
  deployResults: z.array(WorkspaceDeployResultSchema).optional(),
});

export const LockOptionsSchema = z.object({
  check: z
    .boolean()
    .default(false)
    .describe("CI gate — exit 1 when the resolved composition differs from bos.lock.json"),
});

export const LockResultSchema = z.object({
  status: z.enum(["written", "unchanged", "drift", "error"]),
  path: z.string(),
  pointerDigest: z.string().optional(),
  drift: z.array(z.string()).optional(),
  error: z.string().optional(),
  code: z.number().optional(),
});

export const CleanOptionsSchema = z.object({
  configDir: z.string().optional().describe("Config directory to clean (defaults to cwd)"),
  dryRun: z.boolean().default(false).describe("Report what would be removed without deleting"),
});

export const CleanEntrySchema = z.object({
  id: z.string(),
  path: z.string(),
  bytes: z.number(),
  action: z.enum(["removed", "would-remove", "kept", "absent"]),
  reason: z.string().optional(),
});

export const CleanResultSchema = z.object({
  status: z.enum(["ok", "error"]),
  dryRun: z.boolean(),
  entries: z.array(CleanEntrySchema),
  freedBytes: z.number(),
  error: z.string().optional(),
});

export const SeedOptionsSchema = z.object({
  configDir: z.string().optional().describe("Config directory (defaults to cwd)"),
  env: z
    .enum(["development", "production"])
    .default("development")
    .describe(
      "Target environment — production requires postgres:// database URLs and env-provided owner credentials",
    ),
  force: z
    .boolean()
    .default(false)
    .describe("Re-run the owner bootstrap and steps even when the seed marker version matches"),
  yes: z.boolean().default(false).describe("Skip the production confirmation prompt"),
});

export const SeedStepOutcomeSchema = z.object({
  step: z.string(),
  status: z.enum(["ran", "failed"]),
  error: z.string().optional(),
});

export const SeedOwnerOutcomeSchema = z.object({
  mode: z.enum(["near", "email"]),
  provisioned: z.boolean(),
  accountId: z.string(),
});

export const SeedResultSchema = z.object({
  status: z.enum(["seeded", "already-seeded", "skipped", "error"]),
  env: z.enum(["development", "production"]),
  version: z.number().optional(),
  workspaces: z.array(z.string()).optional(),
  owner: SeedOwnerOutcomeSchema.nullable().optional(),
  steps: z.array(SeedStepOutcomeSchema).optional(),
  error: z.string().optional(),
});

export const DeployOptionsSchema = z.object({
  statusList: z.boolean().default(false),
  env: z
    .enum(["production", "staging"])
    .default("production")
    .describe("Environment: production or staging"),

  build: z
    .boolean()
    .default(true)
    .describe("Build and deploy workspaces before publish (default: true)"),

  dryRun: z.boolean().default(false).describe("Preview what would be deployed without writing"),

  verbose: z.boolean().default(false),
  packages: z
    .string()
    .default("all")
    .describe(
      "Comma-separated keys, 'all' (default), or 'local' (only this repo's local plugins hosted via 'local:…')",
    ),
  network: z.enum(["mainnet", "testnet"]).optional().describe("NEAR network: mainnet or testnet"),

  privateKey: z.string().optional(),
  service: z.string().optional().describe("Override Railway service name from config"),

  registry: z
    .string()
    .optional()
    .describe(
      "Override FastKV registry contract account (defaults: dev.everything.near / dev.allthethings.testnet)",
    ),

  imageDigest: z
    .string()
    .optional()
    .refine((digest) => digest === undefined || isValidImageDigest(digest), {
      message: "image digest must be sha256:<64 hex characters>",
    })
    .describe(
      "Digest (sha256:…) of a pre-pushed runtime image — skips the image build/push leg and pins Railway to this digest",
    ),
  fullUpload: z
    .boolean()
    .default(false)
    .describe(
      "Re-upload every dist file instead of diffing unchanged files against the previous deploy",
    ),
  forceBuild: z
    .boolean()
    .default(false)
    .describe(
      "Force every prerequisite workspace rebuild even when the content-hash staleness oracle judges them fresh",
    ),
  smoke: z
    .boolean()
    .default(false)
    .describe(
      "After publish, boot the runtime image against the just-published config and gate the Railway promotion on it — a red smoke rolls the config back to the previous snapshot",
    ),
  requireSmoke: z
    .boolean()
    .default(false)
    .describe(
      "Fail the deploy before publish when the smoke gate cannot run on this host (no docker daemon) — pass alongside --smoke in CI to demand the gate actually ran",
    ),
  forceRailway: z
    .boolean()
    .default(false)
    .describe(
      "Run the Railway redeploy even when the published diff touches only SnapshotWatch-adopted surfaces (ui-only deploys skip it by default)",
    ),
});

export const DeployManifestListEntrySchema = z.object({
  key: z.string(),
  blockHeight: z.number(),
  blockTimestamp: z.string(),
  txHash: z.string().optional(),
  publishedAt: z.string().optional(),
});

export const DeployLegOutcomeSchema = z.object({
  status: z.enum(["ok", "skipped", "failed"]),
  detail: z.string().optional(),
});

export const DeployResultSchema = z.object({
  status: z.enum(["deployed", "published", "error", "dry-run", "list"]),
  registryUrl: z.string(),
  txHash: z.string().optional(),
  txUrl: z.string().optional(),
  kind: z.string().optional(),
  pointerDigest: z.string().optional(),
  remoteDigests: z.record(z.string(), z.string()).optional(),
  history: z.array(DeployManifestListEntrySchema).optional(),
  built: z.array(z.string()).optional(),
  skipped: z.array(z.string()).optional(),
  image: z.string().optional(),
  service: z.string().optional(),
  legs: z
    .object({
      image: DeployLegOutcomeSchema.optional(),
      smoke: DeployLegOutcomeSchema.optional(),
      railway: DeployLegOutcomeSchema.optional(),
    })
    .optional(),
  error: z.string().optional(),
  deployResults: z.array(WorkspaceDeployResultSchema).optional(),
});

export const SmokeOptionsSchema = z.object({
  image: z
    .string()
    .optional()
    .describe("Runtime image ref to boot — required unless defaulted by the deploy train"),
  port: z
    .number()
    .int()
    .default(DEFAULT_HOST_PORT)
    .describe("Host port to publish the container on (default: 3000)"),

  keep: z.boolean().default(false).describe("Keep the container after the run (debugging)"),

  account: z
    .string()
    .optional()
    .describe("Registry identity — defaults to the resolved session config"),
  gateway: z.string().optional(),
  apiDatabaseUrl: z.string().optional(),
  authDatabaseUrl: z.string().optional(),
  env: z
    .enum(["production", "staging"])
    .default("production")
    .describe("Environment: production or staging"),

  registry: z
    .string()
    .optional()
    .describe(
      "Override FastKV registry contract account (defaults: dev.everything.near / dev.allthethings.testnet)",
    ),
});

export const SmokeResultSchema = z.object({
  status: z.enum(["ok", "error"]),
  image: z.string().optional(),
  summary: z.string().optional(),
  diagnosis: z.string().optional(),
  error: z.string().optional(),
});

export const OverrideSectionSchema = z.enum(["ui", "api", "host", "plugins"]);

export const DEFAULT_LOGIN_EXPIRES_IN_SECONDS = 90 * 24 * 60 * 60;
export const DEFAULT_DEPLOY_KEY_EXPIRES_IN_SECONDS = 365 * 24 * 60 * 60;

export const LoginOptionsSchema = z.object({
  key: z
    .boolean()
    .default(false)
    .describe(
      "Additionally mint and export a NEAR publish key to ~/.near-credentials for headless/CI key signing (the deploy key itself is always minted for interactive use)",
    ),

  custody: z
    .boolean()
    .default(false)
    .describe("Also register an OutLayer custody wallet for custody publishes"),

  site: z
    .string()
    .optional()
    .describe(
      "Override the login site (defaults to the root of the extends chain — the platform services' domain)",
    ),

  expiresIn: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      "Credential lifetime in seconds (default: 365 days with a deploy key — when the config sets account and gateway — else 90 days)",
    ),

  device: z
    .string()
    .optional()
    .describe("Device label recorded on the credential (default: hostname)"),

  env: z.enum(["production", "staging"]).default("production"),
  registry: z.string().optional(),
});

export const LoginResultSchema = z.object({
  status: z.enum(["logged-in", "error"]),
  siteUrl: z.string(),
  accountId: z.string().nullish(),
  expiresAt: z.string().nullish(),
  loginUrl: z.string().nullish(),
  publishKey: z
    .object({
      publicKey: z.string(),
      network: z.enum(["mainnet", "testnet"]),
      contract: z.string(),
      exportedTo: z.string(),
    })
    .nullish(),
  deployKey: z
    .object({
      key: z.string(),
      account: z.string(),
      gateway: z.string(),
    })
    .nullish(),
  custodyWallet: z
    .object({
      walletId: z.string(),
      nearAccountId: z.string(),
      network: z.enum(["mainnet", "testnet"]),
      handoffUrl: z.string().nullish(),
    })
    .nullish(),
  outlayerCli: z
    .object({
      status: z.enum(["linked", "cli-missing", "error"]),
      network: z.enum(["mainnet", "testnet"]),
      detail: z.string().nullish(),
    })
    .nullish(),
  warning: z.string().nullish(),
  error: z.string().optional(),
});

export const LogoutOptionsSchema = z.object({
  configDir: z.string().optional().describe("Override config directory"),
});

export const LogoutResultSchema = z.object({
  status: z.enum(["logged-out", "error"]),
  revokedApiKey: z.boolean(),
  removedPublishKey: z.boolean(),
  warning: z.string().nullish(),
  error: z.string().optional(),
});

export const RuntimeOverrideTargetBaseSchema = z.enum(["ui", "api", "plugins"]);

export const RuntimeOverrideTargetSchema = z.union([
  RuntimeOverrideTargetBaseSchema,
  z.string().regex(/^plugins\.(\*|[a-z0-9_-]+)$/),
]);

export const InitOptionsSchema = z.object({
  extends: z
    .string()
    .optional()
    .describe("Parent to extend from (e.g. bos://account/gateway or account/gateway)"),
  directory: z.string().optional().describe("Target directory (auto-derived from domain)"),

  account: z.string().optional().describe("New project NEAR account (auto-derived from extends)"),

  domain: z.string().optional().describe("New project domain (e.g. myapp.everything.dev)"),
  source: z.string().optional().describe("Local source dir (skips GitHub download)"),
  allowUnreleasedSource: z
    .boolean()
    .default(false)
    .describe(
      "With --source: scaffold from an unverified local tree with NO release pin — skips the release-record coherence check",
    ),

  plugins: z
    .array(z.string())
    .optional()
    .describe("Comma-separated plugin keys to include (requires --overrides=plugins)"),
  compose: z
    .array(z.string())
    .optional()
    .describe(
      "Comma-separated plugin keys the child composes, written as the declared plugins map (ADR 0057); omit to use the level default (simple: none, advanced: the starter set)",
    ),
  overrides: z
    .array(OverrideSectionSchema)
    .optional()
    .describe("Comma-separated sections to customize locally: ui,api,host,plugins"),
  level: StarterLevelSchema.optional().describe(
    "Starter complexity: simple (public shell) or advanced (adds dashboard, orgs, admin)",
  ),

  noInteractive: z.boolean().default(false).describe("Skip prompts, use flags only"),

  noInstall: z.boolean().default(false).describe("Skip pnpm install"),
});

export const InitCompositionEntrySchema = z.object({
  key: z.string(),
  source: z.enum(["local", "extends"]),
  mounts: z.array(z.string()),
  secrets: z.array(z.string()),
});

export const InitCompositionSchema = z.object({
  inherited: z.array(z.string()),
  declared: z.array(InitCompositionEntrySchema),
});

export const InitResultSchema = z.object({
  status: z.enum(["initialized", "error"]),
  directory: z.string(),
  extendsRef: z.string(),
  account: z.string().optional(),
  domain: z.string().optional(),
  extends: z.string(),
  plugins: z.array(z.string()).optional(),
  overrides: z.array(OverrideSectionSchema).optional(),
  filesCopied: z.number(),
  timings: z.array(PhaseTimingSchema).optional(),
  targetDir: z.string().optional(),
  composition: InitCompositionSchema.optional(),
  error: z.string().optional(),
});

export type InitCompositionEntry = z.infer<typeof InitCompositionEntrySchema>;
export type InitComposition = z.infer<typeof InitCompositionSchema>;

export const SyncResultSchema = z.object({
  status: z.enum(["synced", "dry-run", "conflicted", "error"]),
  updated: z.array(z.string()),
  skipped: z.array(z.string()),
  added: z.array(z.string()),
  conflicted: z.array(z.string()).default([]),
  backupDir: z.string().optional(),
  error: z.string().optional(),
});

export const ImportOptionsSchema = z.object({
  workspace: z.string().describe("Workspace subtree path (e.g. plugins/auth)"),
  /** omitted → resolve the upstream from the authored config's extends chain */
  from: z
    .string()
    .optional()
    .describe(
      "Upstream source: bos://<account>/<gateway>, <owner>/<repo>[@<ref>], GitHub URL, or local directory — defaults to the authored config's extends chain",
    ),

  yes: z
    .boolean()
    .default(false)
    .describe("Apply upstream over conflicting files without prompting"),

  dryRun: z
    .boolean()
    .default(false)
    .describe("Preview classification and report without writing files"),

  noInstall: z.boolean().default(false).describe("Skip pnpm install"),

  json: z.boolean().default(false),
});

export const ImportRouteDeltaSchema = z.object({
  oursOnly: z.array(z.string()),
  theirsOnly: z.array(z.string()),
});

export const ImportMigrationCollisionSchema = z.object({
  kind: z.literal("tag-mismatch"),
  idx: z.number(),
  localTag: z.string().optional(),
  upstreamTag: z.string().optional(),
  message: z.string(),
});

export const ImportMigrationAppendSchema = z.object({
  idx: z.number(),
  fromTag: z.string(),
  toTag: z.string(),
});

export const ImportMigrationReconciliationSchema = z.object({
  /** local journal tags kept verbatim (already applied, never renumbered) */
  kept: z.array(z.string()),
  /** upstream migrations renumbered and appended after the local tail */
  appended: z.array(ImportMigrationAppendSchema),
  /** upstream migrations matched to local entries by SQL content hash */
  contentMatched: z.array(z.string()),
});

export const ImportResultSchema = z.object({
  status: z.enum(["imported", "dry-run", "conflicts", "error"]),
  workspace: z.string(),
  from: z.string(),
  ref: z.string(),
  resolvedSha: z.string().optional(),
  /** the dereferenced upstream repository when the source was chain-resolved */
  sourceRepository: z.string().optional(),
  /** resolution notes (e.g. HEAD fallback when no git sha is pinned) */
  warnings: z.array(z.string()).default([]),
  added: z.array(z.string()),
  updated: z.array(z.string()),
  unchanged: z.array(z.string()).default([]),
  preservedLocal: z.array(z.string()).default([]),
  merged: z.array(z.string()).default([]),
  conflicts: z.array(z.string()).default([]),
  heldBackMigrations: z.array(z.string()).default([]),
  routeDelta: ImportRouteDeltaSchema.optional(),
  migrationCollisions: z.array(ImportMigrationCollisionSchema).default([]),
  migrationReconciliation: ImportMigrationReconciliationSchema.optional(),
  backupDir: z.string().optional(),
  reportPath: z.string().optional(),
  error: z.string().optional(),
});

export const UpgradeOptionsSchema = z.object({
  dryRun: z.boolean().default(false).describe("Preview changes without writing"),

  check: z.boolean().default(false).describe("CI check — exit 1 when updates are available"),

  /** Overwrite conflicted template files (with a backup) instead of refusing.
   * With the interactive plan (a TTY, no --force) this flag is usually
   * unnecessary — the plan prompts per file instead. */
  force: z.boolean().default(false),

  /** The approved write set (the interactive plan's file selection, or a
   * hand-written `--overwrite a,b,c`): an exhaustive filter over the files
   * the sync would write; conflicted files outside it are preserved. */
  overwrite: z.array(z.string()).optional(),

  /** Run `bos clean` after a successful upgrade (backups kept). */
  cleanAfter: z.boolean().default(false),

  noInstall: z.boolean().default(false).describe("Skip pnpm install"),

  noSync: z.boolean().default(false).describe("Only upgrade packages, skip template sync"),

  noRealign: z
    .boolean()
    .default(false)
    .describe("Skip republishing owned remotes the audit finds built against an older chain"),

  from: z
    .enum(["v1"])
    .optional()
    .describe("v1 train: audit upgrade readiness and rewrite the pre-v2 tree in place"),

  audit: z
    .boolean()
    .default(false)
    .describe("With --from v1: audit only — emit .bos/v2-upgrade-manifest.json, write nothing"),

  uiSeamShim: z
    .boolean()
    .default(false)
    .describe(
      "With --from v1: scaffold the local ui/src/router-client.ts shim (stand-in for everything-dev/ui/router-client on framework versions that don't publish it). Default off — the authored router imports the framework module directly; re-run with the flag only if typecheck cannot resolve it.",
    ),

  maintain: z
    .array(z.enum(["route-mounts", "port-route-guards", "i18n-seam", "compose-seam"]))
    .optional()
    .describe(
      "With --from v1: re-run post-upgrade maintenance steps (regression guards after sync)",
    ),

  json: z.boolean().default(false),
  migrationsOnly: z.boolean().default(false),
});

export const UpgradeAuditFindingSchema = z.object({
  check: z.string(),
  path: z.string(),
  severity: z.enum(["blocker", "warn"]),
  message: z.string(),
});

export const UpgradeAuditManifestSchema = z.object({
  tier: z.enum(["A", "B"]),
  blockerCount: z.number(),
  warnCount: z.number(),
  deleteFiles: z.array(z.string()).readonly(),
  importRewrites: z
    .array(z.object({ from: z.string(), to: z.string(), files: z.array(z.string()).readonly() }))
    .readonly(),
  configKeys: z.array(z.string()).readonly(),
  routerSeam: z.enum(["monolithic", "authored-seam", "unknown", "absent"]),
  authoredConfigTarget: z.string(),
  plugins: z
    .array(
      z.object({
        name: z.string(),
        hasBackend: z.boolean(),
        hasWeb: z.boolean(),
        extendsParent: z.boolean(),
        variables: z.array(z.string()).readonly(),
        secrets: z.array(z.string()).readonly(),
      }),
    )
    .readonly(),
  db: z.object({
    schemaFile: z.string().nullable(),
    migrationsDir: z.string().nullable(),
  }),
});

export const UpgradeResultSchema = z.object({
  status: z.enum([
    "upgraded",
    "dry-run",
    "error",
    "already-upgraded",
    "gate-blocked",
    "audit",
    /** The interactive plan's explicit decline — nothing was written. */
    "cancelled",
  ]),
  packages: z.array(
    z.object({
      name: z.string(),
      from: z.string().optional(),
      to: z.string(),
    }),
  ),
  sync: SyncResultSchema.optional(),
  migrated: z.array(z.string()).optional(),
  availablePlugins: z.array(z.string()).optional(),
  /** The resolved platform release manifest when one publishes (ADR 0034). */
  release: z
    .object({
      resolved: z.string(),
      source: z.string(),
      fromCache: z.boolean(),
      /** version = the immutable version record (an exact authored release's
       * target); pointer = the moving manifest.json thin tag (latest
       * resolution) — #574. */
      provenance: z.enum(["record", "pointer"]).optional(),
      authoredRange: z
        .object({
          range: z.string(),
          resolvesTo: z.string(),
          installed: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
  /** Dry-run/check only: whether any update is available. */
  updatesAvailable: z.boolean().optional(),
  workflowRefDrift: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  pendingPluginComposition: z.array(z.string()).optional(),
  selectedPlugins: z.array(z.string()).optional(),
  audit: z
    .object({
      tier: z.enum(["A", "B"]),
      findings: z.array(UpgradeAuditFindingSchema).readonly(),
      manifest: UpgradeAuditManifestSchema,
    })
    .optional(),
  blockers: z.array(UpgradeAuditFindingSchema).readonly().optional(),
  notes: z.array(z.string()).optional(),
  /** Owned remotes republished after the version delta (the audit's
   * "built against an older chain" repair, executed). */
  realignment: z
    .object({
      keys: z.array(z.string()),
      realigned: z.array(z.string()),
      failures: z.array(z.object({ key: z.string(), error: z.string() })),
    })
    .optional(),
  timings: z.array(PhaseTimingSchema).optional(),
  changelogUrl: z.string().optional(),
  error: z.string().optional(),
});

export const DeployedVersionStatusSchema = z.object({
  publishedDigest: z.string().optional(),
  servedDigest: z.string().optional(),
  inSync: z.boolean(),
  error: z.string().optional(),
});

export const StalenessFindingSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("nested-singleton"),
    workspace: z.string(),
    pkg: z.string(),
    nestedVersion: z.string(),
    rootVersion: z.string(),
    remediation: z.string(),
  }),
  z.object({
    kind: z.literal("stale-dist"),
    pkg: z.enum(["everything-dev", "every-plugin"]),
    remediation: z.string(),
  }),
  z.object({
    kind: z.literal("stale-cli-binary"),
    note: z.string(),
    remediation: z.string(),
  }),
  z.object({
    kind: z.literal("tsgo-patch-drift"),
    note: z.string(),
    remediation: z.string(),
  }),
  z.object({
    kind: z.literal("sibling-session"),
    pid: z.number(),
    configDir: z.string(),
    note: z.string(),
    remediation: z.string(),
  }),
]);

export type StalenessFinding = z.infer<typeof StalenessFindingSchema>;

export const StatusResultSchema = z.object({
  status: z.enum(["ok", "error"]),
  deployedVersion: DeployedVersionStatusSchema.optional(),
  staleness: z.array(StalenessFindingSchema).optional(),
  extends: z.string().optional(),
  account: z.string().optional(),
  domain: z.string().optional(),
  parentUnreachable: z.string().optional(),
  updateTarget: z.string().nullable().optional(),
  blockedUpdate: z.string().optional(),
  packages: z.array(
    z.object({
      name: z.string(),
      installed: z.string().optional(),
      latest: z.string().optional(),
      isLinked: z.boolean().optional(),
      specifier: z.string().optional(),
    }),
  ),
  lastSync: z.string().optional(),
  envFile: z.enum(["found", "missing", "example-only"]),
  parentReachable: z.boolean().optional(),
  error: z.string().optional(),
});

export const TypesGenOptionsSchema = z.object({
  env: z
    .enum(["development", "production"])
    .optional()
    .describe("Environment: development (default) or production"),
  dryRun: z
    .boolean()
    .default(false)
    .describe("Preview what would be fetched without writing files"),
  remotePlugins: z
    .array(z.string())
    .optional()
    .describe(
      "Comma-separated plugin IDs to fetch contract types remotely (e.g. --remote-plugins auth,registry)",
    ),
});

export const TypesGenResultSchema = z.object({
  status: z.enum(["success", "error"]),
  generated: z.array(z.string()),
  fetched: z.array(z.string()),
  skipped: z.array(z.string()),
  failed: z.array(z.string()),
  error: z.string().optional(),
});

export const DbStudioOptionsSchema = z.object({
  plugin: z
    .string()
    .default("api")
    .describe("Plugin key: api, auth, or a plugin name (default: api)"),
});

export const DbStudioResultSchema = z.object({
  status: z.enum(["success", "error"]),
  plugin: z.string(),
  source: z.enum(["local", "remote"]),
  section: z.string(),
  databaseSecret: z.string().optional(),
  databaseUrl: z.string().optional(),
  workspaceDir: z.string().optional(),
  error: z.string().optional(),
});

export const DbDoctorOptionsSchema = z.object({
  plugin: z.string().describe("Plugin key: api, auth, or a plugin name"),
});

export const DbDoctorResultSchema = z.object({
  status: z.enum(["success", "error"]),
  plugin: z.string(),
  slug: z.string(),
  journalTable: z.string(),
  journalSchema: z.string(),
  dataSchema: z.string(),
  diagnosis: z.string(),
  localMigrationCount: z.number(),
  appliedHashCount: z.number(),
  expectedTables: z.array(z.string()),
  missingTables: z.array(z.string()),
  workspaceDir: z.string().optional(),
  dbSecret: z.string().optional(),
  dbUrl: z.string().optional(),
  error: z.string().optional(),
});

export const DbRepairOptionsSchema = z.object({
  plugin: z.string().describe("Plugin key: api, auth, or a plugin name"),
  mode: z
    .enum(["history-reset", "recreate"])
    .default("history-reset")
    .describe("Repair mode: history-reset (default) or recreate (not yet supported)"),
  yes: z.boolean().optional().describe("Skip confirmation prompt"),
});

export const DbRepairResultSchema = z.object({
  status: z.enum(["repaired", "refused", "error"]),
  message: z.string(),
  diagnosis: z.any(),
  error: z.string().optional(),
});

export const PidEntrySchema = z.object({
  pid: z.number(),
  configDir: z.string(),
  parentPid: z.number().optional(),
  ports: z
    .object({
      host: z.number().optional(),
      api: z.number().optional(),
      ui: z.number().optional(),
      auth: z.number().optional(),
    })
    .default({}),
  budget: z
    .object({
      min: z.number(),
      max: z.number(),
    })
    .optional(),
  startedAt: z.number(),
  description: z.string(),
});

export const PsResultSchema = z.object({
  status: z.enum(["ok", "error"]),
  entries: z.array(PidEntrySchema),
  error: z.string().optional(),
});

export const LogsOptionsSchema = z.object({
  service: z
    .string()
    .optional()
    .describe("Filter by service name (e.g. host, api, auth, ui, plugin:votes)"),
  tail: z.number().int().positive().max(100_000).optional().describe("Show only the last N lines"),

  follow: z.boolean().optional().describe("Stream the log as lines are appended"),
});

export const LogsResultSchema = z.object({
  logFile: z.string(),
  lines: z.array(z.string()),
});

export const KillOptionsSchema = z.object({
  configDir: z
    .string()
    .optional()
    .describe("Kill processes owned by a config directory (defaults to cwd)"),

  signal: z
    .enum(["SIGTERM", "SIGKILL"])
    .default("SIGTERM")
    .describe("Signal: SIGTERM (default) or SIGKILL"),

  all: z.boolean().default(false).describe("Kill processes across all config directories"),
});

export const KillResultSchema = z.object({
  status: z.enum(["killed", "error"]),
  killed: z.array(z.object({ pid: z.number(), configDir: z.string() })),
  skipped: z.array(z.object({ pid: z.number(), reason: z.string() })),
  error: z.string().optional(),
});

export const TypecheckOptionsSchema = z.object({
  packages: z.string().default("all").describe("Comma-separated workspace list (default: all)"),
});

export const TypecheckWorkspaceResultSchema = z.object({
  workspace: z.string(),
  passed: z.boolean(),
  output: z.string().optional(),
  error: z.string().optional(),
});

export const TypecheckResultSchema = z.object({
  status: z.enum(["success", "error"]),
  checked: z.array(z.string()),
  skipped: z.array(z.string()),
  results: z.array(TypecheckWorkspaceResultSchema),
  error: z.string().optional(),
});

export const MfCheckOptionsSchema = z.object({
  timeoutMs: z.number().default(15_000),
});

export const ComposeStatusOptionsSchema = z.object({
  timeoutMs: z.number().default(15_000),
  url: z
    .string()
    .optional()
    .describe("Target runtime base URL — defaults to the authored config's domain"),
});

export const ComposeStatusResultSchema = z.object({
  status: z.enum(["ok", "drift", "error"]),
  target: z.string(),
  pointerDigest: z.string().nullish(),
  lockPointerDigest: z.string().nullish(),
  slots: z.array(
    z.object({
      key: z.string(),
      state: z.enum(["parity", "differ", "pointerless", "unlocked"]),
      serving: z.string().nullish(),
      frozen: z.string().nullish(),
    }),
  ),
  error: z.string().optional(),
});

export const ComposeLogOptionsSchema = z.object({
  limit: z.number().default(20),
  account: z.string().optional().describe("Target account — defaults to the authored config's"),
  gateway: z.string().optional().describe("Target gateway — defaults to the authored config's"),
});

export const ComposeLogResultSchema = z.object({
  status: z.enum(["listed", "error"]),
  account: z.string(),
  gateway: z.string(),
  entries: z.array(
    z.object({
      blockHeight: z.number(),
      timestamp: z.string(),
      txHash: z.string().nullish(),
      digest: z.string().nullish(),
      change: z.string(),
    }),
  ),
  error: z.string().optional(),
});

export const ComposeExplainOptionsSchema = z.object({
  subject: z.string().min(1).describe("A remote key (ui, docs-ui, …) or a route path (/docs)"),
  timeoutMs: z.number().default(15_000),
});

export const ComposeExplainResultSchema = z.object({
  status: z.enum(["explained", "error"]),
  subject: z.string(),
  kind: z.enum(["remote", "route"]).nullish(),
  lines: z.array(z.string()),
  error: z.string().optional(),
});

export const InstallOptionsSchema = z.object({
  check: z
    .boolean()
    .default(false)
    .describe(
      "Verify the bos-rendered package surfaces only — report hand-edited drift and exit 1, install nothing",
    ),
});

export const InstallDriftSchema = z.object({
  surface: z.enum(["authored-config", "workspace-catalog"]),
  detail: z.string(),
});

export const InstallResultSchema = z.object({
  status: z.enum(["installed", "clean", "drift", "error"]),
  mode: z.enum(["full", "check"]),
  release: z
    .string()
    .nullish()
    .describe("The authored release pin — null means latest via extends"),
  deps: z.enum(["rendered", "clean"]).optional(),
  drift: z.array(InstallDriftSchema).optional(),
  pnpmVersion: z.string().nullish(),
  prepare: z.enum(["ran", "skipped"]).optional(),
  types: z.enum(["ok", "failed"]).optional(),
  typesError: z.string().optional(),
  error: z.string().optional(),
});

export const PlatformCompatViolationSchema = z.object({
  kind: z.enum(["minChild", "shared-dep"]),
  name: z.string().optional(),
  message: z.string(),
});

export const MfCheckRemoteResultSchema = z.object({
  role: z.string(),
  url: z.string(),
  reachable: z.boolean(),
  pluginVersion: z.string().nullable(),
  ok: z.boolean(),
  reason: z.string().optional(),
});

export const MfCheckUiRemoteSchema = z.object({
  remote: z.string(),
  url: z.string(),
  reachable: z.boolean(),
  ok: z.boolean(),
  reason: z.string().optional(),
});

export const MfCheckCapabilitySchema = z.object({
  name: z.string(),
  present: z.boolean(),
});

export const MfCheckConsumerCapabilitySchema = z.object({
  consumer: z.string(),
  source: z.string(),
  expose: z.string(),
  consumed: z.array(z.string()),
  published: z.array(z.string()),
  missing: z.array(z.string()),
  reason: z.string().optional(),
});

export const MfCheckConsumerCapabilitiesSchema = z.object({
  ok: z.boolean(),
  consumers: z.array(MfCheckConsumerCapabilitySchema),
});

export const MfCheckCapabilitiesSchema = z.object({
  ok: z.boolean(),
  reachable: z.boolean(),
  web: z.array(MfCheckCapabilitySchema),
  node: z.array(MfCheckCapabilitySchema),
  reason: z.string().optional(),
});

export const MfCheckResultSchema = z.object({
  status: z.enum(["ok", "fail"]),
  hostVersion: z.string().nullable(),
  hostReachable: z.boolean(),
  hostReason: z.string().optional(),
  remotes: z.array(MfCheckRemoteResultSchema),
  /** The UI composition compat gate (#546) — when UI remotes exist. */
  ui: z.object({ ok: z.boolean(), remotes: z.array(MfCheckUiRemoteSchema) }).optional(),
  capabilities: MfCheckCapabilitiesSchema.optional(),
  /** Per-consumer facade capability gate (#1265). */
  consumerCapabilities: MfCheckConsumerCapabilitiesSchema.optional(),
  /** The release compat gate (ADR 0034 pt 5) — when a manifest resolves. */
  manifest: z
    .object({
      ok: z.boolean(),
      violations: z.array(PlatformCompatViolationSchema),
    })
    .optional(),
});

export type ComposeStatusOptions = z.infer<typeof ComposeStatusOptionsSchema>;
export type ComposeStatusResult = z.infer<typeof ComposeStatusResultSchema>;
export type ComposeLogOptions = z.infer<typeof ComposeLogOptionsSchema>;
export type ComposeLogResult = z.infer<typeof ComposeLogResultSchema>;
export type ComposeExplainOptions = z.infer<typeof ComposeExplainOptionsSchema>;
export type ComposeExplainResult = z.infer<typeof ComposeExplainResultSchema>;

export type InstallDrift = z.infer<typeof InstallDriftSchema>;
export type InstallResult = z.infer<typeof InstallResultSchema>;
export type CheckGateResult = z.infer<typeof CheckGateResultSchema>;
export type CheckResult = z.infer<typeof CheckResultSchema>;

export const CheckOptionsSchema = z.object({
  timeoutMs: z.number().default(15_000).describe("Per-gate network timeout for remote checks"),
});

export const CheckGateResultSchema = z.object({
  gate: z.enum(["install", "lock", "manifest", "mf"]),
  status: z.enum(["ok", "red", "error"]),
  detail: z.array(z.string()).optional(),
});

export const CheckResultSchema = z.object({
  status: z.enum(["ok", "red", "error"]),
  gates: z.array(CheckGateResultSchema),
  error: z.string().optional(),
});

export const ManifestOptionsSchema = z.object({
  check: z
    .boolean()
    .default(false)
    .describe("Also run the release compat check against the local workspace"),
});

export const VerifyFileMismatchSchema = z.object({
  file: z.string(),
  expected: z.string(),
  actual: z.string().optional(),
  error: z.string().optional(),
});

export const VerifyRemoteResultSchema = z.object({
  remote: z.string(),
  base: z.string(),
  manifest: z.string(),
  manifestOk: z.boolean(),
  manifestReason: z.string().optional(),
  /** attribution leg (ADR 0056) — present only when the walked
   * config demands attribution (`publish.verification`) */
  signature: z
    .object({
      ok: z.boolean(),
      reason: z.string().optional(),
    })
    .optional(),
  /** the immutable version directory the pin resolves into (absent on legacy pins) */
  dir: z.string().optional(),
  legacy: z.boolean(),
  filesChecked: z.number(),
  mismatches: z.array(VerifyFileMismatchSchema),
});

export const VerifyChainEntryResultSchema = z.object({
  remote: z.string(),
  url: z.string(),
  ok: z.boolean(),
  reason: z.string().optional(),
});

export const VerifyFreshnessSchema = z.object({
  behind: z.boolean(),
  pinned: z.string().optional(),
  published: z.string().optional(),
  message: z.string(),
});

export const VerifyOptionsSchema = z.object({
  json: z.boolean().default(false).describe("Print the report as JSON"),
  registry: z.string().optional().describe("Registry base URL override"),
  depth: z
    .enum(["pointer", "entries", "files"])
    .default("files")
    .describe(
      "How deep the chain walk goes: pointer = the pinned manifest documents; entries = + the pinned remoteEntry/ssr bytes; files = + every file in each manifest's files map (the full sweep)",
    ),
});

export const VerifyResultSchema = z.object({
  /** fail = a pin no longer resolves byte-for-byte (rot); drift = behind the
   * parent's release (advisory — never blocks); ok = verified */
  status: z.enum(["ok", "drift", "fail"]),
  remotes: z.array(VerifyRemoteResultSchema),
  entries: z.array(VerifyChainEntryResultSchema).optional(),
  freshness: VerifyFreshnessSchema.optional(),
  error: z.string().optional(),
});

export const ManifestResultSchema = z.object({
  status: z.enum(["ok", "absent", "fail"]),
  version: z.string().nullable(),
  source: z.string().optional(),
  fromCache: z.boolean().optional(),
  /** remote = immutable version remote (an exact pin's target); pointer = the
   * moving manifest.json thin tag (unpinned resolution) — #574. *
  provenance: z.enum(["record", "pointer"]).optional(),
  error: z.string().optional(),
  /** Set when the authored release no longer matches anything in the
   * extends chain — the root republished past it (issue #546). */
  drift: z
    .object({
      pinned: z.string(),
      published: z.string(),
    })
    .optional(),
  compat: z
    .object({
      ok: z.boolean(),
      violations: z.array(PlatformCompatViolationSchema),
    })
    .optional(),
});

export const SecretsSetOptionsSchema = z.object({
  name: z.string().describe("Secret name (UPPER_SNAKE_CASE; BOS_* and PORT are reserved)"),
  value: z.string().optional().describe("Secret value — omitted: hidden prompt (TTY)"),
  site: z
    .string()
    .optional()
    .describe("Override the vault site (default: the session credential's site)"),
});

export const SecretsSetResultSchema = z.object({
  status: z.enum(["set", "error"]),
  name: z.string().optional(),
  siteUrl: z.string().optional(),
  warning: z.string().optional(),
  error: z.string().optional(),
});

export const SecretsListOptionsSchema = z.object({
  account: z.string().optional().describe("Target runtime account (default: the declared config)"),
  gateway: z.string().optional().describe("Target runtime gateway (default: the declared domain)"),
  site: z.string().optional(),
});

export const SecretsListResultSchema = z.object({
  status: z.enum(["listed", "error"]),
  secrets: z
    .array(
      z.object({
        name: z.string(),
        state: z.enum(["set", "missing", "undeclared"]),
      }),
    )
    .optional(),
  missing: z.array(z.string()).optional(),
  siteUrl: z.string().optional(),
  warning: z.string().optional(),
  error: z.string().optional(),
});

export const SecretsRotateOptionsSchema = z.object({
  previous: z
    .string()
    .optional()
    .describe(
      "The previous root secret (BETTER_AUTH_SECRET before the rotation) — prompted when omitted",
    ),
  site: z.string().optional(),
});

export const SecretsRotateResultSchema = z.object({
  status: z.enum(["rotated", "error"]),
  rotated: z.number().optional(),
  failed: z.number().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});

export const SecretsRemoveOptionsSchema = z.object({
  name: z.string().describe("Secret name to remove"),
  yes: z.boolean().default(false).describe("Skip the confirmation prompt"),
});

export const SecretsRemoveResultSchema = z.object({
  status: z.enum(["removed", "not-found", "error"]),
  name: z.string().optional(),
  error: z.string().optional(),
});

const StageSubstrateSchema = z
  .enum(["docker", "fly"])
  .describe("Hosting substrate (default: BOS_HOSTING_SUBSTRATE, else docker)");

const StageNameSchema = z
  .string()
  .min(1)
  .describe("Stage name — one stage of the runtime's stack (a dedicated tenant stage here)");

const StageRefSchema = z.object({
  stage: StageNameSchema,
  substrate: StageSubstrateSchema.default("docker"),
});

export const StageDeployOptionsSchema = z.object({
  stage: StageNameSchema.describe(
    "Stage name — the alchemy stage that materializes this runtime deployment (one Fly app, one container)",
  ),
  account: z.string().min(1).describe("Runtime account (BOS_ACCOUNT)"),
  gateway: z.string().min(1).describe("Runtime gateway (BOS_GATEWAY)"),
  image: z
    .string()
    .min(1)
    .describe("OCI image ref, digest-pinned in production (e.g. ghcr.io/<repo>@sha256:...)"),
  substrate: StageSubstrateSchema.default("docker"),
  region: z.string().optional().describe("Fly region (default: FLY_REGION, else iad)"),
  domain: z
    .string()
    .optional()
    .describe(
      "Custom domain for the stage — publishes the DNS record (Cloudflare) + the certificate + BASE_URL; default *.fly.dev",
    ),
  data: z
    .enum(["pglite", "neon"])
    .default("pglite")
    .describe(
      "Stage data — pglite in-machine, or a Neon project with Api/Auth branches (needs NEON_API_KEY)",
    ),
  env: z.array(z.string()).default([]).describe("Extra identity env K=V entries (comma-separated)"),
  secret: z
    .string()
    .optional()
    .describe("BETTER_AUTH_SECRET for the stage (generated and printed when absent)"),
});

export const StageDeployResultSchema = z.object({
  status: z.enum(["deployed", "error"]),
  stage: z.string().optional(),
  url: z.string().optional(),
  app: z.string().optional(),
  generatedSecret: z.string().optional(),
  warning: z.string().optional(),
  error: z.string().optional(),
});

export const StageStatusOptionsSchema = StageRefSchema;

export const StageStatusResultSchema = z.object({
  status: z.enum(["running", "stopped", "unknown", "error"]),
  stage: z.string().optional(),
  url: z.string().optional(),
  image: z.string().optional(),
  error: z.string().optional(),
});

export const StageStopOptionsSchema = StageRefSchema;

export const StageStopResultSchema = z.object({
  status: z.enum(["stopped", "error"]),
  stage: z.string().optional(),
  error: z.string().optional(),
});

export const StageDestroyOptionsSchema = StageRefSchema.extend({
  yes: z.boolean().default(false).describe("Skip the confirmation prompt"),
});

export const StageDestroyResultSchema = z.object({
  status: z.enum(["destroyed", "not-found", "error"]),
  stage: z.string().optional(),
  warning: z.string().optional(),
  error: z.string().optional(),
});

export const StageListResultSchema = z.object({
  status: z.enum(["listed", "error"]),
  stages: z
    .array(
      z.object({
        stage: z.string(),
        account: z.string(),
        gateway: z.string(),
        url: z.string().nullish(),
        image: z.string().nullish(),
        domain: z.string().nullish(),
        data: z.enum(["pglite", "neon"]),
        lastStatus: z.string(),
        lastDeployedAt: z.string(),
      }),
    )
    .optional(),
  error: z.string().optional(),
});

export const commandOptionSchemas = {
  dev: DevOptionsSchema,
  start: StartOptionsSchema,
  build: BuildOptionsSchema,
  config: ConfigOptionsSchema,
  install: InstallOptionsSchema,
  check: CheckOptionsSchema,
  registryUse: RegistryUseOptionsSchema,
  pluginAdd: PluginAddOptionsSchema,
  pluginRemove: PluginRemoveOptionsSchema,
  pluginPublish: PluginPublishOptionsSchema,
  capabilityAdd: CapabilityAddOptionsSchema,
  publish: PublishOptionsSchema,
  lock: LockOptionsSchema,
  clean: CleanOptionsSchema,
  seed: SeedOptionsSchema,
  rollback: RollbackOptionsSchema,
  promote: PromoteOptionsSchema,
  deploy: DeployOptionsSchema,
  smoke: SmokeOptionsSchema,
  login: LoginOptionsSchema,
  logout: LogoutOptionsSchema,
  init: InitOptionsSchema,
  import: ImportOptionsSchema,
  upgrade: UpgradeOptionsSchema,
  typecheck: TypecheckOptionsSchema,
  typesGen: TypesGenOptionsSchema,
  mfCheck: MfCheckOptionsSchema,
  composeStatus: ComposeStatusOptionsSchema,
  composeLog: ComposeLogOptionsSchema,
  composeExplain: ComposeExplainOptionsSchema,
  manifest: ManifestOptionsSchema,
  verify: VerifyOptionsSchema,
  secretsSet: SecretsSetOptionsSchema,
  secretsList: SecretsListOptionsSchema,
  secretsRemove: SecretsRemoveOptionsSchema,
  secretsRotate: SecretsRotateOptionsSchema,
  dbStudio: DbStudioOptionsSchema,
  dbDoctor: DbDoctorOptionsSchema,
  dbRepair: DbRepairOptionsSchema,
  logs: LogsOptionsSchema,
  kill: KillOptionsSchema,
  stageDeploy: StageDeployOptionsSchema,
  stageStatus: StageStatusOptionsSchema,
  stageList: StageListResultSchema,
  stageStop: StageStopOptionsSchema,
  stageDestroy: StageDestroyOptionsSchema,
} satisfies Partial<Record<keyof typeof bosContract, z.ZodType>>;

export const bosContract = oc.router({
  dev: oc.route({ method: "POST", path: "/dev" }).input(DevOptionsSchema).output(DevResultSchema),
  start: oc
    .route({ method: "POST", path: "/start" })
    .input(StartOptionsSchema)
    .output(StartResultSchema),
  build: oc
    .route({ method: "POST", path: "/build" })
    .input(BuildOptionsSchema)
    .output(BuildResultSchema),
  install: oc
    .route({ method: "POST", path: "/install" })
    .input(InstallOptionsSchema)
    .output(InstallResultSchema),
  check: oc
    .route({ method: "POST", path: "/check" })
    .input(CheckOptionsSchema)
    .output(CheckResultSchema),
  config: oc
    .route({ method: "GET", path: "/config" })
    .input(ConfigOptionsSchema)
    .output(ConfigResultSchema),
  registryUse: oc
    .route({ method: "POST", path: "/registry/use" })
    .input(RegistryUseOptionsSchema)
    .output(RegistryUseResultSchema),
  pluginAdd: oc
    .route({ method: "POST", path: "/plugin/add" })
    .input(PluginAddOptionsSchema)
    .output(PluginAddResultSchema),
  pluginRemove: oc
    .route({ method: "POST", path: "/plugin/remove" })
    .input(PluginRemoveOptionsSchema)
    .output(PluginRemoveResultSchema),
  pluginList: oc.route({ method: "GET", path: "/plugin/list" }).output(PluginListResultSchema),
  pluginPublish: oc
    .route({ method: "POST", path: "/plugin/publish" })
    .input(PluginPublishOptionsSchema)
    .output(PluginPublishResultSchema),
  capabilityAdd: oc
    .route({ method: "POST", path: "/capability/add" })
    .input(CapabilityAddOptionsSchema)
    .output(CapabilityAddResultSchema),
  publish: oc
    .route({ method: "POST", path: "/publish" })
    .input(PublishOptionsSchema)
    .output(PublishResultSchema),
  lock: oc
    .route({ method: "POST", path: "/lock" })
    .input(LockOptionsSchema)
    .output(LockResultSchema),
  clean: oc
    .route({ method: "POST", path: "/clean" })
    .input(CleanOptionsSchema)
    .output(CleanResultSchema),
  seed: oc
    .route({ method: "POST", path: "/seed" })
    .input(SeedOptionsSchema)
    .output(SeedResultSchema),
  rollback: oc
    .route({ method: "POST", path: "/rollback" })
    .input(RollbackOptionsSchema)
    .output(RollbackResultSchema),
  promote: oc
    .route({ method: "POST", path: "/promote" })
    .input(PromoteOptionsSchema)
    .output(PromoteResultSchema),
  deploy: oc
    .route({ method: "POST", path: "/deploy" })
    .input(DeployOptionsSchema)
    .output(DeployResultSchema),
  smoke: oc
    .route({ method: "POST", path: "/smoke" })
    .input(SmokeOptionsSchema)
    .output(SmokeResultSchema),
  login: oc
    .route({ method: "POST", path: "/login" })
    .input(LoginOptionsSchema)
    .output(LoginResultSchema),
  logout: oc
    .route({ method: "POST", path: "/logout" })
    .input(LogoutOptionsSchema)
    .output(LogoutResultSchema),
  init: oc
    .route({ method: "POST", path: "/init" })
    .input(InitOptionsSchema)
    .output(InitResultSchema),
  import: oc
    .route({ method: "POST", path: "/import" })
    .input(ImportOptionsSchema)
    .output(ImportResultSchema),
  upgrade: oc
    .route({ method: "POST", path: "/upgrade" })
    .input(UpgradeOptionsSchema)
    .output(UpgradeResultSchema),
  status: oc.route({ method: "GET", path: "/status" }).output(StatusResultSchema),
  typesGen: oc
    .route({ method: "POST", path: "/types/gen" })
    .input(TypesGenOptionsSchema)
    .output(TypesGenResultSchema),
  dbStudio: oc
    .route({ method: "POST", path: "/db/studio" })
    .input(DbStudioOptionsSchema)
    .output(DbStudioResultSchema),
  dbDoctor: oc
    .route({ method: "POST", path: "/db/doctor" })
    .input(DbDoctorOptionsSchema)
    .output(DbDoctorResultSchema),
  dbRepair: oc
    .route({ method: "POST", path: "/db/repair" })
    .input(DbRepairOptionsSchema)
    .output(DbRepairResultSchema),
  ps: oc.route({ method: "GET", path: "/ps" }).output(PsResultSchema),
  logs: oc
    .route({ method: "GET", path: "/logs" })
    .input(LogsOptionsSchema)
    .output(LogsResultSchema),
  kill: oc
    .route({ method: "POST", path: "/kill" })
    .input(KillOptionsSchema)
    .output(KillResultSchema),
  stageDeploy: oc
    .route({ method: "POST", path: "/stage/deploy" })
    .input(StageDeployOptionsSchema)
    .output(StageDeployResultSchema),
  stageStatus: oc
    .route({ method: "GET", path: "/stage/status" })
    .input(StageStatusOptionsSchema)
    .output(StageStatusResultSchema),
  stageList: oc.route({ method: "GET", path: "/stage/list" }).output(StageListResultSchema),
  stageStop: oc
    .route({ method: "POST", path: "/stage/stop" })
    .input(StageStopOptionsSchema)
    .output(StageStopResultSchema),
  stageDestroy: oc
    .route({ method: "POST", path: "/stage/destroy" })
    .input(StageDestroyOptionsSchema)
    .output(StageDestroyResultSchema),
  typecheck: oc
    .route({ method: "POST", path: "/typecheck" })
    .input(TypecheckOptionsSchema)
    .output(TypecheckResultSchema),
  mfCheck: oc
    .route({ method: "POST", path: "/mf/check" })
    .input(MfCheckOptionsSchema)
    .output(MfCheckResultSchema),
  composeStatus: oc
    .route({ method: "POST", path: "/compose/status" })
    .input(ComposeStatusOptionsSchema)
    .output(ComposeStatusResultSchema),
  composeLog: oc
    .route({ method: "POST", path: "/compose/log" })
    .input(ComposeLogOptionsSchema)
    .output(ComposeLogResultSchema),
  composeExplain: oc
    .route({ method: "POST", path: "/compose/explain" })
    .input(ComposeExplainOptionsSchema)
    .output(ComposeExplainResultSchema),
  manifest: oc
    .route({ method: "POST", path: "/manifest" })
    .input(ManifestOptionsSchema)
    .output(ManifestResultSchema),
  verify: oc
    .route({
      method: "POST",
      path: "/verify",
      summary: "Verify published pins against served bytes",
      description:
        "The drift alarm (#826): for every pinned remote, SRI-verify the pinned version manifest and hash every file it names against the served bytes. Rot (any mismatch) fails; being behind the parent's release is advisory only.",
      tags: ["Deploy"],
    })
    .input(VerifyOptionsSchema)
    .output(VerifyResultSchema),
  secretsSet: oc
    .route({ method: "POST", path: "/secrets/set" })
    .input(SecretsSetOptionsSchema)
    .output(SecretsSetResultSchema),
  secretsList: oc
    .route({ method: "POST", path: "/secrets/list" })
    .input(SecretsListOptionsSchema)
    .output(SecretsListResultSchema),
  secretsRemove: oc
    .route({ method: "POST", path: "/secrets/remove" })
    .input(SecretsRemoveOptionsSchema)
    .output(SecretsRemoveResultSchema),
  secretsRotate: oc
    .route({ method: "POST", path: "/secrets/rotate" })
    .input(SecretsRotateOptionsSchema)
    .output(SecretsRotateResultSchema),
});

export type DevOptions = z.infer<typeof DevOptionsSchema>;
export type DevResult = z.infer<typeof DevResultSchema>;
export type StartOptions = z.infer<typeof StartOptionsSchema>;
export type StartResult = z.infer<typeof StartResultSchema>;
export type BuildOptions = z.infer<typeof BuildOptionsSchema>;
export type BosConfigResult = z.infer<typeof ConfigResultSchema>;
export type PluginAddOptions = z.infer<typeof PluginAddOptionsSchema>;
export type PluginAddResult = z.infer<typeof PluginAddResultSchema>;
export type PluginRemoveOptions = z.infer<typeof PluginRemoveOptionsSchema>;
export type PluginRemoveResult = z.infer<typeof PluginRemoveResultSchema>;
export type PluginListResult = z.infer<typeof PluginListResultSchema>;
export type CapabilityAddOptions = z.infer<typeof CapabilityAddOptionsSchema>;
export type CapabilityAddResult = z.infer<typeof CapabilityAddResultSchema>;
export type CapabilityAffordance = z.infer<typeof CapabilityAffordanceSchema>;
export type PluginPublishOptions = z.infer<typeof PluginPublishOptionsSchema>;
export type PluginPublishResult = z.infer<typeof PluginPublishResultSchema>;
export type WorkspaceDeployResult = z.infer<typeof WorkspaceDeployResultSchema>;
export type PublishOptions = z.infer<typeof PublishOptionsSchema>;
export type PublishResult = z.infer<typeof PublishResultSchema>;
export type LockOptions = z.infer<typeof LockOptionsSchema>;
export type LockResult = z.infer<typeof LockResultSchema>;
export type CleanResult = z.infer<typeof CleanResultSchema>;
export type SeedOptions = z.infer<typeof SeedOptionsSchema>;
export type SeedResult = z.infer<typeof SeedResultSchema>;
export type RollbackResult = z.infer<typeof RollbackResultSchema>;
export type PromoteOptions = z.infer<typeof PromoteOptionsSchema>;
export type PromoteResult = z.infer<typeof PromoteResultSchema>;
export type DeployOptions = z.infer<typeof DeployOptionsSchema>;
export type DeployResult = z.infer<typeof DeployResultSchema>;
export type DeployLegOutcome = z.infer<typeof DeployLegOutcomeSchema>;
export type LoginOptions = z.infer<typeof LoginOptionsSchema>;
export type LoginResult = z.infer<typeof LoginResultSchema>;
export type LogoutOptions = z.infer<typeof LogoutOptionsSchema>;
export type LogoutResult = z.infer<typeof LogoutResultSchema>;
export type InitOptions = z.infer<typeof InitOptionsSchema>;
export type InitResult = z.infer<typeof InitResultSchema>;
export type OverrideSection = z.infer<typeof OverrideSectionSchema>;
export type PhaseTiming = z.infer<typeof PhaseTimingSchema>;
export type SyncResult = z.infer<typeof SyncResultSchema>;
export type ImportOptions = z.infer<typeof ImportOptionsSchema>;
export type ImportResult = z.infer<typeof ImportResultSchema>;
export type ImportRouteDelta = z.infer<typeof ImportRouteDeltaSchema>;
export type ImportMigrationCollision = z.infer<typeof ImportMigrationCollisionSchema>;
export type ImportMigrationAppend = z.infer<typeof ImportMigrationAppendSchema>;
export type ImportMigrationReconciliation = z.infer<typeof ImportMigrationReconciliationSchema>;
export type UpgradeOptions = z.infer<typeof UpgradeOptionsSchema>;
export type UpgradeResult = z.infer<typeof UpgradeResultSchema>;
export type StatusResult = z.infer<typeof StatusResultSchema>;
export type TypesGenOptions = z.infer<typeof TypesGenOptionsSchema>;
export type TypesGenResult = z.infer<typeof TypesGenResultSchema>;
export type DbStudioOptions = z.infer<typeof DbStudioOptionsSchema>;
export type DbStudioResult = z.infer<typeof DbStudioResultSchema>;
export type DbDoctorOptions = z.infer<typeof DbDoctorOptionsSchema>;
export type DbDoctorResult = z.infer<typeof DbDoctorResultSchema>;
export type DbRepairOptions = z.infer<typeof DbRepairOptionsSchema>;
export type DbRepairResult = z.infer<typeof DbRepairResultSchema>;
export type RuntimeOverrideTarget = z.infer<typeof RuntimeOverrideTargetSchema>;
export type PidEntry = z.infer<typeof PidEntrySchema>;
export type PsResult = z.infer<typeof PsResultSchema>;
export type LogsOptions = z.infer<typeof LogsOptionsSchema>;
export type LogsResult = z.infer<typeof LogsResultSchema>;
export type KillOptions = z.infer<typeof KillOptionsSchema>;
export type KillResult = z.infer<typeof KillResultSchema>;

export type StageDeployOptions = z.infer<typeof StageDeployOptionsSchema>;
export type StageDeployResult = z.infer<typeof StageDeployResultSchema>;
export type StageStatusOptions = z.infer<typeof StageStatusOptionsSchema>;
export type StageStatusResult = z.infer<typeof StageStatusResultSchema>;
export type StageListResult = z.infer<typeof StageListResultSchema>;
export type StageStopOptions = z.infer<typeof StageStopOptionsSchema>;
export type StageStopResult = z.infer<typeof StageStopResultSchema>;
export type StageDestroyOptions = z.infer<typeof StageDestroyOptionsSchema>;
export type StageDestroyResult = z.infer<typeof StageDestroyResultSchema>;
export type TypecheckOptions = z.infer<typeof TypecheckOptionsSchema>;
export type TypecheckResult = z.infer<typeof TypecheckResultSchema>;
export type TypecheckWorkspaceResult = z.infer<typeof TypecheckWorkspaceResultSchema>;
export type MfCheckOptions = z.infer<typeof MfCheckOptionsSchema>;
export type MfCheckResult = z.infer<typeof MfCheckResultSchema>;
export type SecretsSetOptions = z.infer<typeof SecretsSetOptionsSchema>;
export type SecretsSetResult = z.infer<typeof SecretsSetResultSchema>;
export type SecretsListOptions = z.infer<typeof SecretsListOptionsSchema>;
export type SecretsListResult = z.infer<typeof SecretsListResultSchema>;
export type SecretsRemoveOptions = z.infer<typeof SecretsRemoveOptionsSchema>;
export type SecretsRemoveResult = z.infer<typeof SecretsRemoveResultSchema>;
export type SecretsRotateOptions = z.infer<typeof SecretsRotateOptionsSchema>;
export type SecretsRotateResult = z.infer<typeof SecretsRotateResultSchema>;

export type CliCommandMeta = {
  commandPath?: string[];
  summary: string;
  description?: string;
  examples?: string[];
  interactive?: boolean;
  longRunning?: boolean;
  fields?: Record<string, { positional?: boolean; description?: string }>;
};

export const cliCommandMeta = {
  dev: {
    commandPath: ["dev"],
    summary: "Start a development session",
    interactive: true,
    longRunning: true,
  },
  start: {
    commandPath: ["start"],
    summary: "Start the production host",
    interactive: false,
    longRunning: true,
  },
  build: {
    commandPath: ["build"],
    summary: "Build selected workspaces",
    interactive: false,
    fields: {
      packages: { positional: true },
    },
  },
  install: {
    commandPath: ["install"],
    summary:
      "Checkout front door: render the bos-owned package surfaces (authored shared pins, workspace catalog), pnpm install, run prepare, regenerate types (--check reports hand-edited drift, exits 1, installs nothing)",
    interactive: false,
  },
  check: {
    commandPath: ["check"],
    summary:
      "Run every local gate in one pass — install (package-surface drift), lock (composition freeze), manifest (release compat), mf (federation + facade capability pins) — one report, exit 1 on any red. Serving parity is compose status; served bytes are verify",
    interactive: false,
  },
  config: {
    commandPath: ["config"],
    summary: "Print the loaded BOS configuration",
    interactive: false,
  },
  registryUse: {
    commandPath: ["registry", "use"],
    summary:
      "Compose app.ui/app.host/app.api/plugins.<key> sections from a published runtime into bos.config.json",
    interactive: false,
    fields: {
      from: { positional: true },
    },
  },
  pluginAdd: {
    commandPath: ["plugin", "add"],
    summary:
      "Compose a plugin: <key> resolves from the extends chain (parent first, ADR 0058) or an explicit --source; types regenerate; prints the composition delta line `plugin.added key=<key> scope=<app|plugins> mounts=<routes|none> secrets=<names|none> ref=<ref|none> skill=<intent-skill>`",
    interactive: false,
    fields: {
      key: { positional: true },
    },
  },
  pluginRemove: {
    commandPath: ["plugin", "remove"],
    summary:
      "Drop a plugin from the composition: auth (app-level) writes the explicit auth: null omit, declared keys are deleted; types regenerate; prints the composition delta line `plugin.removed key=<key> scope=<app|plugins> mounts=<routes|none> secrets=<names|none> skill=<intent-skill>`",
    interactive: false,
    fields: {
      key: { positional: true },
    },
  },
  pluginList: {
    commandPath: ["plugin", "list"],
    summary: "List configured plugins",
    interactive: false,
  },
  pluginPublish: {
    commandPath: ["plugin", "publish"],
    summary: "Publish a single plugin",
    interactive: false,
  },
  capabilityAdd: {
    commandPath: ["capability", "add"],
    summary:
      "Add a capability recipe (ADR 0058): auth — compose the auth plugin, verify/scaffold the public sign-in affordance, print AUTH_DATABASE_URL + social-provider variables; i18n — verify/scaffold the catalogs + AppI18nProvider seam and the language selector, print the catalog check command; docs — compose the docs plugin and print the content-source reminder. Prints `capability.added kind=<kind> mounts=<routes|none> secrets=<names|none> skill=<intent-skill>` (or capability.unchanged on a re-run)",
    interactive: false,
    fields: {
      capability: { positional: true },
    },
  },
  publish: {
    commandPath: ["publish"],
    summary:
      "Publish the current workspace configuration (no build — use bos deploy for the full train)",
    interactive: false,
  },
  lock: {
    commandPath: ["lock"],
    summary:
      "Freeze the resolved composition into bos.lock.json (--check verifies drift for CI — exit 1)",
    interactive: false,
  },
  clean: {
    commandPath: ["clean"],
    summary:
      "Remove regenerable .bos state (logs, staging, caches) — never db, session, ports, deploy-state (--dry-run previews)",
    interactive: false,
  },
  seed: {
    commandPath: ["seed"],
    summary:
      "Run the declared seed (auth owner admin first, then steps) — dev by default; production requires postgres:// URLs, env-provided owner credentials, and confirmation",
    interactive: true,
  },
  rollback: {
    commandPath: ["rollback"],
    summary: "Republish an earlier config snapshot from the registry publish history",
    interactive: true,
  },
  promote: {
    commandPath: ["promote"],
    summary:
      "Activate a recorded deployment without rebuilding — verified republish, no rollback branding (the lockfile + pointer ride the train)",
    interactive: false,
    fields: {
      version: { positional: true },
    },
  },
  deploy: {
    commandPath: ["deploy"],
    summary:
      "Deploy train: preflight → build → upload bundles → publish config → runtime image (pre-pushed digest or local docker build) → post-publish smoke (optional) → Railway (image-backed, no build)",
    interactive: false,
  },
  smoke: {
    commandPath: ["smoke"],
    summary:
      "Boot a runtime image the way production boots (identity-driven, published config) and assert the boot surface: /health, SSR, OpenAPI spec, in-image mf check",
    interactive: false,
  },
  login: {
    commandPath: ["login"],
    summary:
      "Sign in via the hosted site — one browser approval installs the scoped deploy key and the gasless publish key `bos deploy` uses",
    interactive: true,
  },
  logout: {
    commandPath: ["logout"],
    summary: "Revoke the stored CLI session and delete the exported publish key",
    interactive: false,
  },
  init: {
    commandPath: ["init"],
    summary: "Scaffold a new project by extending a deployed app or template",
    interactive: true,
    fields: {
      domain: { positional: true },
    },
  },
  import: {
    commandPath: ["import"],
    summary: "Import a workspace subtree from an upstream repo without cloning",
    interactive: true,
    fields: {
      workspace: { positional: true },
    },
  },
  upgrade: {
    commandPath: ["upgrade"],
    summary: "Upgrade framework packages and sync template files",
    interactive: true,
  },
  typesGen: {
    commandPath: ["types", "gen"],
    summary: "Generate type definitions from configured API and plugin contracts",
    interactive: false,
  },
  typecheck: {
    commandPath: ["typecheck"],
    summary: "Run TypeScript type checking across all local workspaces",
    interactive: false,
    fields: {
      packages: { positional: true },
    },
  },
  mfCheck: {
    commandPath: ["mf", "check"],
    summary:
      "Verify Module Federation runtime compatibility across published host + plugin bundles",
    interactive: false,
  },
  composeStatus: {
    commandPath: ["compose", "status"],
    summary: "Frozen composition (lockfile) vs served reality — per-slot parity or named drift",
    interactive: false,
  },
  composeLog: {
    commandPath: ["compose", "log"],
    summary:
      "Adopted-pointer history from the publish ledger, newest first, with config change summaries",
    interactive: false,
  },
  composeExplain: {
    commandPath: ["compose", "explain"],
    summary: "Decision trace for one remote or route: pin, serving state, guard verdicts",
    interactive: false,
    fields: {
      subject: { positional: true },
    },
  },
  manifest: {
    commandPath: ["manifest"],
    summary:
      "Show the release manifest — the booted host or the resolved release self-describes (ADR 0034)",
    interactive: false,
  },
  verify: {
    commandPath: ["verify"],
    summary:
      "Verify published pins against served bytes — SRI the manifests, hash every pinned file (drift alarm, #826)",
    interactive: false,
  },
  secretsSet: {
    commandPath: ["secrets", "set"],
    summary:
      "Store a runtime secret in the deploy console's vault — sealed at rest, never echoed back",
    interactive: true,
    fields: {
      name: { positional: true },
    },
  },
  secretsList: {
    commandPath: ["secrets", "list"],
    summary:
      "List the runtime's secrets as names + set/missing status against the declared config (never values)",
    interactive: false,
  },
  secretsRotate: {
    commandPath: ["secrets", "rotate"],
    summary:
      "Re-seal the vault under the current root secret — every row is proven against the previous secret and re-sealed (idempotent)",
    interactive: true,
  },
  secretsRemove: {
    commandPath: ["secrets", "remove"],
    summary: "Remove a runtime secret from the vault",
    interactive: true,
    fields: {
      name: { positional: true },
    },
  },
  dbStudio: {
    commandPath: ["db", "studio"],
    summary: "Open Drizzle Studio for a plugin's database",
    fields: {
      plugin: { positional: true },
    },
  },
  dbDoctor: {
    commandPath: ["db", "doctor"],
    summary: "Diagnose migration health for a plugin's database",
    fields: {
      plugin: { positional: true },
    },
  },
  dbRepair: {
    commandPath: ["db", "repair"],
    summary: "Reset migration history and reapply migrations for a plugin",
    fields: {
      plugin: { positional: true },
    },
  },
  status: {
    commandPath: ["status"],
    summary: "Show project health, versions, and update availability",
    interactive: false,
  },
  ps: {
    commandPath: ["ps"],
    summary: "List tracked development processes",
    interactive: false,
  },
  logs: {
    commandPath: ["logs"],
    summary: "Read dev session logs (.bos/logs/dev-latest.log)",
    interactive: false,
  },
  kill: {
    commandPath: ["kill"],
    summary: "Stop tracked development processes",
    interactive: false,
  },
  stageDeploy: {
    commandPath: ["stage", "deploy"],
    summary:
      "Deploy a runtime stage — one alchemy stage on the hosting substrate (fly machines or a local docker container), env-only boot of the universal image",
    interactive: false,
    fields: {
      stage: { positional: true },
    },
  },
  stageStatus: {
    commandPath: ["stage", "status"],
    summary: "Observe a deployed stage (running state, URL, image)",
    interactive: false,
    fields: {
      stage: { positional: true },
    },
  },
  stageList: {
    commandPath: ["stage", "list"],
    summary: "List the stages this runtime has deployed (the fleet inventory)",
    interactive: false,
  },
  stageStop: {
    commandPath: ["stage", "stop"],
    summary: "Park a stage (redeploy it with `stage deploy` — the descriptor reconverges)",
    interactive: false,
    fields: {
      stage: { positional: true },
    },
  },
  stageDestroy: {
    commandPath: ["stage", "destroy"],
    summary: "Destroy a stage — release its fly machines and app (docker: remove the container)",
    interactive: false,
    fields: {
      stage: { positional: true },
    },
  },
} as const satisfies Record<string, CliCommandMeta>;
