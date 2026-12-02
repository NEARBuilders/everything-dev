import { Effect } from "effect";
import { runCapabilityAdd } from "../services/capability-recipes";
import { PluginAdminError, PluginAdminService } from "../services/plugins-admin";
import { ResolutionSessionService } from "../services/resolution/session";
import { formatUnknownError } from "../utils/errors";
import type { BosBuilder } from "./shared";

export function registerCapability(builder: BosBuilder) {
  return {
    capabilityAdd: builder.capabilityAdd.effect(function* (_opts, input) {
      const session = yield* ResolutionSessionService;
      if (!session?.config) {
        return {
          status: "error" as const,
          capability: input.capability,
          error: "no resolved config in this directory — run inside a project with bos.app.ts",
        };
      }
      const admin = yield* PluginAdminService;
      return yield* Effect.tryPromise({
        try: () =>
          runCapabilityAdd(input.capability, {
            projectDir: session.root,
            composePlugin: (key) => Effect.runPromise(admin.add(session, { key })),
          }),
        catch: (cause) =>
          new PluginAdminError({
            message: `capability ${input.capability} failed: ${formatUnknownError(cause)}`,
            cause,
          }),
      }).pipe(
        Effect.catch((error) =>
          Effect.succeed({
            status: "error" as const,
            capability: input.capability,
            error: error.message,
          }),
        ),
      );
    }),
  };
}
