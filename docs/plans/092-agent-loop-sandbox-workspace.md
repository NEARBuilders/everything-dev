# Plan 092: The sandbox workspace — sessions that run `bos init` (design-first)

> **Executor instructions**: this is the leg-3 design for plan 091's verdict.
> The deliverable is the provider seam + a Docker-provider implementation with
> a measured init→compose→publish turn in CI — NOT remote-provider adoption,
> NOT lease pricing, NOT production gating. Honor the STOP conditions and the
> verdict rubric; update this plan's status row in `docs/plans/README.md`.

## Status

- **Priority**: P1
- **Effort**: L
- **Risk**: MED (server-side command execution — the security surface is the design)
- **Depends on**: [plan 091](./091-alchemy-ai-agent-loop.md) (the substrate — merged first; this plan is stacked on its PR), [plan 080](./080-tenant-loop.md) (the loop this completes), [ADR 0064](../adr/0064-nears-role-authority-attestation.md) (credential scope), plan 032 lineage (the lease model, via ADR 0035 §5)
- **Category**: direction (design + one provider implementation)
- **Planned at**: 2026-12-03, branch `feat/agent-loop-sandbox` (stacked)

## Why this matters

The agent-loop substrate's sessions operate existing runtimes: the tool
surface is the runtime's MCP API — deploy stages, map domains, rotate
secrets. Two legs of the tenant loop (plan 080) are **local-workspace
operations** no API exposes today: `bos init` scaffolds a repo on disk, and
compose means editing `bos.app.ts`. A hosted session therefore cannot author
a brand-new app — the one-prompt north star stops at "operate".

This leg gives sessions a **workspace**: a filesystem the session's tools
operate in, provisioned per session and released with it. With a workspace,
the loop's local legs become session tools (`workspace_exec` running
`bos init` / `bos plugin add` / `bos deploy` inside the sandbox), and
"create and deploy new apps" becomes a real capability — the tenant loop's
one-prompt contract, hosted end to end.

## Design

### The provider seam

One interface, providers behind it — the `HostingAdapter` pattern (ADR 0035)
applied to workspaces:

```ts
interface WorkspaceProvider {
  /** Provision a workspace; returns a handle the session's tools bind. */
  readonly provision: (input: {
    readonly sessionId: string;
    readonly ttl: Duration;            // lease — released with the session or at expiry
  }) => Effect.Workspace;               // exec/read/write/dispose

  readonly dispose: (workspaceId: string) => Effect<void>;
}
```

Providers, in order:

1. **`docker`** (this plan's implementation — the dev/CI substrate per
   ADR 0035): one container per workspace from a workspace image
   (node + git + the `everything-dev` package; NOT the universal image — a
   workspace is a build environment, not a serving runtime), the workspace
   directory bind-mounted, exec via `docker exec` with timeout + output caps.
   Verifiable locally with zero cloud credentials.
2. **`rivet-sandbox` / `e2b`** (recorded, not built): alchemy beta.88 made
   sandboxes Layers (`Rivet.SandboxTemplate` / `AIE2B.Sandboxes`) — the same
   `WorkspaceProvider` interface over a sandbox provider, entered when the
   platform holds those credentials (ADR 0035: only its own).

### The tool surface — deliberately small

Sessions gain exactly two tools (alongside `platform_mcp_list/call`):

- `workspace_exec({ command })` — runs a shell command in the workspace;
  returns `{ exitCode, stdout (capped 8KB), stderr (capped 2KB) }`; a
  per-call timeout (default 120s); the working directory persists across calls.
- `workspace_read({ path } | write({ path, content }))` — file access inside
  the workspace root only (path-traversal checked against the root).

Security surface, the design's center of gravity:

- **Lease-scoped**: the workspace lives and dies with the session; TTL kills
  leaks.
- **Namespace-scoped**: the session's publish credentials inside the
  workspace are a **scoped publish delegate** (the target-state graduation
  item — minted from the namespace's custody wallet, scoped to
  account/gateway, revocable) — never a raw key, matching ADR 0064. Until
  the delegate lands, `bos deploy` inside the sandbox runs in a
  `--dry-run`/plan-only posture and the leg stops there (STOP condition).
- **Escape hatch**: `workspace_exec` runs as a non-root user in the
  container, no docker socket mounted, no host filesystem beyond the
  workspace bind. The blast radius is the workspace.
- **Model-visibility**: the sandbox's contents are the model's workspace —
  the capability story holds because authority to ACT on the platform still
  flows only through the scoped MCP tools (`platform_mcp_call`), not through
  the filesystem.

### The turn

`sessionCreate({ prompt, workspace: true })` provisions + binds; the
process prose (the one-prompt contract) gains the loop's local legs:

> Init a fresh app in your workspace with `bos init`, compose deliberately,
> verify the born-healthy gates, publish with the scoped delegate, then
> converge a stage via the platform tools.

## Research questions

1. Does the docker provider provision fast enough for interactive sessions
   (measure: container start + clone + `pnpm install` of a scaffolded app —
   the budget is plan 080's interactive bar, not a batch bar)?
2. Does a full `init → compose → verify → deploy (plan-only) → destroy`
   turn complete unattended inside one session — and what breaks first?
3. What is the minimal scoped-publish-delegate design that lets `bos deploy`
   run for real (extends the target-state graduation backlog item 3)?
4. Cost per workspace-hour on the docker provider (idle containers vs
   auto-stop), and what the remote providers would cost.

## Verdict rubric

- **GO** — the provider seam + docker provider land, an unattended
  init→compose→verify turn completes in CI, the security posture holds
  (non-root, TTL, no socket, path checks). Remote providers become follow-up
  plans entered on demand.
- **DEFER** — the docker provider works but the unattended turn stalls on
  framework frictions worth their own tickets; record each and re-enter.
- **NO** — server-side exec posture can't be made safe (record why; the
  hosted loop stays operate-only and the tenant loop keeps its local-agent
  form).

## Implementation status (2026-12-04, on `feat/agent-loop-sandbox`)

Built and live-verified, pending one daemon:

- **The seam + Docker provider** (`plugins/agent-loop/src/workspace.ts`):
  provision (container per workspace — node:22-bookworm, non-root
  `--user node`, `--memory 1g --cpus 1 --pids-limit 128`, bind-mounted
  workspace dir, chown-on-provision), exec (timeout 120s, stdout 8KB /
  stderr 2KB caps, SIGKILL on timeout), host-side reads/writes through the
  bind mount with path-traversal checks and size caps, dispose (container +
  host dir removed). The lease is the session's lifetime:
  `sessionDelete` releases it.
- **Session integration**: `sessionCreate({workspace: true})` provisions;
  `workspace_exec` / `workspace_read` / `workspace_write` join the toolkit
  beside the platform MCP meta-tools; the session's prose gains the
  workspace guidance; `sessionDelete` added to the contract; the UI gained
  the workspace toggle and per-session delete.
- **Live-verified (docker daemon down)**: mint → provision engages → fails
  **loud and typed** — `WORKSPACE_UNAVAILABLE` carries the exact docker
  cause (`defined: true`, 400); plain sessions unaffected; error channel
  (`NOT_FOUND`) intact.
- **Pending**: the docker-present turn (init → compose → verify) — needs a
  running daemon (OrbStack was down during this leg); the provider test
  suite is skip-guarded and covers the full lifecycle when one exists.

Frictions found while landing (framework findings):

1. **Plain `throw` inside an `Effect.gen` body is a defect, not a failure** —
   it bypasses `mapError` entirely and surfaces as a masked 500 with the
   host logging "Unhandled error". Failures must be `yield* Effect.fail` (or
   the effect must be `Effect.try`-wrapped). Cost: one masked-error debug
   loop against a hot-adopting dev session.
2. **The dev adopt's post-move refresh can wedge the composed /api surface
   on an orphaned data-dir holder** — an api child surviving its parent
   holds the PGlite lock, every later generation move fails its refresh
   silently-keeps-the-old-contract, and new contract errors mask as 500s
   until the whole session restarts. Worth a framework ticket: the refresh
   should name the holder and the adopt should retry after the lock clears.
3. `Effect.catch` is data-first-only on effect 4.1.4 (pipe form misbehaves
   silently); `Effect.fail` of a plain Error is the yieldable failure path
   for untagged errors.
4. The port-block drift (sibling sessions) makes `hostOrigin` an
   environment fact — the `bos.dev.ts` overlay carries this checkout's
   value; see the ADR 0057 note in plan 091.

## Out of scope

Remote sandbox providers (entered on demand); lease pricing (economy layer);
production gating/quotas; the custody `wk_` path inside sandboxes (waits for
the scoped publish delegate); multi-workspace sessions.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Plugin tests | `cd plugins/agent-loop && pnpm exec vitest run` | green incl. the provider suite |
| Docker provider smoke | `docker run --rm hello-world` | docker available locally |
| Boot + probe | `pnpm run dev`, then the smoke flow from plan 091 | session with workspace tools answers |

## Git workflow

- Branch: `feat/agent-loop-sandbox`, stacked on `feat/agent-loop-substrate`
- Commit style: conventional commits, e.g. `feat(agent-loop): the workspace provider seam + docker provider`
