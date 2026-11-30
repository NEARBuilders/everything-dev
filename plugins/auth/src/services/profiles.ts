import { getImageUrl } from "better-near-auth";
import { eq } from "drizzle-orm";
import { Context, Effect } from "effect";
import { attemptAuth, attemptDb } from "../attempts";
import type { InferOutput } from "../contract";
import * as schema from "../db/schema";
import type { PluginServices } from "../service-types";
import { type AuthFailure, isAuthFailure } from "./domain-errors";

type Auth = PluginServices["auth"];
type Db = PluginServices["db"];

export class ProfileService extends Context.Service<
  ProfileService,
  {
    getPublicProfile: (
      accountId: string,
    ) => Effect.Effect<InferOutput<"getPublicProfile">, AuthFailure>;
  }
>()("auth/ProfileService") {}

export const buildProfileService = ({ auth, db }: { auth: Auth; db: Db }) => ({
  getPublicProfile: (accountId: string) =>
    Effect.gen(function* () {
      const linked = yield* attemptDb(() =>
        db.query.nearAccount.findFirst({
          where: eq(schema.nearAccount.accountId, accountId),
        }),
      );
      if (!linked) return null;

      const profile = yield* attemptAuth(() =>
        auth.api.getSiwnProfile({ body: { accountId } }),
      ).pipe(
        Effect.catch((error) => (isAuthFailure(error) ? Effect.succeed(null) : Effect.fail(error))),
      );

      return {
        accountId,
        name: profile?.name ?? null,
        image: profile?.image ? getImageUrl(profile.image) : null,
        description: profile?.description ?? null,
      };
    }),
});
