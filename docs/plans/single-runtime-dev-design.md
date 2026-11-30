# Single-runtime dev — design: the host becomes the only plugin runtime in `bos dev`

> **Status**: RATIFIED by the operator (2026-11-29) — **staged target**:
> step 1 ships thin static+health shells; step 2 replaces their delivery
> with host paths (the full host-serving end state). The successor
> implementation plan is [069](./069-single-runtime-dev-implementation.md).
> The decision ask and alternatives are in [The decision](#the-decision);
> the numbers and the consumer/fate table are measured against the
> 2026-11-29 tree (post-#1081, post-#1032, 8-plugin parent app).

## Why this matters (re-verified 2026-11-29)

After #1032, the host executes **every backend in-process** — api, auth, and
all plugin routers are host-mediated (`/api`, `/api/rpc/*`, MCP, SSR). The
per-plugin dev serves still run the *same* plugins a second time:
`serve.ts` self-loads each plugin with `loadPluginWithRetry`, running its
full `initialize` (DB pool + migrate-on-boot + caches) — for a surface
(direct-to-plugin RPC on the serve's own port) that the host's
`/api/rpc/{plugin}` already covers. That second runtime is pure waste:

- **Double initialize**: 9 backends (api, auth, 7 plugins) × 2 = 18
  boot initializations; DB-backed slots hold **two pools each**.
- **Process fleet (measured, 8-plugin app, warm tree): 36 processes** —
  1 CLI (session) + 1 host + 14 unit chains (`pnpm run dev` → pnpm wrapper →
  `every-plugin.mjs` bin → serve) + 9 `rspack build --watch` (7 plugins +
  api + auth) + 4 `rsbuild dev` (ui workspace + plugin-ui: ai, docs, auth)
  + ~11 pnpm wrapper processes.
- The serve's plugin runtime serves **nothing the host doesn't** — it is an
  artifact server (remoteEntry over HTTP) with a full plugin runtime
  attached.

## Measured baseline (the successor plan's acceptance bar)

From the printed timings (plan 059's surface) and the process snapshot:

| Signal | Warm boot (2026-11-29) |
|---|---|
| Bootstrap phases | shared deps 4ms · build 1.1s · total 1.3s |
| Per-service ready | plugins 1.0–2.3s · api/auth 1.4s · host 2.2s · ui 8.4s |
| Process count | **36** (see the fleet above) |
| Boot initializations | 18 (9 backends × serve + host) |
| DB pools | 2× per DB-backed backend |

(The cold-tree numbers are dominated by first builds and are not the
steady-state target; the successor plan records cold/warm pairs per boot.)

## What the dev serves actually do (the consumer/fate table)

| Serve capability | Consumer today | Fate under single-runtime |
|---|---|---|
| `remoteEntry.js` over HTTP | the host's MF load (`loadRemoteWithRetry`), incl. SSR container entries | **kept** — the shell serves the dist directory (static + health only) |
| Plugin-UI static + `rsbuild dev` (HMR) | the host's UI compose; browser HMR | **kept as-is** — the rsbuild dev server is the product (plan 062's original out-of-scope note stands) |
| The serve's own `/api/rpc` + OpenAPI | direct-to-plugin curl/tests/agents | **removed** — the host's `/api/rpc/{plugin}` covers it with identical semantics (same runtime, same router, same error map); the churn arbiter and the regression suite only exercise host surfaces |
| The serve's plugin runtime (`initialize`, siblings) | only the serve's own router | **removed** — this is the double-init elimination |
| Health/readiness endpoint | the supervisor's `awaitUnitReady` | **kept** — the shell answers the same probe shape |
| Per-plugin ports (ADR 0012) | direct access, port pinning, the lease-broker seam (#351) | **kept** — same ports, thinner process behind them |
| `rspack build --watch` (the builder) | produces the dists the host + shell serve | **kept, re-parented** — spawned directly by the supervisor (no bin/tsx chain) |

Nothing is deleted without a named replacement; the two removals (the serve
runtime and the serve-level RPC surface) both have the host surface as the
named replacement.

## The decision

**Target: thin static+health shells** — with host-serving examined as a
first-class alternative (below) and a staged path that can end there.

Each local plugin/app slot becomes one small generated server process per
port — dist static serving plus a health endpoint, no plugin runtime, no
DB, no initialize — spawned directly by the supervisor (no `pnpm`/bin/`tsx`
chain). The watch builders (`rspack build --watch`, `rsbuild dev`) keep
running per workspace, re-parented onto the supervisor.

Tradeoffs, stated:

- **Shells (recommended first step)** preserve the ADR 0012 port contract
  unchanged (same ports, same pinning), keep MF's HTTP remote loading and
  every URL shape downstream (slot resolution, UI compose wiring, SSR
  loopback), and shrink each slot's process chain from ~4 to ~2. The shell
  is one reusable implementation (~a static server + `/health`), not
  per-plugin code. Ships behind a descriptor flag with a per-slot flip.
- **Host-serving (the deeper cut — examined, staged as a possible step 2)**
  — the host serves backend dists itself at host paths and the backend
  slots' processes disappear entirely. The precedent is proven: the SSR
  loopback containers already serve plugin SSR dists through host-owned
  URLs (`containers.ts`), so a client-plane equivalent is symmetric
  infrastructure, not a new invention. It removes ~9 more processes
  (36 → ~16), deletes the backend half of the ADR 0012 port machinery in
  dev, and — the strategic prize — **makes dev topology equal production
  topology** (one host + builders), which is the end state #349 wanted and
  what retires #351 (a lease broker for serve processes that would no
  longer exist). What it costs: the backend slot URLs change shape (slot
  resolution, UI-compose wiring, the config port semantics for backend
  slots), the direct-to-plugin curl surface moves to the host, and the
  cutover is flag-sized rather than slot-sized. The UI rsbuild dev servers
  stay browser-reachable either way (HMR is the product).

The staged reading: **step 1 ships shells** (safe, per-slot flippable, no
URL churn); **step 2 replaces the shell's delivery with host paths** once
the URL plumbing is reworked — the shell abstraction (dist-at-a-URL +
health) makes step 2 a plumbing change, not an architecture change. If the
operator prefers to go straight to host-serving, the successor plan
re-orders: the URL plumbing becomes phase 1 and the shell is skipped
entirely.

## Process budget after

| | Today | After — shells (step 1) | After — host-serving (step 2) |
|---|---|---|---|
| CLI + host | 2 | 2 | 2 |
| Slot chains (10 slots × ~2.4 procs: wrapper + bin + serve) | ~24 | 10 shells (1 proc each) | 0 (host paths) |
| Watchers (9) | 9 | 9 | 9 |
| rsbuild devs (4) | 4 | 4 | 4 |
| pnpm wrappers | ~11 | 0 (direct spawn) | 0 |
| **Total** | **36** | **~25** | **~16** |

Plus the runtime win either way: **9 boot initializations → 0 on the serve
side** (the host's 9 remain), DB pools halve. Step 2's additional saving is
the 10 shell processes and the backend-port machinery; its cost is the URL
plumbing rework (slot resolution, UI-compose wiring, config port
semantics).

## The spawn-ordering constraint (new — #1087)

The phase-2 barrier is load-bearing: the host's boot SSR compose depends on
the siblings' in-memory dev builds having finished. Under shells the
constraint is unchanged — the shells bind instantly (faster than today:
no build to wait for), the builders run exactly as today, and the barrier
keeps sequencing compose-after-build. The successor plan must keep the
barrier semantics bit-for-bit; the compose gate work (#1087) composes with
this design rather than replacing it.

## Reload story (unchanged)

The host-side dev adopt (ADR 0051 + #1032) watches the built dists and
swaps the serving cells; the shells only deliver bytes, so a rebuild lands
through the same evict → purge → reload path. The supervisor-plane child
replacement becomes trivial (a dead shell respawns; no runtime state).

## Migration

1. Implement the shell (one reusable server: static dist + `/health`,
   directly spawnable), gated behind a dev descriptor flag.
2. Flip one slot (a plugin) to the shell; run the full dev regression matrix
   (dev:ssr, dev:csr, churn incl. `TestApiChurnAdopt`) — the churn arbiter
   is the money test: rebuild under shells must still adopt.
3. Flip api/auth, then default-on; retire `serve.ts`'s runtime path (the
   standalone `every-plugin dev` remains for single-plugin development,
   where the serve runtime IS the product).
4. Delete the double-init paths (`serve.ts` self-load, sibling loading) and
   the bin/tsx spawn chain.

## Risks

- The regression harness or docs hard-wired to per-plugin serve RPC —
  swept in the table (host surface is the replacement); the successor plan
  greps for stragglers as its first step.
- rsbuild dev servers assume a sibling process shape (BOS_UI_PORT
  handshake) — the folder-form UI path spawns its UI build from the parent
  plugin process; the shell must preserve that handshake or the folder-form
  slot keeps the current chain (per-slot opt-out, per 059's maintenance
  note).
- The build-train/deploy paths must not see the shell (dev sessions only —
  same gating rule as 059's NODE_ENV leg).

## Acceptance bar (for the successor plan)

- Process count ≤ 26 on the 8-plugin parent app (from 36), measured by the
  same snapshot method.
- Zero serve-side `initialize` at boot (assert via log lines: no
  `Plugin ready:` from serves; the host's remain).
- dev:ssr + dev:csr + churn (both legs) green; `bos dev` timings printed
  with per-service ready times no worse than the baseline table above.
- The ADR 0012 port contract observable: same ports, same pinning
  behavior, `bos ps` unchanged.

## Open questions (decision tickets for the successor plan)

1. Does anything in the wild curl a plugin serve's `/api` (OpenAPI) URL
   directly? (The sweep grep; if found, the shell can 302 to the host
   surface — and under host-serving the answer must exist before the port
   disappears.)
2. Folder-form UI handshake under shells (per-slot opt-out vs handshake
   preservation).
3. The lease-broker ticket #351: obsolete under host-serving, re-scoped to
   shared shells under step 1.
4. If step 2 is ratified: the exact URL shapes (`/__plugins/{key}/…` vs
   path-mounted `/api/rpc/{key}` adjacency) and whether the browser ever
   needs backend-slot URLs (today it does not — backend containers are
   host-internal).
