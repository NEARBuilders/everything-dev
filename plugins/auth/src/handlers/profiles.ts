import type { Implementer } from "@orpc/server";
import type { ContractType } from "../contract";
import type { AuthHandlerContext } from "../middleware";
import { mapDomainError } from "../services/domain-errors";
import { ProfileService } from "../services/profiles";

export function createProfileHandlers(builder: Implementer<ContractType, AuthHandlerContext>) {
  return {
    getPublicProfile: builder.getPublicProfile.effect(function* ({ input }) {
      const profiles = yield* ProfileService;
      return yield* mapDomainError(profiles.getPublicProfile(input.accountId));
    }),
  };
}
