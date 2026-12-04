# Prototype: alchemy-ai-loop

Plan [091](../../091-alchemy-ai-agent-loop.md) leg 1 — the in-memory entry:
mechanics only, zero model credentials (`AI.scripted` plays the process in
place of a model), no catalog change, TS 5 pinned, detached from the root
workspace (`pnpm-workspace.yaml` here makes this dir its own single-project
workspace).

## Run

```sh
pnpm install   # own pins: effect ~4.2.0, @alchemy.run/ai 2.0.0-beta.88
pnpm start     # stub mode: the in-memory leg (everything below)
pnpm typecheck
```

**Live mode (leg 2, verified 2026-12-03)** — point the same probe at a real
runtime with a minted `api_` key (no stub, key held only in the client's
`headers`):

```sh
pnpm run regression:dev:ssr &                     # repo root: boot the stack
# mint: POST /api/auth/sign-in/anonymous → POST /api/rpc/auth/createApiKey
MCP_URL=http://localhost:4100/api/mcp MCP_API_KEY=api_… MCP_TOOL=ping pnpm start
```

The regression counterpart lives at
`tests/regression/http/mcp_api_key_test.go` (mint → handshake → wrong key →
revocation, all green).

## What it proves (2026-12-03)

| Section | Evidence (from one run) |
|---|---|
| Session API | `prompt` → scripted turn → `reply.text`; `history` stores user+assistant items; `status`; `steer` |
| Capability table | the plan-time graph records `Tool:save_note bindings:[Notes]`; `policyOf(terms)` → policy |
| Enforcement — allow | `calling("Tool","save_note")` + policy → the good tool runs |
| Enforcement — silent leak | the same leaking handler with NO caller in context → ran silently (the danger) |
| Enforcement — deny | `calling("Tool","leak_note")` + policy → `CapabilityDenied: Tool leak_note used Notes, which it does not bind where it is built` |
| MCP bridge | `effect/ai` McpClient ↔ `effect/ai` McpServer over Streamable HTTP, protocol `2025-11-25`: `listTools` → `runtime_status, compose_declare`; `callTool` round-trips |

## Files

- `src/notes.ts` — the toy resource as an alchemy `Binding.Service` (the same primitive cloud bindings are built on, so acquisitions are recorded and clients are held).
- `src/tools.ts` — `save_note` (binds where built) and `leak_note` (closes over a client bound outside its build).
- `src/tenant-turn.ts` — the process prose mentioning `${Platform}` and `${SaveNote}`.
- `src/platform-mcp.ts` — `AI.McpServer` + `McpClient.layerHttp` (the declaration leg 2 points at a real runtime's `/api/mcp`).
- `src/mcp-server.ts` — the platform stand-in: `effect/ai` MCP server over Node HTTP, tools named after platform verbs.
- `src/main.ts` — the whole leg: stub server → scripted runtime → session API → graph → enforcement matrix → MCP probe.

## Frictions found (recorded for the verdict)

1. **`yield* Process` compiles, it does not look up.** A process class's
   prototype is `Effect.suspend(() => compile(definition))` — yielding the
   class runs `compile` against `AI.Harness` (needs `open`/`add`). The hosted
   or scripted client is reached through the context
   (`Context.getUnsafe`), never by yielding the class.
2. **Enforcement is acquisition-time + harness discipline.** The hold is
   established when a client is bound (policy must be in context at build —
   a deployed runtime reads it from its env), and checked per call against
   `CurrentCaller` — which only a harness sets. With no caller, every client
   runs silently. The enforcement boundary is the `Binding.Service` client,
   not arbitrary Effect services.
3. **Typing: inline-prose classes don't surface `ProcessTag` statics.** With
   `description` in the options the factory type intersects `Prose<Name>`
   (a function type), and `typeof` the subclass loses the tag's members —
   `AI.scripted(processClass, …)` fails to typecheck. Workaround: one cast.
   Upstream DX report candidate.
4. **pnpm 12 release-age policy** needed `minimumReleaseAgeExclude` for the
   alchemy betas and `@effect/platform-node@4.2.0` (good posture, friction
   for fast-moving dependencies).
