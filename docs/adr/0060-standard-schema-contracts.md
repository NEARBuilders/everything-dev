# ADR 0060: Contract layer is Standard Schema native — forward contracts authored as Standard Schema, existing Zod untouched

Date: 2026-11-30
Status: Accepted (maintainer decision, 2026-11-30)

Depends on: ADR 0050 (renderer-agnostic readiness — the per-plugin contract migration and its pilot), ADR 0031 (package shape — contract → handlers → services).

## Context

ADR 0050 §2 standardized the contract layer on Effect Schema via Standard Schema and piloted it in `plugins/registry`. One clause of that record deferred a piece of the surface: "`better-near-auth` and `every-plugin` Zod surfaces stay until upstream moves." This record revisits that clause, because upstream has moved.

The verified state of the seam (against `@orpc/contract` 2.0.0-beta.45, our pin):

- `@orpc/contract` depends on `@standard-schema/spec` ^1.1.0, and its `Schema<TInput, TOutput>` type **is** `StandardSchemaV1<TInput, TOutput>`. `.input()`, `.output()` and `.errors()` accept any Standard Schema v1 value — validation flows through `~standard.validate`. There is no `@orpc/standard-schema` package; support is native, not an integration layer.
- Effect 4 ships both bridges in core: `Schema.toStandardSchemaV1` (validate) and `Schema.toStandardJSONSchemaV1` (JSON Schema). Chaining them produces one value carrying **validate + jsonSchema** — the registry pilot's `orpcSchema(...)` helper (documented in [Effect Schema contracts](../agents/effect-schema-contracts.md)).
- `OpenAPIGenerator` prepends caller-supplied converters to an always-present `StandardJsonSchemaConverter` fallback, which emits JSON Schema from `~standard.jsonSchema`. A schema with neither a matching converter nor `~standard.jsonSchema` degrades to an empty schema (`{}` = anything), silently.
- `EffectSchemaToJsonSchemaConverter` (`@orpc/experimental-effect`) converts raw Effect Schema instances via `Schema.toJsonSchemaDocument`. Its condition matches only raw Effect schemas (`~standard.vendor === "effect"` && `Schema.isSchema`), so registering it is strictly additive: wrapped schemas and Zod schemas flow to the same converters they use today.
- MCP tools are generated from the OpenAPI spec (`host/src/services/mcp.ts`), so they inherit whatever the OpenAPI path produces.

## Decision

1. **Contract definitions accept any Standard Schema v1.** The contract layer's schema seams are typed `StandardSchemaV1` (from `@standard-schema/spec`), never Zod-specific. No framework helper may narrow a contract-layer schema parameter to Zod. Widened in this ticket: `createAuthMiddleware`'s `orgMetaSchema` (was `z.ZodType`, now `StandardSchemaV1` — inference is unchanged for Zod inputs, because Zod v4 implements the spec and carries typed `~standard.types`).

2. **Forward contracts are authored against Standard Schema v1, in the simplest way possible; existing Zod contracts stay untouched.** Maintainer decision (2026-11-30), two clauses: (a) existing contracts keep working exactly as they are — Zod schemas pass directly with zero migration, because Zod v4 implements the spec; (b) contracts written from now on author against Standard Schema v1 directly — pass the schema bare when the implementation carries its own JSON Schema (`~standard.jsonSchema`, e.g. Zod v4, Valibot), and use the wrapped bridge of decision 3 only for Effect Schema. ~~The per-plugin `orpcSchema(...)` copies (registry, this ticket's proposals pilot) must be promoted to one framework export before the next plugin migrates — copy-paste bridges are not the simplest way.~~ Promoted (2026-12-01, #1114 residue): the bridge is the `every-plugin/schema` subpath export (`packages/every-plugin/src/schema.ts`); registry and proposals import it, and per-plugin copies are gone. Migration order (ADR 0050 §2) continues with behavior parity guarded by the registry pilot's parity-test pattern.

3. **The JSON-Schema rule: author wrapped schemas.** Effect Schema contracts must be authored as `Schema.toStandardJSONSchemaV1(Schema.toStandardSchemaV1(...))` — one value with validate + jsonSchema — so the OpenAPI path needs no converter at all. ADR 0050 §2's expectation that "the OpenAPI/MCP generation path must gain an Effect → JSON-Schema converter during the pilot" is resolved this way: the pilot made converters unnecessary, and raw-Effect-schema authoring is handled by the rule below. Where a library without Standard JSON Schema support is used, a converter must be registered or the spec silently degrades to `{}`.

4. **Converter registration follows the dependency.** `EffectSchemaToJsonSchemaConverter` is registered wherever `@orpc/experimental-effect` is already a dependency — today that is every-plugin's dev server (`packages/every-plugin/src/dev/serve.ts`), done in this ticket. Where it is not a dependency — the host, which generates the production OpenAPI spec and MCP tools — the requirement is documented here instead of adding the dependency: supporting raw Effect Schema instances in host-generated specs requires adding `@orpc/experimental-effect` to `host` and prepending the converter to the `ZodToJsonSchemaConverter` chain in `host/src/routes/api.ts` and `host/src/services/mcp.ts`. Wrapped schemas (decision 3) need none of this, which is why the dependency is not added now.

5. **better-near-auth and every-plugin Zod surfaces are plain consumers.** Their Zod usage (`configSchema` variables/secrets, the `every-plugin/errors` error maps, internal manifests) is an authoring choice inside an any-schema seam, not a migration blocker. The "until upstream moves" clause of ADR 0050 §2 is dissolved; the amendment is appended there. Error maps stay Zod-shaped — they are a separate seam from contract input/output schemas and are untouched by plugin migrations.

## Consequences

- The contract layer no longer forecloses any schema library: Zod (today's default), Effect Schema (the migration target), or any other Standard Schema v1 implementation. Per-plugin migration continues without framework work.
- The `{}` degradation remains the failure mode to guard against. Parity tests assert real spec shapes (`format`, `minimum`, `required`) so a conversion failure cannot hide (the registry pattern in `plugins/registry/src/__tests__/contract-parity.test.ts`).
- `createAuthMiddleware`'s organization-metadata parse now flows through `~standard.validate` and is async-capable. Behavior for Zod inputs is unchanged; a schema whose validation is async is now supported where the old `safeParse` path only handled sync.
- The host gains raw-Effect-schema spec support only when someone adds the dependency and converter per decision 4 — a deliberate, one-line change, not an ambient dependency.
- The migration playbook stays [Effect Schema contracts](../agents/effect-schema-contracts.md); this record owns the policy, that document owns the how.
