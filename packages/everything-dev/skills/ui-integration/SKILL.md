---
name: ui-integration
description: Route creation, API client usage, auth client, SSR hydration, sidebar system, and the @/app module surface. Use when adding new UI routes, fetching data from the API, implementing auth flows, or customizing sidebar navigation.
metadata:
  sources: "ui/src/app.ts,ui/src/lib/api.ts,ui/src/lib/auth.ts,ui/src/router.tsx,ui/src/routes/__root.tsx,ui/src/routes/_authenticated.tsx"
---

# UI Integration

## File-based Routing

Routes are defined as files in `ui/src/routes/`. TanStack Router auto-generates the route tree.

### Route File Convention

```
ui/src/routes/
├── __root.tsx                     # Document/root boundary (HTML shell, head, scripts)
├── index.tsx                      # /
├── _public.tsx                    # Public mount layout (no gate)
├── _public/
│   ├── index.tsx                  # / (landing)
│   ├── about.tsx                  # /about
│   └── $accountId.tsx             # /:accountId
├── _authenticated.tsx             # Mount + session gate (redirects to /login)
├── _authenticated/
│   ├── deploys.tsx                # /deploys
│   ├── _dashboard.tsx             # Nested local layout (extra gate, local shell only)
│   └── _dashboard/
│       └── dashboard/
│           └── index.tsx          # /dashboard
└── _admin.tsx                     # Mount + admin role gate
    └── _admin/ …                  # Platform administration pages
```

- `__root.tsx` is the document/root boundary — it renders the persistent host
  surface, not a per-app shell.
- `_public.tsx`, `_authenticated.tsx`, and `_admin.tsx` are the mount layouts: each
  is a pathless layout that carries a gate and nothing else (ADR 0008). Nesting a
  file under the matching directory inherits that gate.
- Nested layouts such as `_dashboard.tsx` may add a local layout for a group of
  pages; they do not introduce global layout.
- Regular files become path segments (e.g., `ui/src/routes/_public/about.tsx` →
  `/about`); directories create nested paths.
- Composed plugins contribute routes into the same mounts — the auth plugin's UI
  owns `_public/login`, so every composed app gets `/login` without core source.

### Basic Route

```tsx expect-error="TS2345"
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/about")({
  component: AboutPage,
});

function AboutPage() {
  return <div>About</div>;
}
```

### Route with Loader

```tsx expect-error="TS2345"
import { createFileRoute } from "@tanstack/react-router";
import { useApiClient } from "@/app";

export const Route = createFileRoute("/projects/$id")({
  loader: async ({ context, params }) => {
    const { apiClient } = context;
    const project = await apiClient.projects.getProject({ id: params.id });
    return { project };
  },
  component: ProjectPage,
});

function ProjectPage() {
  const { project } = Route.useLoaderData();
  return <div>{project.name}</div>;
}
```

### Route with Head/Sidebar Metadata

```tsx
export const Route = createFileRoute("/_authenticated/settings")({
  component: SettingsPage,
  head: () => ({
    meta: [{ title: "Settings" }],
  }),
});
```

## The `@/app` Module Surface

`ui/src/app.ts` exports everything UI route code needs:

```ts
// Runtime config helpers
import { getRuntimeConfig, getAccount, getAppName, getActiveRuntime, getRepository, getCspNonce } from "@/app";

// API client
import { createApiClient, useApiClient, useOrpc, type ApiClient } from "@/app";

// Auth client
import { authClient, authClientFromContext, createAuthClient, useAuthClient, sessionQueryOptions, useRelayHistory, type AuthClient, type SessionData } from "@/app";

// Types
import type { ClientRuntimeConfig, RouterContext, CreateRouterOptions, RenderOptions } from "@/app";
```

### Runtime Helpers

```ts
const config = getRuntimeConfig();           // Full window.__RUNTIME_CONFIG__
const account = getAccount(config);           // NEAR account
const appName = getAppName(config);           // Title or account
const activeRuntime = getActiveRuntime(config); // { accountId, gatewayId, title }
const repo = getRepository(config);           // Repository URL
const nonce = getCspNonce();                  // CSP nonce for inline scripts
```

These are SSR-safe — they accept an optional `RuntimeConfigInput` to work with config from loader data.

## API Client

### Creation

The client is created once in the client bootstrap and stored in the Router context:

```ts
const apiClient = createApiClient({
  hostUrl: runtimeConfig.hostUrl,
  rpcBase: runtimeConfig.rpcBase,   // "/api/rpc"
});
```

It uses `RPCLink` with `credentials: "include"` and a global error interceptor that shows a toast on network failures.

### In Route Components

```ts no-check
import { useApiClient, useOrpc } from "@/app";

function Component() {
  // Direct usage
  const apiClient = useApiClient();
  const { data } = await apiClient.registry.listRegistryApps({ limit: 24 });

  // With TanStack Query utils (caching, refetch, mutations)
  const orpc = useOrpc();
  const { data, isLoading } = orpc.registry.listRegistryApps.useQuery({ limit: 24 });
  const mutation = orpc.registry.listRegistryApps.useMutation();

  // In route loaders (from context, no hooks):
  const { apiClient } = context;
  const result = await apiClient.ping();
}
```

### Typed API Calls

Every procedure from every plugin is available on `apiClient` with full TypeScript types:

```ts
apiClient.ping()                                          // → { status, timestamp }
apiClient.registry.listRegistryApps({ limit: 24 })         // → { apps, meta }
apiClient.projects.getProject({ id: "proj_123" })         // → Project
apiClient.authHealth()                                     // → { status, emailConfigured, ... }
```

The types come from the auto-generated `api-types.gen.ts`, which merges every plugin's contract into a single `ApiContract` type.

### Error Handling

Network/fetch errors are automatically caught by the `RPCLink` interceptor and shown as a toast ("Unable to connect to API" — The API is currently unavailable). Procedure-level errors (like `UNAUTHORIZED`, `NOT_FOUND`) are thrown as `ORPCError` instances and should be caught inline:

```ts
try {
  await apiClient.authHealth();
} catch (error) {
  if (error instanceof ORPCError && error.code === "UNAUTHORIZED") {
    // Handle specific error by code
  }
}
```

Branch on `error.code`, never on `error.message` — oRPC v2 does not transport undefined-error messages, so copy is not reliable across client and server.

### Query Options Seam

Query options are built only in `ui/src/lib/queries/*` modules — one per domain,
keys on a domain query-keys object (ADR 0050):

```ts
// ui/src/lib/queries/projects.ts
import { queryOptions } from "@tanstack/react-query";
import type { ApiClient } from "@/app";

export const projectQueryKeys = {
  list: ["projects-list"] as const,
};

export function projectsListQueryOptions(apiClient: ApiClient) {
  return queryOptions({
    queryKey: projectQueryKeys.list,
    queryFn: () => apiClient.projects.listProjects(),
    staleTime: 30 * 1000,
  });
}
```

Routes and components consume the factories — never inline `useQuery({...})`
literals:

```ts
const { data } = useQuery(projectsListQueryOptions(apiClient));
```

One-off `useMutation` calls may stay inline; shared ones get factories beside
their queries. `useOrpc()` remains the ergonomic for quick one-off cached reads.

## Auth Client

### Creation

The auth client has exactly one canonical instance — `authClient()` from `@/app` (`everything-dev/ui/auth`, a page singleton). The framework's router mint puts that instance on the router context (request-scoped on the server), and apps read the derived client — never `createAuthClient` directly:

```ts
const authClient = useAuthClient();
```

Configured with Better-Auth plugins: SIWN (NEAR), passkey, organization, admin, API key, anonymous, phone.

### In Route Components

```ts
import { useAuthClient, sessionQueryOptions } from "@/app";

async function LoginPage() {
  const authClient = useAuthClient();

  // Sign in with email
  await authClient.signIn.email({ email, password });

  // Sign in with NEAR (SIWN)
  await authClient.signIn.siwn({ networkId: "mainnet" });

  // Sign out
  await authClient.signOut();

  // Organization switching
  await authClient.organization.setActive({ organizationId: "org_123" });
}
```

### Session Query Pattern

Use `sessionQueryOptions()` for standardized session fetching with TanStack Query:

```ts
// In a route loader:
const session = await queryClient.ensureQueryData(sessionQueryOptions(authClient, context.session));
```

```ts
// In a component:
const { data: session } = useQuery(sessionQueryOptions(authClient));
```

Returns `SessionData` with `user`, `session`, and typed auth context.

## Auth Route Guard

The `_authenticated.tsx` mount protects routes that require a session. The guard
logic lives in the framework's `requireSession` / `requireAdmin`, re-exported from
`@/app`:

```ts expect-error="TS2345"
import { createFileRoute, Outlet } from "@tanstack/react-router";
import { requireSession } from "@/app";

export const Route = createFileRoute("/_authenticated")({
  beforeLoad: requireSession,
  component: AuthenticatedLayout,
});
```

`requireSession` fetches the session through the query cache, redirects
unauthenticated visitors to `/login?redirect=<current-path>`, redirects banned users
to `/login#banned`, and returns `{ auth, session }` so downstream context is typed.
`requireAdmin` wraps it and additionally redirects non-admins.

Nest routes under `_authenticated/` to inherit this guard; the `_admin.tsx` mount
applies the admin role check the same way.

## Sidebar System

The navigation manifest is **composed**, not hand-edited. A route declares its own
sidebar entry through `staticData.nav`, and the build derives the nav manifest from
every composed route's declaration — a plugin's pages appear in the sidebar only
when that plugin is actually composed:

```tsx
export const Route = createFileRoute("/_authenticated/chat")({
  staticData: {
    nav: {
      label: "AI Chat",
      icon: "sparkles",
      group: "main",
      order: 100,
    },
  },
  component: ChatPage,
});
```

Declaration fields: `label` (required), `icon` (a string name the shell maps to a
Phosphor icon), `group`, `order`, `to` (override the link target), and `hidden`
(expose the page but omit it from the sidebar). Entries are sorted by group, then
`order`, then label.

The core UI merges the composed plugin nav with its own shell routes
(`useShellNav`) and renders the result in the sidebar; there is no central
`NAV_ITEMS` array to append to. Role filtering stays in the shell — a route does
not declare roles in its nav entry.

Icons use **Phosphor** (`@phosphor-icons/react`) — component code imports the icon
component directly (`import { CubeIcon } from "@phosphor-icons/react"`), while a
nav declaration names it as a string (`icon: "cube"`).

### Capability exports and the core UI provider

- Plugin UIs import generic primitives (Button, Card, Input, ...) from the
  generated typed facade **`@/ui`**: `bos types gen` emits `src/ui.gen.ts` and
  maps the tsconfig alias; components resolve the active provider through the
  runtime compose payload. The SSR document renders real markup — the compose
  session resolves the components expose server-side — and the client hydrates
  the same components once the browser expose lands. The expose ships shadcn
  primitives only; app-flavored components (ConfirmDialog, Markdown, page
  furniture) stay source-owned. Hooks and helpers ride `loadComponents()`.
- Source ownership is the customization path: copy the reference implementation
  from the provider's `components/ui/` (or `bos import` it) and restyle against
  the shared semantic tokens plus `data-slot`/state classes (ADR 0059). Never
  hand-write `loadRemote` or a build-time remote URL.
- `bos.app.ts`'s `ui` slot selects the active provider: a child that omits `ui`
  inherits its parent's; a child that declares `ui: UI({ path: "ui" })` replaces
  it and must satisfy the capability exports (`bos mf check` verifies). `@/ui`
  resolves the replacement without consumer changes.

## SSR Architecture

The ui surface splits by ownership (ADR 0023): the app owns `router.tsx` (the
router factory — notFound/pending/error components and query timings) and
`app.ts`; the mechanical bootstrap files are generated `.gen` stubs
(`entry.gen.ts`, `hydrate.gen.tsx`, `router.server.gen.tsx`, `compose.gen.ts`,
`globals.gen.ts`), gitignored and regenerated by `bos dev`/`build`/`typecheck`
from the installed framework version. Never edit the generated files.

### Router Customization (`router.tsx` — yours)

The hydrated client router AND each SSR request's router mint through the
app's authored factory, so router policy is set in one place:

```tsx
// ui/src/router.tsx
export function createRouter(opts: CreateRouterOptions) {
  return createCoreRouter<ApiClient, SessionData, typeof routeTree>({
    ...opts,
    defaultRouteTree: routeTree,
    // notFoundComponent, errorComponent, scrollRestoration, …
  });
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: 5 * 60 * 1000, gcTime: 30 * 60 * 1000 } },
  });
}
```

Default components: set `defaultErrorComponent` / `defaultPendingComponent` /
`defaultNotFoundComponent` inside `createRouter` after the `...opts` spread —
your values win, and both client and SSR pick them up (SSR parity).

### App Overrides (`app.ts` — yours)

The generated stubs read two override exports from `app.ts` — customize the
values there, never in the stubs:

```ts
// ui/src/app.ts
import type { ApiConnectionErrorCopy } from "everything-dev/ui/api";
import type { LocaleOptions } from "everything-dev/ui/i18n";
import { APP_LOCALES, APP_LOCALE_COOKIE, DEFAULT_APP_LOCALE, type AppLocale } from "./i18n/catalogs";

export const appLocale: LocaleOptions<AppLocale> = {
  locales: APP_LOCALES,
  defaultLocale: DEFAULT_APP_LOCALE,
  cookieName: APP_LOCALE_COOKIE,
};

export const apiConnectionError: ApiConnectionErrorCopy = () => ({
  title: "…",
  description: "…",
});
```

`appLocale` feeds SSR locale negotiation (cookie + Accept-Language);
`apiConnectionError` is the localized API connection-failure toast copy.

### Client Bootstrap (`hydrate.gen.tsx` — generated)

1. Reads `window.__RUNTIME_CONFIG__`
2. Composes the route tree from the compose payload (core + plugin manifests)
3. Mints the router and query client through the app's `router.tsx` factories
4. Hydrates React DOM into the HTML shell

### Server-Side (`router.server.gen.tsx` — generated)

1. Creates request-scoped routers through the same app factory (SSR parity)
2. Creates per-request `apiClient` and `authClient`
3. Renders to stream via TanStack Router SSR's `createRequestHandler`
4. Host calls `loadRouterModule()` to dynamically load the SSR bundle

### Route Loading for SSR

Loaders run on both server and client. Use `loader` for data needed at render time, `beforeLoad` for auth checks and redirects:

```ts
export const Route = createFileRoute("/projects")({
  beforeLoad: async ({ context }) => {
    // Runs on server and client — good for auth
  },
  loader: async ({ context }) => {
    // Runs on server and client — good for data fetching
    const { apiClient } = context;
    return await apiClient.projects.listProjects();
  },
  component: ProjectsPage,
});
```

The context type is `BaseRouterContextWithApi<ApiClient, SessionData>` plus `apiClient: ApiClient` and `authClient: AuthClient`.

## Component Patterns

### Semantic Tailwind Classes

Use theme-aware classes — never hardcoded colors:

```tsx no-check
<div className="bg-background text-foreground">      // ✅ correct
<div className="bg-blue-600 text-white">                 // ❌ wrong
<div className="text-muted-foreground">                  // ✅ muted text
<div className="bg-card border border-border">            // ✅ card surface
```

### SSR-Safe Rendering

For values that only exist on the client:

```tsx
import { useClientValue } from "@/hooks";

function Component() {
  const appName = useClientValue(() => getAppName(), "app");
  return <h1>{appName}</h1>;
}
```

### Component Location

- Shared UI components: `ui/src/components/ui/` — semantic, reusable primitives
- Feature components: colocated with the route that uses them
- Exports from `ui/src/components/index.ts` for shared components

## The tasks you will actually be given

**"Add a page that lists data."** File under `ui/src/routes/` (nest under `_authenticated/` to inherit the guard) → `loader` calls `apiClient.<plugin>.<proc>(...)` from context → component reads `Route.useLoaderData()` → declare the sidebar entry through `staticData.nav` on the route.

**"Add an auth-only page."** Nest under `_authenticated/` — the mount's `beforeLoad` (`requireSession`) already redirects to `/login?redirect=<path>` and returns `{ auth, session }` to type the context downstream.

**"Link to another plugin's route."** Plain TanStack Router — `to="/settings"`, `to="/orgs/invites/$id" params={{ id }}` — the composed plugin paths are part of the route-tree types (`bos types gen` widens them from the manifests; ADR 0010 decision 5). Valid while the owning plugin is composed; core-only fallbacks 404. Runtime-dynamic strings (content URLs, tenant overrides) pass as plain `string`; a literal not in the union is a type error.

**"Call the API in a component."** `const apiClient = useApiClient()` for one-shot calls; for cached reads, build options in `ui/src/lib/queries/<domain>.ts` and consume the factory (see Query Options Seam); `const orpc = useOrpc()` for quick one-off cached reads.

## What comes back when it fails

| word | do |
|---|---|
| `ORPCError` with `code: "UNAUTHORIZED"` in the browser | the session middleware resolved nulls — check `authClient.getSession()`; if the guard should have caught it, verify the route actually nests under `_authenticated/` |
| `Route.` or `apiClient.<plugin>` has no types | generated types are stale — `pnpm run typecheck` (regenerates `api-types.gen.ts`) or restart `bos dev` |
| `TimeoutError` on `page.waitForURL` after a `<Link>` click (browser tests) | client-side nav never fires `load` — pass `{ waitUntil: "commit" }` |
| client-only value crashes SSR | wrap it: `useClientValue(() => getAppName(), "app")` from `@/hooks` |
| edits to `*.gen.*` files keep vanishing | they are generated stubs — change the source (`router.tsx`, `app.ts`, the contracts) instead |
