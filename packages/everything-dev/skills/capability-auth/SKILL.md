---
name: capability-auth
description: The `bos capability add auth` recipe — compose the auth plugin from the extends chain, verify/scaffold the public sign-in affordance, and set the auth secrets. Use when adding NEAR SIWN sign-in to a child runtime, wiring /login, or answering the auth plugin's declared secrets.
metadata:
  sources: "packages/everything-dev/src/services/capability-recipes.ts,packages/everything-dev/src/services/plugins-admin.ts,packages/everything-dev/src/services/plugin-composition.ts,bos.app.ts,plugins/auth/ui/src/routes/_public/login.tsx,ui/src/components/layout/user-nav.tsx"
---

# Capability recipe: auth

`bos capability add auth` wraps everything adding sign-in needs (ADR 0058): compose,
affordance, secrets, and the skill to read next. Zero prompts — flags and config
decide, so agents run it unattended. Idempotent: re-run reports what is already in
place and changes nothing (exit 0).

## The command

```bash
bos capability add auth          # positional kind; --json for machine output
```

What it does, in order:

1. **Compose** — resolves the parent's `app.auth` entry through the extends chain
   (nearest declaration wins) and writes it into the child's authored config
   (`app.auth` — auth is the only app-level plugin, ADR 0057). Types regenerate.
   The composition delta prints as
   `plugin.added key=auth scope=app mounts=… secrets=… ref=…`.
2. **Affordance** — checks the authored public chrome (`ui/src/components/layout/*`,
   `ui/src/routes/_public.tsx`) for a sign-in affordance (a `pluginPath("/login")`
   link or the `public-header-signin` test id). Present → reported, nothing written.
   Missing → scaffolds `sign-in-button.tsx` into the child's
   `ui/src/components/layout/` (session-aware:
   renders only while signed out) and mounts it in `_public.tsx`. The composed
   auth ui claims the **authenticated mount** too (settings, orgs, admin routes) —
   if the child stripped `_authenticated` (the simple starter does), the recipe
   scaffolds the minimal `ui/src/routes/_authenticated.tsx` gate
   (`requireSession` + `<Outlet />`); the composition gate otherwise refuses to
   generate artifacts with `mount "authenticated" is not declared by any source`.
   Authored surface only — framework-owned files are never touched.
3. **Secrets** — prints the composed entry's declared secrets (`AUTH_DATABASE_URL`
   first) plus social-provider client-ID variables for every provider the entry's
   `variables.socialProviders` declares.

Machine line: `capability.added kind=auth affordance=present|scaffolded mounts=… secrets=… env=… skill=everything-dev#capability-auth` (or `capability.unchanged … reason=already-in-place`).

## Where /login actually comes from

The core ui never claims `/login`. When `app.auth` composes with its `ui` descriptor
(`auth-ui`), the auth plugin's own route tree serves `/login`
(`plugins/auth/ui/src/routes/_public/login.tsx` in the parent workspace) — mounted
into the composed runtime. A simple child keeps `_public.tsx` (init strips only
`_authenticated/**` and `_admin/**`), so the scaffolded chrome's `UserNav` already
renders a sign-in link to it. If auth is not composed, `/login` 404s by design —
the affordance link is valid only while the owning plugin composes in.

## Secrets and social providers

| name | where | notes |
|---|---|---|
| `AUTH_DATABASE_URL` | `.env` (dev), deploy vault (`bos secrets set`, prod) | the auth plugin's own database; falls back per ADR 0044 rules |
| `BETTER_AUTH_SECRET` | same | session encryption |
| `GITHUB_CLIENT_SECRET` / `GOOGLE_CLIENT_SECRET` | same | only when the entry declares that provider |
| `GITHUB_CLIENT_ID` / `GOOGLE_CLIENT_ID` | authored config `variables.socialProviders.<provider>.clientId` (or `.env` in dev) | public — client IDs are config, not secrets |

Social sign-in stays disabled until both halves of a provider are set; the boot
warnings name the missing half per provider.

## When it fails

| word | do |
|---|---|
| `plugin 'auth' is not declared by this config or any runtime in its extends chain` | the parent slimmed auth away (a child of a slimmed parent composes none). Compose it upstream, or add an explicit entry by hand / `bos plugin add auth --source <ref>`, then re-run the recipe |
| `cannot compose 'auth' from …` | the chain entry carries deployed pipeline state with no `bos://` runtime to target — hand-write the entry against the parent's published ref |
| `mount "authenticated" is not declared by any source` at artifact generation | the child's ui stripped the `_authenticated` mount while the composed auth ui claims it — re-run the recipe (it scaffolds the gate) or add `ui/src/routes/_authenticated.tsx` |
| `/login` reachable but sign-in errors | check the boot warnings for missing OAuth halves and `AUTH_DATABASE_URL` |

## Read next

- `everything-dev#api-and-auth` — the auth plugin's server surface, middleware, session handling
- `everything-dev#ui-integration` — the `@/app` surface (`useSession`, `pluginPath`) the affordance imports
- `everything-dev#extends-config` — how the chain resolution picked the entry
