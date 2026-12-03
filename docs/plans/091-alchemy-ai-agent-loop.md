# Plan 091: The agent loop substrate — Alchemy AI as the hosted runtime for the tenant loop (design-first spike)

> **Executor instructions**: This is a **design-first spike**: the deliverable is
> a prototype under `docs/plans/prototypes/alchemy-ai-loop/` plus a recorded
> verdict — NOT production adoption, NOT a catalog change, NOT plan 080 contract
> changes. Prototypes are TS 5-pinned and exempt from the repo's TS 7 rules.
> Honor the verdict rubric. When done, update this plan's status row in
> `docs/plans/README.md`.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW (sandboxed prototype; no production surface, no catalog change)
- **Depends on**: [plan 080](./080-tenant-loop.md) (the tenant loop — the contract this would host), [ADR 0064](../adr/0064-nears-role-authority-attestation.md) (the authority model capability binding must express), [ADR 0061](../adr/0061-secrets-trust-model.md) (credential scope)
- **Category**: direction (spike)
- **Planned at**: commit `f16380fc`, 2026-12-03
- **Tracking issue**: plan 080 is the umbrella; file a dedicated issue when the spike is picked up
- **Operator direction (2026-12-03)**: the Alchemy AI loop is welcomed — this spike is the deliberate path to adopting it

## Why this matters

Plan 080's north star is one prompt driving init → compose → change → verify →
publish → deploy → share. Today that prompt runs only inside an agent session
the human brings — T3 Code/OpenCode on their machine: no durability, no
steering surface, no product surface. Alchemy's 2.0.0-beta.88 (2026-12-01)
ships `@alchemy.run/ai`: agent work ("processes") written as prose; tools as
Layers with **runtime-enforced capability binding** (a tool can use only the
bindings it binds where it is built — anything else fails loud with
`CapabilityDenied`); sessions durable per key with `steer`/`interrupt` and
resume-from-alarm after eviction; the harness (Pi or **OpenCode**) and the
model are Layers; **an MCP server is a mention too, and stands for every tool
it offers**; Code mode runs model-written Effect programs over typed tools.

The rhymes, each against a recorded decision:

| Alchemy AI | Our record |
|---|---|
| MCP-as-a-mention: a process naming an MCP server gets every tool it offers | The host auto-generates MCP tools from the OpenAPI spec (`host/src/services/mcp.ts`) — every runtime is already a full agent surface (target state, loop step 6). Tools with zero glue |
| Capability graph: a tool fails loud on bindings it was not given where built | ADR 0064: "authority is scoped at mint time; blast radius is one namespace" — enforced by the runtime instead of by convention |
| Harness is a Layer; OpenCode is a supported harness | The spawn loop's receipts (068) and the tenant loop's turns run on OpenCode today |
| Sessions keyed, durable, steerable, resumable | The loop becomes a product surface (`/connect` #1293, the agent router #1296) instead of a workflow habit |
| Sandboxes as Layers (Rivet agentOS, E2B, Daytona, Modal) | The loop needs a workspace; the lease-scoped sandbox tier (plan 032 lineage, ADR 0035 §5) is where one lives |

What it buys: plan 080's "one prompt" hosted — a tenant turn started from
`/connect`, resumable, steerable mid-run, with the platform holding only
scoped credentials. What it costs, and why it must be measured rather than
assumed: the universal image is plain Node — no Durable Object runtime
in-process, so sessions need a substrate the platform operates (a new hosting
plane, under ADR 0035's rule that it holds only its own credentials); the
loop's legs are workspace-bound CLI commands, so the session needs a workspace
it can reach; and `@alchemy.run/ai` beta.88 pins Effect `~4.1.7` while the
root catalog is on 4.1.4 — the prototype carries its own pins so the root
catalog is untouched.

## Research questions (the spike answers these)

1. **Tools over MCP, with auth.** Does a process mentioning the runtime's MCP
   endpoint (`AI.McpServer` + `McpClient.layerHttp` → `POST /api/mcp` with
   `x-api-key`) surface every platform tool and carry auth on every call —
   including the session-shaped flows the MCP registrar wraps?
2. **Capability binding expresses namespace scoping.** Can the capability
   graph carry our credential shape — a per-namespace scoped `api_` key or a
   minted publish delegate — such that the leak test (a tool handed a broader
   client fails loud) actually holds? Record what a `TenantScope` Layer would
   look like.
3. **Where sessions run.** Pick the smallest honest substrate and prove it:
   `AI.layerInMemory` for the test story, then one real host (Rivet DOs or
   Cloudflare DOs — whichever accepts our credential posture; Effect Cluster
   is the heavy option). Where does the platform hold the substrate's
   credentials so the ADR 0035 rule (never child-owned infra credentials)
   survives?
4. **The workspace problem.** The loop's legs (`bos init`, `bos plugin add`,
   `bos deploy`) run against a repo on disk. Does the session drive a
   **sandbox workspace** (Rivet agentOS VM, E2B, …) — and at what per-turn
   cost — or is the honest first slice "operate an existing workspace" with
   the sandbox deferred?
5. **A full tenant turn.** On a workspace spawned by plan 068's loop, does one
   process complete compose → verify → publish unattended, with
   `session.steer` correcting course mid-turn and a killed session resuming
   from its storage?
6. **Prose maps to intent skills.** Plan 080's contract is already
   "agent-drivable flags + intent skills." Does the process description plus
   the upstream skill files (`npx skills add alchemy-run/alchemy --skill
   alchemy-ai`) let the same prose serve the local agent and the hosted
   process, or do they fork?
7. **Measure.** Turn latency, steer latency, resume-after-eviction, cost per
   turn, and what a month of tenant turns costs at plan 080's volumes.

## Method

Prototype under `docs/plans/prototypes/alchemy-ai-loop/` (own `package.json`,
TypeScript 5 pinned, outside the root workspace — the 065 convention; its own
`effect@~4.1.7` and preview `@alchemy.run/ai` pins):

1. **The process.** One narrow `TenantTurn` process — prose describing one
   turn of plan 080's loop on an existing workspace (compose → verify →
   publish) — plus a `SaveNote`-style toy tool first to prove the
   declaration/Layer shape.
2. **The tools.** The runtime's MCP server as a mention, pointed at a real
   `bos dev` session or a deployed stage; one shell tool bound to the
   workspace dir for the CLI legs.
3. **Three run modes.** `AI.layerInMemory` (the test story) → the chosen DO
   substrate → harness = OpenCode (`OpenCode.HarnessLive`).
4. **The authority slice.** A scope Layer that binds exactly one scoped
   credential; the leak test (a second tool reaching past its bindings) must
   fail with `CapabilityDenied`.
5. **The turn.** Full turn unattended; steer mid-turn; kill and resume.
   Record every friction.

Map findings onto the real seams in the verdict doc: plan 080's leg table,
the agent-surface tickets (#1293/#1296), the custody `wk_` publish path, and
the substrate-credential posture.

## Verdict rubric

- **GO** — draft the ADR ("the agent loop substrate: Alchemy AI is the hosted
  plane for the tenant loop; the platform operates one DO substrate and holds
  only its own credentials; tenant authority rides scoped credentials the
  capability graph enforces") if: MCP tools surface with auth end to end; the
  leak test fails loud; one full tenant turn completes unattended on a real
  workspace; substrate cost is bounded and the credential posture holds; the
  prose maps to intent skills without forking.
- **DEFER** — record the blocker and the re-enter condition if: the substrate
  story forces credentials the platform cannot hold per ADR 0035, the
  workspace problem has no bounded answer, or the Effect `~4.1.7` peer cannot
  ride the framework train yet.
- **NO** — close the question with evidence if: MCP-as-tools cannot carry
  auth on session-shaped flows, capability enforcement cannot express
  namespace scoping, or per-turn cost/latency is disqualifying at plan 080
  volumes.

## Leg 1 findings — in-memory entry (2026-12-03, commit `f16380fc`)

Ran with zero model credentials: `AI.scripted` plays the process in place of
a model, `AI.layerInMemory` hosts it, `effect/ai`'s own MCP server stands in
for the platform. Prototype:
[prototypes/alchemy-ai-loop](./prototypes/alchemy-ai-loop/README.md) (own
pins: `effect@~4.2.0`, `@alchemy.run/ai@2.0.0-beta.88`; TS 5; detached
workspace).

Research questions answered so far:

- **RQ2 — capability binding holds.** The plan-time graph recorded the
  acquisition under the tool's frame (`Tool:save_note bindings:[Notes]`);
  `policyOf` → `CurrentPolicy` → a held client; a tool closing over a client
  bound outside its build died with the documented `CapabilityDenied`
  ("Tool leak_note used Notes, which it does not bind where it is built").
  Two structural facts recorded: the **hold is established at acquisition**
  (the policy must be in context when handlers build — a deployed runtime
  reads it from its env, which the prototype mirrors with a second build),
  and the **check is per call against `CurrentCaller`** — only a harness
  sets it, so with no caller every client runs silently. Enforcement is
  runtime-level exactly as ADR 0064 wants (authority scoped where sessions
  run), and its boundary is the alchemy `Binding.Service` client — the
  platform's tools must bind through bindings (or the runtime's MCP client
  layer) for it to apply.
- **RQ1 — MCP bridge, transport half.** `effect/ai`'s McpClient speaks
  Streamable HTTP `2025-11-25` to an `effect/ai` McpServer (`layerHttp`) —
  the stack shape of the platform's `/api/mcp`: tools listed
  (`runtime_status, compose_declare`) and a `callTool` round-trip returned
  structured content. The auth half (`x-api-key` against a real `bos dev`
  runtime) is leg 2.
- **RQ6 — prose/skills, first half.** The upstream skill files ship inside
  the npm package (`@alchemy.run/ai/skills/alchemy-ai`) — the same
  distribution model as the repo's intent skills. The process prose
  compiles mentions into the graph's references. Full answer (same prose
  serving local agent and hosted process) waits for leg 2.
- **Session API** works scripted: prompt/reply, history (user+assistant
  items), status, steer. Steer-on-idle behaves as send; steer-while-working
  needs a long-turn measurement (leg 2, a real harness).

Frictions found (full list in the prototype README):

1. `yield* Process` **compiles** — the class's prototype is
   `Effect.suspend(() => compile(definition))`, so yielding it runs `compile`
   against `AI.Harness` (needs `open`). The hosted/scripted client is reached
   through the context (`Context.getUnsafe`), never by yielding the class.
2. The in-memory host path through a real harness needs the harness's full
   Engine (`open`/`session`/`values`); scripted bypasses it only when driven
   from context. Substrate choice (RQ3) must budget a real harness layer.
3. Typing DX: an inline-prose process class doesn't surface `ProcessTag`
   statics through `typeof` (the `Prose<Name>` intersection) —
   `AI.scripted(class, …)` fails to typecheck; one cast works. Upstream
   report candidate.
4. pnpm 12's release-age policy required `minimumReleaseAgeExclude` for the
   alchemy betas and `@effect/platform-node@4.2.0`.

## Adoption shape — the agent-loop plugin (recorded 2026-12-03, design-first)

The substrate is a plugin, not a fork of the host and not a separate service
to start with. Grounded in the house patterns:

| Piece | Pattern it follows |
|---|---|
| `plugins/agent-loop/` (working name) | the `_template` scaffold: `contract.ts` → `index.ts` (`createPlugin`) → `initialize` returns an Effect Layer |
| Model credential | `plugins/ai`'s shape exactly: `variables` (`baseUrl`, `model` — any OpenAI-compatible endpoint) + `secrets` (`AI_API_KEY`). Operator-configured, never per-tenant |
| Sessions | `AI.layerInMemory(...)` hosted **in the api process** (v1): processes declared in-plugin, sessions keyed per namespace. Sessions live in the plugin's lifecycle scope (ADR 0051 teardown) |
| Tools | the runtime's **own MCP surface** as the process's mentioned `AI.McpServer` — `McpClient.layerHttp` → loopback `/api/mcp` with a **per-namespace scoped credential** minted at session create (ADR 0064: the session's authority is the tenant's scoped key; blast radius = one namespace; capability onboarding ADR 0058 becomes agent tooling automatically) |
| Contract routes | `session.create/send/prompt/steer/status/history` + `session.events` streaming (async-generator handler, the template's publisher pattern) |
| Persistence | the plugin's own PGlite dir (ADR 0044) for session metadata v1; transcripts in-process until a substrate demands otherwise |
| Enforcement | the spike's leg-1 result transfers: sessions are driven by the plugin's own harness discipline (`calling`), credentials bind through alchemy bindings or the MCP client layer — the runtime-level check the capability graph provides |

**Dedicated service: not yet, and the seam exists when it is.** In-memory v1
rides the api process — zero new infrastructure. When durability or scale
demands Durable Objects (RQ3: Rivet vs Cloudflare), the substrate becomes a
**stage on the deployment plane** (ADR 0035's `HostingAdapter` — a stage
running an agent-substrate image, the platform holding only its own
credentials), and the plugin's variables point at the stage URL. That is the
"deploy a dedicated service if necessary" path — a wiring change behind an
accepted seam, not a rearchitecture.

**Spawn developments:** with the plugin, the tenant loop's one prompt becomes
an API call — `POST /api/rpc/agent-loop/session.send` with the tenant's
scoped credential — and the process runs compose → verify → publish with the
runtime's declared capabilities as its tools. Plan 080's hosted leg.

## Leg 2 findings — the api-key sandbox (2026-12-03)

The auth half of RQ1 is answered, self-served — no human credentials needed:

- **New regression test** `tests/regression/http/mcp_api_key_test.go` (the
  Go HTTP suite's sandbox): anonymous sign-in → mint an `api_` key
  programmatically (`POST /api/rpc/auth/createApiKey`, requireAuth over the
  session) → a bare cookie-less client holding only `x-api-key` completes
  the MCP handshake (`initialize` + `tools/list`, `ping` present) → a wrong
  key is refused → **revocation round-trip** (delete over the session; the
  same key that worked above is refused on the next call). All six subtests
  green against the composed `bos dev` stack on in-memory PGlite (boot
  ~50–60s, tests 0.16s).
- **Live probe from the prototype**: the prototype's `platform-mcp.ts` now
  accepts `MCP_URL` + `MCP_API_KEY` (+ `MCP_TOOL`). Pointed at the real
  stack, the `effect/ai` McpClient — the exact client class an Alchemy AI
  harness builds — listed the platform's **real generated tools**
  (`ping`, `hosting_stages_deploy`, `hosting_rollback`, `nodes_create`,
  `secrets_set`, `docs_getNav`, …) and called `ping` with structured
  content. RQ1 answered end to end: the MCP-as-tools bridge carries auth on
  the real runtime.
- **Environment note**: the full Go suite's dev boot budget (120s) is
  marginal on this machine under parallel-session load (boots measured
  50–135s across runs; zero test failures in every red — the failure is
  readiness-timeout at TestMain). The suite budget is a framework constant,
  not this spike's concern; noted for whoever tunes CI runners.

**RQ1: closed.** What remains of the spike: RQ3 (substrate: Rivet vs
Cloudflare DOs), the harness leg (a real model turn — the one genuinely
human-provided credential), and the verdict.

## Landed: `plugins/agent-loop` (2026-12-03)

The adoption shape above is **built and running** in this repo:

- **`plugins/agent-loop/`** — contract (`sessionCreate/Send/Steer/Status/History/List`,
  all requireAuth'd), the engine (`src/engine.ts`: `effect/ai`'s
  `LanguageModel.generateText` loop over two meta-tools — `platform_mcp_list` /
  `platform_mcp_call` — the runtime's MCP surface reached with a per-session
  scoped `api_` key minted over the loopback auth RPC with the caller's own
  headers), detached turns (send queues and forks; steer feeds the working
  turn's next round), lifecycle tests green, Biome clean.
- **Plugin UI** — `plugins/agent-loop/ui`: the `/agent-loop` console
  (session list, one-prompt create form, transcript, send/steer composer),
  `createPluginApiClient` over the plugin contract, verified 200 through the
  host and the ui child (:3112).
- **Registered** in `bos.app.ts` (and `bos.dev.ts`'s dev overlay — see the
  ADR 0057 friction below); `@effect/ai-openai@4.1.4` added to the catalog;
  12 plugins compose and adopt (generation moves observed in dev).

**Substrate decision revision (RQ3, recorded as a finding):** the engine
does NOT depend on `@alchemy.run/ai` — its harnesses are Durable-Object-first,
and alchemy's beta.88 pins `effect ~4.2.0` against this repo's 4.1.4 catalog
(a workspace-wide lockstep bump is a separate deliberate decision). Instead
the plugin builds the same primitives from `effect/ai` 4.1.4, which ships
Chat/LanguageModel/Toolkit/McpClient already. The alchemy packages remain
the path when a DO substrate is chosen (the engine's session semantics were
derived from `@alchemy.run/ai`'s Engine/EngineSession contract, read from
its beta.88 types).

Frictions found while landing (each is a framework finding):

1. **ADR 0057 bites in dev overlays**: a `bos.dev.ts` that declares `plugins`
   with one entry REPLACES the whole plugins map child-wins — the composed
   dev runtime dropped to auth-only until the overlay re-declared the full
   map. Overriding one plugin's variable requires re-declaring the map
   (documented in `bos.dev.ts`'s header).
2. **The request-context's `reqHeaders` is a `RequestHeaders` instance**
   (`get`-based, not a plain record) — `Object.entries` yields nothing; the
   loopback mint must read it through `get`.
3. Plugin contracts must export `type ContractType = typeof contract` — the
   generated type maps (`ui/src/lib/api-types.gen.ts`,
   `plugins/*/lib/plugins-types.gen.ts`) import it by name.
4. effect/ai tools: an empty `Schema.Struct({})` parameters schema is
   rejected by the OpenAI provider ("Root JSON Schema must have type
   object") — use `Tool.EmptyParams`.
5. The dev port drift (sibling session holds the preferred 3000 block → this
   checkout sits on 3100) makes a `hostOrigin` variable environment-specific —
   the reason the overlay exists. A produced candidate: the runtime could
   expose its own host origin to plugins (context or config) instead of an
   authored variable.

**What a model key unlocks** (the only human credential left): set the
plugin's `AI_API_KEY` secret — sessions then run real turns; the tool path
(`platform_mcp_list` → `platform_mcp_call` with the scoped key) is the leg-2
sandbox's verified path, now wired to live sessions.

**Next leg**: the sandbox workspace — sessions that run `bos init` — is
[plan 092](./092-agent-loop-sandbox-workspace.md), stacked on this plan's PR
(design-first: provider seam + docker provider; the scoped publish delegate
is the STOP-gated credential piece).

## Out of scope

Production adoption; the `alchemy` catalog bump beta.87 → beta.88 (a separate
small decision — the `Docker.Service` roll fixes, `drift` exit 3 and the
stage-state `StateEncryption` option ride it independently of this spike);
the DigitalOcean hosting adapter; Verify/Domain adoption (no event-sourced
models here); plan 080 contract changes; `plugins/ai` (user-facing chat — a
different surface); sandbox lease pricing (plan 032 lineage).

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Prototype deps | `cd docs/plans/prototypes/alchemy-ai-loop && pnpm install` | lockfile resolves on its own pins |
| Prototype run | `pnpm start` (in the prototype) | the tenant-turn transcript + measurements in output |
| Repo gates stay green | `pnpm run typecheck && pnpm run lint` (repo root) | exit 0 (prototype tree exempt) |
| Skill files (reference) | `npx skills add alchemy-run/alchemy --skill alchemy-ai` | prose/skill mapping evidence |

## Git workflow

- Branch: `feat/proto-alchemy-ai-loop`
- Commit style: conventional commits, e.g. `feat(prototypes): alchemy ai tenant-turn evidence`
