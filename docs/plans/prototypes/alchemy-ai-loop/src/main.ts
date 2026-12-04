import * as AI from "@alchemy.run/ai";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Cause from "effect/Cause";
import {
  CapabilityGraph,
  CurrentPolicy,
  calling,
  makeCapabilityGraph,
  policyOf,
} from "alchemy/CapabilityGraph";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { McpClient } from "effect/ai";
import { dumpNotes, NotesLive } from "./notes.ts";
import { PlatformLive, platformMcpClient } from "./platform-mcp.ts";
import { serveMcpStub } from "./mcp-server.ts";
import { TenantTurn } from "./tenant-turn.ts";
import { LeakNote, LeakNoteLive, SaveNote, SaveNoteLive } from "./tools.ts";

const PORT = 4111;
const STUB_URL = `http://127.0.0.1:${PORT}/mcp`;
// Live mode (leg 2): MCP_URL points at a real runtime's /api/mcp and
// MCP_API_KEY at a minted api_ key — no stub, no scripted sections.
const LIVE_URL = process.env.MCP_URL;
const LIVE_KEY = process.env.MCP_API_KEY;
const LIVE_TOOL = process.env.MCP_TOOL ?? "ping";
const URL = LIVE_URL ?? STUB_URL;

const RuntimeCtx = Layer.succeed(RuntimeContext, {
  Type: "prototype",
  id: "proto",
  env: {},
  get: (_key: string) => Effect.succeed(undefined),
  set: (id: string) => Effect.succeed(id),
} as never);

const graph = makeCapabilityGraph();
const graphLayer = Layer.succeed(CapabilityGraph, graph);

import type { ToolServices } from "@alchemy.run/ai/Tool";

// A tool handler's type carries ToolServices (ToolCall | RuntimeContext |
// Sandbox); a direct call provides stand-ins, the way a harness would.
const asToolCall = <A, E>(effect: Effect.Effect<A, E, ToolServices>): Effect.Effect<A, E> =>
  effect.pipe(
    Effect.provideService(AI.ToolCall, { conversationId: "direct", callId: "direct" } as never),
    Effect.provideService(AI.Sandbox, { exec: () => Effect.die("no sandbox in scripted mode") } as never),
    Effect.provide(RuntimeCtx),
  );

// The scripted turn stands in for the model+harness: it calls the tools the
// prose mentions, the way a harness would — under the tool's own name.
// (Typed as the tag: an inline-prose class's statics don't surface through
// `typeof` — a DX finding for the verdict.)
const TenantTurnTag = TenantTurn as never as AI.ProcessTag<never, "TenantTurn">;
const TenantTurnPlayed = AI.scripted(
  TenantTurnTag,
  Effect.gen(function* () {
    const saveNote = yield* SaveNote;
    return Effect.fn(function* ({ key, text }: AI.Turn) {
      const result = yield* calling("Tool", "save_note")(
        asToolCall(saveNote({ key: `turn-${key}`, text: `turn ${key}: ${text}` })),
      );
      return `turn ${key} done; note saved (${result.saved}); asked: ${text}`;
    }, Effect.orDie);
  }),
);

// Tools bound with Notes; built under the graph so acquisitions are recorded.
const Tools = Layer.mergeAll(SaveNoteLive, LeakNoteLive)
  .pipe(Layer.provide(NotesLive))
  .pipe(Layer.provide(RuntimeCtx))
  .pipe(Layer.provide(graphLayer));

const ScriptedRuntime = TenantTurnPlayed.pipe(Layer.provide(Tools));

// A process class doubles as an Effect (its prototype compiles it against a
// harness), so the hosted/scripted client is read from the context through a
// plain Key instead of `yield*`.
type TurnSession = {
  prompt: (text: string) => Effect.Effect<{ text: string }, unknown>;
  status: Effect.Effect<{ status: string; queued: ReadonlyArray<unknown> }, unknown>;
  steer: (text: string) => Effect.Effect<void, unknown>;
  history: (options?: { take?: number }) => Effect.Effect<{ items: ReadonlyArray<{ seq: number; item: { type: string } }> }, unknown>;
};
type TurnClient = { start(key: string): Effect.Effect<void, unknown>; get(key: string): TurnSession };
const TenantTurnKey = TenantTurn as never as Context.Key<"TenantTurn", TurnClient>;

const say = (line: string) => Effect.sync(() => console.log(line));

const program = Effect.gen(function* () {
  yield* say(`== alchemy-ai-loop leg 1: in-memory ==`);

  // ── §0 the platform stand-in MCP server (stub mode only) ──────────────
  if (LIVE_URL === undefined) {
    yield* Layer.build(serveMcpStub(PORT));
    yield* say(`[mcp] platform stub listening on ${STUB_URL}`);
  } else {
    yield* say(`[mcp] live mode: ${LIVE_URL} (key ${LIVE_KEY === undefined ? "none" : "present"})`);
  }

  // ── §1 build the runtime; reach the scripted client from the context ──
  const ctx = yield* Layer.build(ScriptedRuntime);
  const tenantTurn = Context.getUnsafe(ctx, TenantTurnKey);
  yield* say(`[runtime] built; client keys: ${Object.keys(tenantTurn as never).join(",")}`);

  // ── §2 a full turn through the session API ─────────────────────────────
  yield* say(`\n[session] prompting TenantTurn/ws-1 (scripted model)…`);
  const reply = yield* tenantTurn.get("ws-1").prompt("compose the app, then verify, then publish");
  yield* say(`[session] reply.text: ${reply.text}`);

  const st = yield* tenantTurn.get("ws-1").status;
  yield* say(`[session] status: ${st.status}, queued: ${st.queued.length}`);
  const page = yield* tenantTurn.get("ws-1").history({ take: 10 });
  yield* say(`[session] history: ${page.items.length} items →`);
  for (const entry of page.items) {
    yield* say(`   - ${entry.item.type}: ${JSON.stringify(entry.item).slice(0, 110)}`);
  }

  yield* tenantTurn.get("ws-1").steer("only look in src/");
  const st2 = yield* tenantTurn.get("ws-1").status;
  yield* say(`[session] after steer: status ${st2.status}, queued ${st2.queued.length}`);

  // ── §3 the capability table the build recorded ─────────────────────────
  const terms = graph.describe();
  yield* say(`\n[graph] ${terms.length} terms:`);
  for (const term of terms) {
    yield* say(
      `   ${term.id} bindings:[${term.bindings.map((b) => b.binding).join(", ")}] refs:[${term.references.map((r) => `${r.relation}→${r.to}`).join(", ")}]`,
    );
  }
  const policy = policyOf(terms);
  yield* say(`[graph] policy terms: ${Object.keys(policy.terms).join(", ") || "(none)"}`);

  // ── §4+5 the runtime phase: handlers built with the policy in context ──
  // A deployed runtime stores the policy in its env, so every bind a handler
  // makes is held to the plan's list. Mirror that: rebuild under CurrentPolicy.
  const heldCtx = yield* Layer.build(Tools).pipe(Effect.provideService(CurrentPolicy, policy));
  const saveNote = Context.getUnsafe(heldCtx, SaveNote);
  const allowed = yield* calling("Tool", "save_note")(
    asToolCall(saveNote({ key: "direct", text: "direct call" })),
  ).pipe(Effect.exit);
  yield* say(`\n[enforce] save_note under Tool:save_note + policy → success=${allowed._tag === "Success"}`);

  // ── §5 enforcement: the leak ────────────────────────────────────────────
  const leakNote = Context.getUnsafe(heldCtx, LeakNote);
  const silent = yield* asToolCall(leakNote({ key: "leaky", text: "bound outside" })).pipe(Effect.exit);
  yield* say(
    `[enforce] leak_note with NO caller in context → ran silently: ${silent._tag === "Success"}`,
  );
  const denied = yield* calling("Tool", "leak_note")(
    asToolCall(leakNote({ key: "leaky", text: "bound outside" })),
  ).pipe(Effect.exit);
  if (denied._tag === "Failure") {
    const first = Cause.squash(denied.cause) as { _tag?: string; message?: string };
    yield* say(
      `[enforce] leak_note under Tool:leak_note + policy → DENIED: ${first._tag ?? "?"}${first.message ? `: ${first.message.split("\n")[0]}` : ""}`,
    );
  } else {
    yield* say(`[enforce] leak_note under Tool:leak_note + policy → NOT DENIED (finding!)`);
  }

  const saved = yield* dumpNotes;
  yield* say(`[store] notes: ${JSON.stringify(saved)}`);

  // ── §6 the MCP bridge: the client a harness would build ────────────────
  yield* say(`\n[mcp] probing the platform stand-in over Streamable HTTP…`);
  const clientCtx = yield* Layer.build(platformMcpClient(URL, LIVE_KEY));
  const client = Context.getUnsafe(clientCtx, McpClient.McpClient);
  const ready = Effect.gen(function* () {
    for (let i = 0; i < 30; i++) {
      const ping = yield* client.listTools().pipe(Effect.exit);
      if (ping._tag === "Success") return ping;
      yield* Effect.sleep("200 millis");
    }
    return null;
  });
  yield* ready;
  yield* mcpProbe(client);
}).pipe(Effect.scoped);

const mcpProbe = (client: McpClient.McpClient) =>
  Effect.gen(function* () {
    const tools = yield* client.listTools();
    yield* say(`[mcp] tools offered: ${tools.map((t) => t.name).join(", ")}`);
    const toolName = LIVE_URL !== undefined ? LIVE_TOOL : "compose_declare";
    const tool = tools.find((t) => t.name === toolName);
    if (tool === undefined) {
      yield* say(`[mcp] tool ${toolName} not found; offered: ${tools.map((t) => t.name).join(", ")}`);
    } else {
      const result = yield* (client.callTool as unknown as (p: {
        tool: unknown;
        arguments: unknown;
      }) => Effect.Effect<unknown, unknown, never>)({
        tool,
        arguments: LIVE_URL !== undefined ? {} : { plugins: ["auth", "docs"] },
      });
      yield* say(`[mcp] ${toolName} → ${JSON.stringify(result).slice(0, 200)}`);
    }
  });

await Effect.runPromiseExit(program).then((exit) => {
  if (exit._tag === "Success") process.exit(0);
  console.error(Cause.pretty(exit.cause));
  process.exit(1);
});
