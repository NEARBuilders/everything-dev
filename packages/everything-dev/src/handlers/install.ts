import { Effect } from "effect";
import { MISSING_CONFIG_MESSAGE } from "../config";
import type { InstallResult } from "../contract";
import { ResolutionSessionService } from "../services/resolution/session";
import { installWorkspace } from "../services/workspace/install";
import type { BosBuilder } from "./shared";

export function registerInstall(builder: BosBuilder) {
  return {
    install: builder.install.effect(function* (_opts, input) {
      const session = yield* ResolutionSessionService;
      const mode = input.check ? "check" : "full";
      if (!session?.config) {
        return {
          status: "error" as const,
          mode,
          error: MISSING_CONFIG_MESSAGE,
        } satisfies InstallResult;
      }
      const config = session.config;
      return yield* Effect.tryPromise({
        try: async (): Promise<InstallResult> => {
          const result = await installWorkspace({ configDir: session.root, mode });
          return {
            ...result,
            status:
              mode === "check"
                ? result.drift.length > 0
                  ? ("drift" as const)
                  : ("clean" as const)
                : ("installed" as const),
            mode,
            release: config.release ?? null,
          } satisfies InstallResult;
        },
        catch: (cause): InstallResult => ({
          status: "error",
          mode,
          error: cause instanceof Error ? cause.message : "Unknown error",
        }),
      });
    }),
  };
}
