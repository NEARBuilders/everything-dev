# Middleware Reference

## Available Middlewares

| Middleware | Narrows |
|---|---|
| `requireAuth` | `userId: string`, `user: RequestAuthUser` |
| `requireAuthOrApiKey` | gate only — allows session or API key auth, no narrowing |
| `requireRole("admin")` | `userId`, `user` |
| `requireOrganization` | `userId`, `user`, `organization.activeOrganizationId: string` |
| `requireOrgRole("owner")` | all of above + `organization.member` non-null with `id`, `role` |
| `requireApiKey` | `apiKey: ApiKeyContext` |

No middleware inspects the organization's `status` — approval is application
policy, not auth infrastructure. The auth plugin creates organizations as
`active` and never sets a non-active status. Apps that want an approval
workflow implement it themselves: org metadata for state, their own
middleware, and their own admin surface.

## Org Metadata Validation

Pass an optional Zod schema to `createAuthMiddleware` for runtime validation:

```ts
import { z } from "zod";

const orgMetaSchema = z.object({ plan: z.enum(["free", "pro"]), seats: z.number() });
const { requireOrganization } = createAuthMiddleware(builder, { orgMetaSchema });
```

When a schema is provided, `requireOrganization` and `requireOrgRole` call `schema.safeParse()` on the org metadata. On parse failure, throws `INTERNAL_SERVER_ERROR` (data integrity issue). When no schema is passed, metadata stays `Record<string, unknown>` with no validation.

## Typed Org Context Helpers

```ts
import type { OrgAuthenticatedContext } from "./lib/auth";

type MyOrgMeta = { plan: "free" | "pro"; seats: number };

const ctx = context as OrgAuthenticatedContext<MyOrgMeta>;
ctx.organization.organization?.metadata?.plan;
```

Also available: `OrgMemberAuthenticatedContext<TMeta>` (guarantees `organization.member` is non-null).

## `requirePermission(resource, action)`

Gates a route on the caller's **effective permissions** — the map the auth plugin's
`getContext` returns (session principals: the active organization's role grants;
API-key principals: the key's declared permissions; anonymous: null, denied).

```ts no-check
const { requirePermission } = createAuthMiddleware(builder);

builder.createProposal
  .use(requireAuth)
  .use(requirePermission("proposal", "create"))
  .handler(...);
```

Fails `FORBIDDEN` with `data: { requiredPermissions: ["proposal:create"] }` when the
map lacks the grant.

**Team scope.** `getContext`'s `organization.teams` entries carry a per-team
`permissions` map (the caller's `team_member.role` grants unioned per team). Pass a
team resolver to gate on the team resolved from the route input:

```ts no-check
builder.updateTeamTask
  .use(requireAuth)
  .use(requirePermission("team", "update", { scope: "team", teamId: (input) => input.teamId }))
  .handler(...);
```

The check reads the caller's grants for that specific team; a team they are not a
member of (or one lacking the grant) is denied. Scope boundary (ADR 0028): the middleware can only see the
request context, so it gates *active-organization* permissions; checks against an
*explicit* organization id from route input (or data-masking checks) stay
service-side via Better Auth `hasPermission`, which evaluates the same
config-declared roles. The permission surface itself is config-declared in the auth
plugin's `siwn.permissions` — the plugin ships no defaults (see
`docs/adr/0028-config-declared-permissions.md`).
