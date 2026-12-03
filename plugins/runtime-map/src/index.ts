import { Effect, Layer } from "effect";
import { createPlugin } from "every-plugin";
import { z } from "zod";
import { contract } from "./contract";
import { ContextSchema } from "./lib/context";
import { RuntimeMapClient, RuntimeMapService } from "./service";

export default createPlugin({
  variables: z.object({}),

  secrets: z.object({}),

  context: ContextSchema,

  contract,

  initialize: () =>
    Effect.gen(function* () {
      yield* Effect.logInfo("[RuntimeMap] Services Initialized");
      return Layer.succeed(RuntimeMapClient, new RuntimeMapService());
    }),

  createRouter: (builder) => ({
    ping: builder.ping.effect(function* () {
      const service = yield* RuntimeMapClient;
      return yield* service.ping();
    }),
  }),
});
