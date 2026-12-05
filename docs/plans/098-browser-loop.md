# Plan 098: The loop closes — browser failures reach `bos dev`; dev-plane singleton coherence (#1346, #1347)

> **Executor instructions**: Follow this plan step by step. The reproduction step
> (098-A Step 1) is load-bearing: if the crash does not reproduce, do part B only and
> report. STOP conditions at the bottom. Update the `docs/plans/README.md` status row
> when done unless your dispatcher maintains the index.
>
> **Drift check (run first)**: `git diff --stat a3d35ae7..HEAD -- host/src/routes/ host/src/services/composition-events.ts host/src/services/html.ts host/src/services/ssr-render.ts packages/everything-dev/src/services/dev/session.ts packages/every-plugin/src/shared-deps-spec.ts`
> On mismatch with the excerpts below, STOP.

## Status

- **Priority**: P2 (A: P1 if the #1346 repro confirms — it is the same child shape as #1345)
- **Effort**: L
- **Risk**: MED
- **Depends on**: 095 (same child shape; land the SSR fix first so repro noise is gone)
- **Category**: bug / dx
- **Planned at**: commit `a3d35ae7`, 2026-12-04
- **Issues**: https://github.com/everything-project/everything-dev/issues/1346, https://github.com/everything-project/everything-dev/issues/1347

## Why this matters

An app whose API answers every RPC correctly died in the browser on first visit
(`dispatcher.getOwner is not a function`) — and nothing reached the dev session:
`bos dev` stayed green while the user-visible page was broken. Two gaps, one fix
philosophy:

- **Part A (#1346)**: the dev compose must refuse to serve a page it can tell will
  break — a locally-built plugin UI whose shared-singleton versions disagree with the
  serving core UI is the suspected two-copies-of-React mechanism. Production already
  gates this (`SharedSingletonSkewError`, `bos mf check`); dev must have parity.
- **Part B (#1347)**: when a browser failure still happens, it must surface where the
  developer/agent is looking — `bos dev` — within seconds. The host already runs a
  browser→? channel; today it is one-way (host→browser SSE).

## Current state

- **The SSE bus exists (host→browser only)**: `host/src/routes/composition-events.ts:8-44`
  — `GET /composition-events` (hono `streamSSE`, replay + subscribe + 15s heartbeat),
  backed by `host/src/services/composition-events.ts`, consumed by
  `ui/src/components/devtools/composition-events-panel.tsx:49-55`
  (`new EventSource("/composition-events")`). **No POST route accepts client errors
  anywhere in `host/src/routes/`** (api.ts, composition-events.ts, edge.ts,
  health.ts, html.ts, ssr.ts); no `window.onerror` wiring exists in `ui/src`.
- **The dev session has a log pipeline** ready to receive diagnostics:
  `packages/everything-dev/src/services/dev/session.ts:243-261` (display/file/export
  sinks), rendered by `services/dev/render.ts` / `cli/render/dev-render.ts`.
- **Shared-singleton machinery**: `packages/every-plugin/src/shared-deps-spec.ts` —
  `UI_SHARED_DEPS` (:99-131), `createUiSharedDeps({ workspaceRoot })` (:404-425)
  resolves the version set a UI workspace was built against; the rspack/rsbuild
  config factories embed it. Production gate: `SharedSingletonSkewError` (host) +
  `bos mf check` UI gate; bundle version manifests record embedded singleton
  versions. **No dev-plane comparison exists.**
- **The #1346 crash**: client-side only, invisible to server logs; page dead on a
  local folder-form plugin UI route when the core UI is the base's remote. Reporter
  hypothesis (unconfirmed): two React copies meeting in one page — the plugin's local
  build embedding its own singleton set while the remote core UI negotiates another.
  Repro shape: base remotes for host/api/auth/ui; one local plugin with a folder-form
  UI route under `_authenticated`; sign in; open the plugin route.
- **Headless route-check**: none exists. The parent repo has a playwright harness
  (`tests/regression/browser/`, 29 specs) but it is test-only, not a bos command;
  child-repo CI browser regression is issue #368.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Host tests | `pnpm --filter host test` | all pass |
| Framework suites | `pnpm run test:framework` | all pass |

## Scope

**In scope**:
- Part A: `packages/everything-dev/src/services/dev/` (singleton coherence check at
  compose/boot), `packages/every-plugin/src/shared-deps-spec.ts` (only if a helper is
  missing)
- Part B: `host/src/routes/` (new dev-gated POST route),
  `host/src/services/composition-events.ts` (new event kind),
  `host/src/services/html.ts` + `host/src/services/ssr-render.ts` (injection),
  `packages/everything-dev/src/services/dev/session.ts` (SSE subscriber + rendering)
- Tests beside each

**Out of scope**:
- The production skew gate and `bos mf check` (correct; do not touch).
- The devtools event-client npm pattern (`@tanstack/devtools-event-client`) — the
  in-repo SSE bus is the right transport here; do not add a dependency.
- The full headless route-check command if the error channel proves sufficient for
  launch (Phase B-2 below is separately gated).

## Git workflow

- Branch: `agent/098-browser-loop`
- Conventional commits per step; parts A and B are separable PRs.

## Steps

### Part A — dev-plane singleton coherence (#1346)

### Step A1: Reproduce and pin the mechanism

Build the #1346 repro (child extending the base; local folder-form plugin UI under
`_authenticated`; `bos dev --ssr --no-interactive`; sign in; open `/counter`). Open
the browser devtools: confirm the exact error, and check
`window.React`/bundle sources for two React copies (compare the plugin UI bundle's
react import resolution vs the core UI's). Record: which package versions each side
embedded (the plugin's local `createUiSharedDeps` set vs the remote core UI's).

**Verify**: reproduction notes + the exact singleton disagreement identified, or
"mechanism is NOT singleton skew" (then STOP for part A and report — part B still
proceeds).

### Step A2: The dev coherence gate

At dev compose/boot (where the session builds plugin UI entries), compare each local
UI workspace's resolved singleton set (`createUiSharedDeps({ workspaceRoot })` — it
already returns the resolved versions) against the serving core UI's singleton set
(the remote core UI's versions are in the resolved composition/bundle manifest; if
not reachable at dev time, compare against the host's pre-registration set). On
mismatch of any singleton: fail the compose loud — name the package, both versions,
and the fix (`align the plugin's <pkg> version with the catalog: pnpm --filter
<plugin> add <pkg>@<version>`). Do not serve a page destined to crash.

**Verify**: unit test: mismatched react versions between a fixture plugin workspace
and a fixture serving set → compose fails with the named package + versions; matched
→ passes.

### Part B — the error-report channel (#1347)

### Step B1: A dev-gated POST route feeding the existing bus

Extend `host/src/services/composition-events.ts` with a second event kind
(`dev-error`) alongside the existing composition events (same bus, same replay
buffer, same SSE endpoint — one channel, two consumers; do not create a parallel
endpoint). Add `POST /__bos/dev-errors` in `host/src/routes/`: accepts
`{ url, message, stack?, source: "error"|"unhandledrejection"|"console", count? }`,
validates with a small zod schema, and publishes a `dev-error` event. Gate: the
route 404s unless the host runs with the dev flag (the host descriptor already
carries dev-mode env; add `BOS_DEV_ERROR_INGEST=1` stamped next to
`BOS_DEV_SSR_INTENT` at `packages/everything-dev/src/services/dev/service-descriptor.ts:215`).

**Verify**: host unit test: with the flag, POST → event appears on the SSE stream
(replay includes it); without the flag → 404.

### Step B2: Browser-side injection

In the host's html shell (cover BOTH the SSR path, `host/src/services/ssr-render.ts`,
and the CSR shell, `host/src/services/html.ts`): when the dev flag is set, inject a
small inline script (~30 lines, no dependency) that registers `window.onerror`,
`unhandledrejection`, and a patched `console.error`, batching and POSTing to
`/__bos/dev-errors` (with a simple dedupe counter per message; never POST more than
~1/sec per message). Payloads carry the page URL and message; truncate stacks to
~2KB.

**Verify**: host test rendering the shell with the flag → script present; without →
absent. Manual check in the repro: the crash POSTs within seconds.

### Step B3: `bos dev` subscribes and renders

In `packages/everything-dev/src/services/dev/session.ts`: when the host unit is
local, open an SSE subscription to the host's `/composition-events` from the dev
session (plain `http` GET with stream parsing — Node side, no browser API), filter
`dev-error` events, and render each into the existing log pipeline with the unit
label, e.g. `[browser] /counter: TypeError: dispatcher.getOwner is not a function`.
Reconnect on heartbeat timeout like any SSE consumer; cap the rendered backlog.

**Verify**: dev-session unit test with a stub host SSE stream → dev-error lines
render; connection drop → reconnect without session failure.

### Step B4 (separately gated, may defer): headless route check

A `bos check --routes` that boots the app headlessly and loads each local route,
failing non-zero naming the route + console error. **Only proceed if** the parent
repo's playwright harness can be invoked from the CLI without new heavy deps in
child repos (child-repo CI browser regression is #368's lane — coordinate rather than
duplicate). If the channel makes this unnecessary for launch, record the deferral in
the README instead of building it.

**Verify** (if built): `bos check --routes` on the repro fails naming `/counter`;
on a healthy app exits 0.

## Test plan

- A2 coherence tests; B1 route tests; B2 injection tests; B3 subscriber tests as above.
- Pattern: host tests follow `pnpm --filter host test` conventions; dev-session tests
  follow `packages/everything-dev/tests/unit/dev-session-processes.test.ts`.

## Done criteria

- [ ] Part A: the #1346 repro compose fails loud naming the singleton disagreement
      (or part A closed as not-a-skew with recorded evidence)
- [ ] Part B: on the repro (with the gate deliberately bypassed or after fixing A),
      `bos dev` prints the browser failure within seconds of it happening (manual
      verification recorded in the PR body)
- [ ] Production paths untouched: no `dev-error` route or injection without the dev
      flag (test)
- [ ] `pnpm run typecheck` / `lint` / `--filter host test` / `test:framework` green
- [ ] README row updated

## STOP conditions

- Part A's mechanism is not singleton skew (different root cause) — report the actual
  mechanism; do not land a coherence gate that wouldn't have caught it (the gate is
  still worth having, but the crash fix is a different change).
- The compose plane cannot access the serving singleton set at dev time (no manifest,
  no host pre-registration reachable) — report where you looked; do not add network
  fetches to npm for version lists.
- The injection script cannot cover the CSR-shell path for remote core UIs (the shell
  is served by the remote, not the host) — report; the fallback is documenting that
  remote-ui CSR pages need the remote to adopt the script (a versioned remote
  concern).
- The SSE subscriber destabilizes the dev session (reconnect loops) — report; do not
  ship a channel that can crash the supervisor.

## Maintenance notes

- Reviewers should scrutinize: payload hygiene (the endpoint is dev-only and
  local-loopback, but validate + truncate strictly — browser-supplied strings are
  untrusted input even in dev).
- The `dev-error` event kind is the precedent for other browser→dev signals
  (hydration warnings, route-transition failures); keep the schema minimal and
  versioned-by-addition.
- If #368 (child CI browser regression) lands later, `bos check --routes` should
  reuse its harness, not this plan's.
