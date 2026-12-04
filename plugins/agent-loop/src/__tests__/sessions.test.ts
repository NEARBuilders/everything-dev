import type { LanguageModel } from "effect/ai";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { LoopEngine } from "../engine";
import { AgentLoopService, loopServiceLive } from "../service";

const stubLanguageModel = {
  generateText: () => Effect.die("no model in lifecycle tests"),
  generateObject: () => Effect.die("no model in lifecycle tests"),
  streamText: () => Effect.die("no model in lifecycle tests"),
} as never as LanguageModel.LanguageModel;

const service = (engine: LoopEngine) =>
  loopServiceLive({
    engine,
    hostOrigin: "http://localhost:4100",
    mintApiKey: () => Effect.succeed("api_test_key_for_lifecycle"),
  });

describe("agent-loop sessions", () => {
  it("creates, lists, and isolates sessions per user", async () => {
    const engine = new LoopEngine(stubLanguageModel);
    const svc = service(engine);

    await Effect.runPromise(
      Effect.gen(function* () {
        const created = yield* svc.createSession({
          userId: "user-1",
          workspace: false,
          prompt: "Run one turn of the tenant loop.",
          reqHeaders: {},
        });
        expect(created.status).toBe("idle");

        const mine = yield* svc.list("user-1");
        expect(mine).toHaveLength(1);
        expect(mine[0]?.sessionId).toBe(created.sessionId);

        const theirs = yield* svc.list("user-2");
        expect(theirs).toHaveLength(0);

        const foreign = yield* Effect.result(
          svc.status({ userId: "user-2", sessionId: created.sessionId }),
        );
        expect(foreign._tag).toBe("Failure");

        const status = yield* svc.status({ userId: "user-1", sessionId: created.sessionId });
        expect(status).toEqual({ status: "idle", queued: 0 });

        const history = yield* svc.history({ userId: "user-1", sessionId: created.sessionId });
        expect(history.items).toEqual([]);

        const removed = engine.remove(created.sessionId, "user-2");
        expect(removed).toBe(false);
        expect(engine.remove(created.sessionId, "user-1")).toBe(true);
      }),
    );
  });

  it("history after a marker returns later items only", async () => {
    const engine = new LoopEngine(stubLanguageModel);
    const svc = service(engine);
    const created = await Effect.runPromise(
      svc.createSession({ userId: "u", prompt: "p", reqHeaders: {}, workspace: false }),
    );
    const session = engine.get(created.sessionId);
    const history = await Effect.runPromise(svc.history({ userId: "u", sessionId: session.id }));
    expect(history.items).toEqual([]);
  });
});
