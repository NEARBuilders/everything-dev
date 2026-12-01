import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { attemptDb } from "../attempts";
import * as schema from "../db/schema";
import { type NearNetwork, normalizeNearAccountId } from "../near-invitations";
import type { PluginServices } from "../service-types";
import {
  InvalidNearAccountId,
  MemberTargetAmbiguous,
  NearAccountNotSignedIn,
} from "./domain-errors";

export interface MemberTarget {
  userId?: string;
  nearAccountId?: string;
  nearNetwork?: NearNetwork;
}

export const resolveMemberUserId = Effect.fn("resolveMemberUserId")(function* (
  db: PluginServices["db"],
  target: MemberTarget,
) {
  if (!!target.userId === !!target.nearAccountId) {
    return yield* new MemberTargetAmbiguous({
      message: "Provide either a user id or a NEAR account id",
    });
  }
  if (target.userId) {
    if (target.nearNetwork !== undefined) {
      return yield* new MemberTargetAmbiguous({
        message: "A NEAR network can only be supplied with a NEAR account id",
      });
    }
    return target.userId;
  }
  const accountId = normalizeNearAccountId(target.nearAccountId ?? "");
  if (!accountId) {
    return yield* new InvalidNearAccountId({
      message: `"${target.nearAccountId}" is not a valid NEAR account id`,
    });
  }
  const network = target.nearNetwork ?? (accountId.endsWith(".testnet") ? "testnet" : "mainnet");
  const linked = yield* attemptDb(() =>
    db.query.nearAccount.findFirst({
      columns: { userId: true },
      where: and(
        eq(schema.nearAccount.accountId, accountId),
        eq(schema.nearAccount.network, network),
      ),
    }),
  );
  if (!linked) {
    return yield* new NearAccountNotSignedIn({
      message: `${accountId} has never signed in on ${network}. Ask them to sign in once, or send an invite instead.`,
      accountId,
    });
  }
  return linked.userId;
});
