import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { type LoopEngine, type SessionItem, SessionNotFound } from "./engine";
import type { WorkspaceHandle, WorkspaceProvider } from "./workspace";

export interface CreateResult {
  readonly sessionId: string;
  readonly prompt: string;
  readonly status: "idle" | "working";
  readonly createdAt: string;
}

export class ModelMisconfigured extends Error {}

export class AgentLoopService extends Context.Service<AgentLoopService, AgentLoopServiceShape>()(
  "agent-loop/AgentLoopService",
) {}

export interface AgentLoopServiceShape {
  readonly createSession: (input: {
    readonly userId: string;
    readonly prompt: string;
    readonly reqHeaders: Record<string, string> | Headers;
    readonly workspace: boolean;
  }) => Effect.Effect<CreateResult, ModelMisconfigured | Error>;

  readonly send: (input: {
    readonly userId: string;
    readonly sessionId: string;
    readonly text: string;
  }) => Effect.Effect<{ accepted: boolean }, SessionNotFound>;

  readonly steer: (input: {
    readonly userId: string;
    readonly sessionId: string;
    readonly text: string;
  }) => Effect.Effect<{ accepted: boolean }, SessionNotFound>;

  readonly status: (input: {
    readonly userId: string;
    readonly sessionId: string;
  }) => Effect.Effect<{ status: "idle" | "working"; queued: number }, SessionNotFound>;

  readonly history: (input: {
    readonly userId: string;
    readonly sessionId: string;
    readonly after?: number | undefined;
    readonly take?: number | undefined;
  }) => Effect.Effect<{ items: Array<SessionItem> }, SessionNotFound>;

  readonly deleteSession: (input: {
    readonly userId: string;
    readonly sessionId: string;
  }) => Effect.Effect<{ success: boolean }, never>;

  readonly list: (userId: string) => Effect.Effect<
    Array<{
      readonly sessionId: string;
      readonly prompt: string;
      readonly status: "idle" | "working";
      readonly createdAt: string;
    }>
  >;
}

export const loopServiceLive = (input: {
  readonly engine: LoopEngine;
  readonly hostOrigin: string;
  readonly workspaceProvider?: WorkspaceProvider;
  readonly mintApiKey?: (input: {
    readonly reqHeaders: Record<string, string> | Headers;
    readonly name: string;
  }) => Effect.Effect<string, Error>;
}): AgentLoopServiceShape => ({
  createSession: ({ userId, prompt, reqHeaders, workspace }) =>
    Effect.gen(function* () {
      const mint = input.mintApiKey ?? loopbackMint(input.hostOrigin);
      const apiKey = yield* mint({ reqHeaders, name: `agent-loop:${prompt.slice(0, 40)}` }).pipe(
        Effect.mapError((error) =>
          error instanceof ModelMisconfigured
            ? error
            : new ModelMisconfigured(`minting the session key failed: ${String(error)}`),
        ),
      );

      const sessionId = `sess_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
      const workspaceHandle: WorkspaceHandle | undefined =
        workspace && input.workspaceProvider !== undefined
          ? yield* input.workspaceProvider.provision({ sessionId })
          : undefined;

      yield* input.engine.create({
        id: sessionId,
        userId,
        prompt,
        hostOrigin: input.hostOrigin,
        apiKey,
        workspace: workspaceHandle,
      });

      return {
        sessionId,
        prompt,
        status: "idle" as const,
        createdAt: new Date().toISOString(),
      };
    }),

  send: ({ userId, sessionId, text }) =>
    Effect.gen(function* () {
      const session = yield* owned(input.engine, userId, sessionId);
      input.engine.send(session, text);
      return { accepted: true };
    }),

  steer: ({ userId, sessionId, text }) =>
    Effect.gen(function* () {
      const session = yield* owned(input.engine, userId, sessionId);
      if (input.engine.status(session).status === "working") {
        input.engine.steer(session, text);
      } else {
        input.engine.send(session, text);
      }
      return { accepted: true };
    }),

  status: ({ userId, sessionId }) =>
    Effect.gen(function* () {
      const session = yield* owned(input.engine, userId, sessionId);
      return input.engine.status(session);
    }),

  history: ({ userId, sessionId, after, take }) =>
    Effect.gen(function* () {
      const session = yield* owned(input.engine, userId, sessionId);
      return { items: input.engine.history(session, after ?? 0, take ?? 100) };
    }),

  deleteSession: ({ userId, sessionId }) =>
    Effect.sync(() => ({ success: input.engine.remove(sessionId, userId) })),

  list: (userId) =>
    Effect.sync(() =>
      input.engine.list(userId).map((session) => ({
        sessionId: session.id,
        prompt: session.prompt,
        status: input.engine.status(session).status,
        createdAt: session.createdAt.toISOString(),
      })),
    ),
});

function owned(
  engine: LoopEngine,
  userId: string,
  sessionId: string,
): Effect.Effect<ReturnType<LoopEngine["get"]>, SessionNotFound> {
  return Effect.gen(function* () {
    let session: ReturnType<LoopEngine["get"]>;
    try {
      session = engine.get(sessionId);
    } catch {
      return yield* Effect.fail(new SessionNotFound(sessionId));
    }
    if (session.userId !== userId) return yield* Effect.fail(new SessionNotFound(sessionId));
    return session;
  });
}

function loopbackMint(hostOrigin: string) {
  return (input: { reqHeaders: Record<string, string> | Headers; name: string }) =>
    Effect.tryPromise({
      try: async () => {
        const minted = await fetch(`${hostOrigin}/api/rpc/auth/createApiKey`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: hostOrigin,
            ...forwardAuth(input.reqHeaders),
          },
          body: JSON.stringify({ json: { name: input.name } }),
        });
        if (!minted.ok) {
          throw new ModelMisconfigured(`minting the session key failed: HTTP ${minted.status}`);
        }
        const body = (await minted.json()) as { json?: { key?: string } };
        const key = body.json?.key;
        if (key === undefined) throw new ModelMisconfigured("the auth plugin returned no key");
        return key;
      },
      catch: (error) =>
        error instanceof ModelMisconfigured
          ? error
          : new ModelMisconfigured(`minting the session key failed: ${String(error)}`),
    });
}

function forwardAuth(reqHeaders: Record<string, string> | Headers): Record<string, string> {
  const headers: Record<string, string> = {};
  const getter = (reqHeaders as { get?: (name: string) => string | undefined }).get;
  if (typeof getter === "function") {
    for (const name of ["cookie", "authorization", "x-api-key"]) {
      const value = getter.call(reqHeaders, name);
      if (value !== undefined && value !== null) headers[name] = value;
    }
    return headers;
  }
  for (const [key, value] of Object.entries(reqHeaders)) {
    headers[key.toLowerCase()] = value;
  }
  return headers;
}
