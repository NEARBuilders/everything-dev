import * as z from "zod";
import {
  JsonObjectSchema,
  RemoteDigestSchema,
  SeedConfigSchema,
  SharedDepMapSchema,
} from "../types";

/** Pipeline-owned fields — never authored; injected from the deploy map. */
export const PipelineFieldsSchema = z.object({
  production: z.string().optional(),
  integrity: z.string().optional(),
  ssr: z.string().optional(),
  ssrIntegrity: z.string().optional(),
  digest: RemoteDigestSchema.optional(),
});
export type PipelineFields = z.infer<typeof PipelineFieldsSchema>;

const DevelopmentRefSchema = z.object({
  /** local workspace directory, relative to the App root — emitted as `local:<path>` */
  path: z.string().optional(),
  /** explicit development ref override (e.g. a remote dev URL) */
  development: z.string().optional(),
});

/** An attached App (today's `plugins.<id>` / `app.auth` entries). */
export const AttachmentRefSchema = DevelopmentRefSchema.extend({
  name: z.string().optional(),
  /** published module reference (bos://…) consumed by resolution */
  extends: z.string().optional(),
  proxy: z.string().optional(),
  variables: JsonObjectSchema.optional(),
  secrets: z.array(z.string()).optional(),
  routes: z.array(z.string()).optional(),
  shared: SharedDepMapSchema.optional(),
  connectSrc: z.array(z.string()).optional(),
  dependsOn: z.array(z.string()).optional(),
  version: z.string().optional(),
  /** `false` opts out of the ui the extended provider attaches */
  ui: z
    .union([
      z
        .object({
          name: z.string().optional(),
          path: z.string().optional(),
          development: z.string().optional(),
          integrity: z.string().optional(),
          digest: RemoteDigestSchema.optional(),
        })
        .strict(),
      z.literal(false),
    ])
    .optional(),
});
export type AttachmentRef = z.infer<typeof AttachmentRefSchema>;
export type AttachmentInput = AttachmentRef;

/**
 * A `plugins.<key>` attachment — the shared attachment fields plus `contract`,
 * completing the attachment-level `proxy` field: an entry that declares
 * `proxy` (and no `path`/`extends`/URL fields) is **call-only** — it consumes
 * a deployed app's API as a typed oRPC client over the host's
 * `/api/rpc/{key}` proxy. Never federation-loaded, no routes composed, no
 * background services, no UI source. `proxy` is the traffic endpoint (the
 * live app origin; dev overrides through bos.dev.ts); `contract` is the
 * types locator — a `bos://account/gateway[#target]` ref whose targeted
 * entry's stamped production serves the sha256-verified contract types. The
 * two live at different origins in production and must be authored
 * separately.
 */
export const PluginAttachmentRefSchema = AttachmentRefSchema.extend({
  contract: z.string().optional(),
  content: z.enum(["repository"]).optional(),
});
export type PluginAttachmentRef = z.infer<typeof PluginAttachmentRefSchema>;

/** The `app.api` slot. */
export const ApiRefSchema = DevelopmentRefSchema.extend({
  proxy: z.string().optional(),
  variables: JsonObjectSchema.optional(),
  secrets: z.array(z.string()).optional(),
  routes: z.array(z.string()).optional(),
  shared: SharedDepMapSchema.optional(),
  dependsOn: z.array(z.string()).optional(),
}).strict();
export type ApiRef = z.infer<typeof ApiRefSchema>;
export type ApiInput = ApiRef;

/** The `app.ui` slot — pipeline fields (production/integrity/ssr) come from the deploy map. */
export const UiRefSchema = DevelopmentRefSchema.strict();
export type UiRef = z.infer<typeof UiRefSchema>;
export type UiInput = UiRef;

/** The `app.host` slot — production/integrity come from the deploy map. */
export const HostRefSchema = DevelopmentRefSchema.extend({
  secrets: z.array(z.string()).optional(),
}).strict();
export type HostRef = z.infer<typeof HostRefSchema>;
export type HostInput = HostRef;

/**
 * The authored App — pure data, the boot input. Local paths only (dev
 * authoring shape); deployment resolves them through the deploy map.
 */
export const AppDescriptorSchema = z
  .object({
    name: z.string(),
    /**
     * The base App this App inherits (child-wins): a registry name
     * (`"everything.dev"`) or an imported App descriptor value — an imported
     * parent is an inlined parent (same-repo composition; the resolved shape
     * is identical to a fetched one). The value is validated and depth-guarded
     * at resolution (flattenParent re-parses it); chains deeper than one
     * level are deferred.
     */
    extends: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    account: z.string().optional(),
    domain: z.string().optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    repository: z.string().optional(),
    testnet: z.string().optional(),
    /** The authored release (ADR 0034): the exact framework version this app targets. */
    release: z.string().optional(),
    /** Retired authored key, kept declared solely so pre-`release:` authored
     * files still parse — `bos upgrade` rewrites it to `release:` surgically.
     * It carries no semantics: no consumer reads it, the resolved config
     * strips it, and strict gates fail it with the migration hint. */
    platform: z.string().optional(),
    staging: z
      .object({
        domain: z.string(),
        account: z.string().optional(),
      })
      .strict()
      .optional(),
    /** Authoring-only: the starter level this child was scaffolded with.
     * Stripped from resolved configs — publish canonicalization never
     * carries it. */
    starter: z.enum(["simple", "advanced"]).optional(),
    ci: z
      .object({
        railway: z
          .object({
            service: z.string(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    cdn: z
      .object({
        origin: z.string().optional(),
        upload: z.string().optional(),
      })
      .strict()
      .optional(),
    publish: z
      .object({
        auth: z.enum(["session", "key", "custody"]).optional(),
        sourcePublish: z.boolean().optional(),
      })
      .strict()
      .optional(),
    /** The authored seed declaration (#865): `version` gates one-shot runs,
     * `auth.ownerAdmin` provisions the app owner as admin, `steps` are
     * idempotent workspace-relative seed scripts. Never published. */
    seed: SeedConfigSchema.optional(),
    host: HostRefSchema.optional(),
    api: ApiRefSchema.optional(),
    ui: UiRefSchema.optional(),
    /**
     * App composition (ADR 0057 rule 1): placement is the taxonomy — entries
     * beside `host`/`ui`/`api` flow to children through ordinary app-section
     * inheritance, exactly as `app.ui`/`app.api` do. `null` omits.
     */
    auth: AttachmentRefSchema.nullable().optional(),
    /**
     * Declared composition (ADR 0057 rule 1): the declaring runtime's
     * `plugins` map is its composition — entries compose only when declared
     * here, never inherited across `extends` (merge enforcement: #1020).
     * `null` omits a declared entry.
     */
    plugins: z.record(z.string(), PluginAttachmentRefSchema).optional(),
  })
  .strict();
export type AppDescriptor = z.infer<typeof AppDescriptorSchema>;
export type AppInput = AppDescriptor;

export type AppRegistry = Record<string, AppInput>;
