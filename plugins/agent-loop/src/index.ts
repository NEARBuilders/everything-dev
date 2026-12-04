import { OpenAiClient, OpenAiLanguageModel } from "@effect/ai-openai";
import { ORPCError } from "@orpc/server";
import { LanguageModel } from "effect/ai";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { createPlugin } from "every-plugin";
import { z } from "zod";
import { contract } from "./contract";
import { LoopEngine } from "./engine";
import { ContextSchema } from "./lib/context";
import type { PluginsClient } from "./lib/plugins-client.gen";
import { AgentLoopService, loopServiceLive, ModelMisconfigured } from "./service";
import { dockerWorkspaceProvider, WorkspaceError } from "./workspace";

/**
 * The agent loop substrate (plan 091): hosted sessions whose tools are the
 * runtime's own MCP surface, driven by an OpenAI-compatible model. Sessions
 * act as the calling namespace — their authority is a fresh scoped api_ key
 * minted at creation, so the blast radius is one namespace (ADR 0064). With
 * `workspace: true` the session also gets a lease-scoped sandbox container
 * (plan 092) whose local legs — init, compose, verify — become session
 * tools.
 */
export default createPlugin.withPlugins<PluginsClient>()({
  variables: z.object({
    baseUrl: z
      .url()
      .default("https://api.openai.com/v1")
      .describe("OpenAI-compatible base URL for the model"),
    model: z.string().min(1).default("gpt-4o-mini").describe("Model id the endpoint understands"),
    hostOrigin: z
      .url()
      .default("http://localhost:4100")
      .describe("Origin serving the runtime's /api/mcp"),
  }),

  secrets: z.object({
    AI_API_KEY: z
      .string()
      .default("sk-dev-placeholder")
      .describe("API key for the OpenAI-compatible model endpoint"),
  }),

  context: ContextSchema,

  contract,

  initialize: (config) =>
    Effect.gen(function* () {
      const built = yield* Layer.build(
        OpenAiLanguageModel.layer({ model: config.variables.model }).pipe(
          Layer.provide(
            OpenAiClient.layer({
              apiKey: Redacted.make(config.secrets.AI_API_KEY),
              apiUrl: config.variables.baseUrl,
            }),
          ),
          Layer.provide(FetchHttpClient.layer),
        ),
      );
      const languageModel = Context.getUnsafe(built, LanguageModel.LanguageModel);

      const service = loopServiceLive({
        engine: new LoopEngine(languageModel),
        hostOrigin: config.variables.hostOrigin,
        workspaceProvider: dockerWorkspaceProvider({ rootDir: ".bos/agent-loop-workspaces" }),
      });

      return Layer.mergeAll(
        Layer.succeed(AgentLoopService, service),
        Layer.succeed(LanguageModel.LanguageModel, languageModel),
      );
    }),

  createRouter: (builder) => ({
    sessionCreate: builder.sessionCreate.effect(function* ({ input, context, errors }) {
      if (!context.userId) {
        return yield* Effect.fail(errors.UNAUTHORIZED());
      }
      const service = yield* AgentLoopService;
      return yield* service
        .createSession({
          userId: context.userId,
          prompt: input.prompt,
          reqHeaders: context.reqHeaders ?? {},
          workspace: input.workspace,
        })
        .pipe(
          Effect.mapError((error) => {
            if (error instanceof ModelMisconfigured) {
              return errors.MODEL_NOT_CONFIGURED({ message: error.message });
            }
            if (error instanceof WorkspaceError) {
              return errors.WORKSPACE_UNAVAILABLE({ message: error.message });
            }
            return new ORPCError("INTERNAL_SERVER_ERROR", { message: error.message });
          }),
        );
    }),

    sessionSend: builder.sessionSend.effect(function* ({ input, context, errors }) {
      if (!context.userId) return yield* Effect.fail(errors.UNAUTHORIZED());
      const service = yield* AgentLoopService;
      return yield* service
        .send({ userId: context.userId, sessionId: input.sessionId, text: input.text })
        .pipe(
          Effect.mapError(() =>
            errors.NOT_FOUND({ message: `Session ${input.sessionId} not found` }),
          ),
        );
    }),

    sessionSteer: builder.sessionSteer.effect(function* ({ input, context, errors }) {
      if (!context.userId) return yield* Effect.fail(errors.UNAUTHORIZED());
      const service = yield* AgentLoopService;
      return yield* service
        .steer({ userId: context.userId, sessionId: input.sessionId, text: input.text })
        .pipe(
          Effect.mapError(() =>
            errors.NOT_FOUND({ message: `Session ${input.sessionId} not found` }),
          ),
        );
    }),

    sessionStatus: builder.sessionStatus.effect(function* ({ input, context, errors }) {
      if (!context.userId) return yield* Effect.fail(errors.UNAUTHORIZED());
      const service = yield* AgentLoopService;
      return yield* service
        .status({ userId: context.userId, sessionId: input.sessionId })
        .pipe(
          Effect.mapError(() =>
            errors.NOT_FOUND({ message: `Session ${input.sessionId} not found` }),
          ),
        );
    }),

    sessionHistory: builder.sessionHistory.effect(function* ({ input, context, errors }) {
      if (!context.userId) return yield* Effect.fail(errors.UNAUTHORIZED());
      const service = yield* AgentLoopService;
      return yield* service
        .history({
          userId: context.userId,
          sessionId: input.sessionId,
          after: input.after,
          take: input.take,
        })
        .pipe(
          Effect.mapError(() =>
            errors.NOT_FOUND({ message: `Session ${input.sessionId} not found` }),
          ),
        );
    }),

    sessionDelete: builder.sessionDelete.effect(function* ({ input, context, errors }) {
      if (!context.userId) return yield* Effect.fail(errors.UNAUTHORIZED());
      const service = yield* AgentLoopService;
      return yield* service.deleteSession({ userId: context.userId, sessionId: input.sessionId });
    }),

    sessionList: builder.sessionList.effect(function* ({ context, errors }) {
      if (!context.userId) return yield* Effect.fail(errors.UNAUTHORIZED());
      const service = yield* AgentLoopService;
      const sessions = yield* service.list(context.userId);
      return { sessions };
    }),
  }),
});
