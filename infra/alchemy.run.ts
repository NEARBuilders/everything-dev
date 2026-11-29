import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";

// The base runtime's CDN domain (cdn.everything.dev); a sovereign base overrides it via env.
export const BUNDLE_CDN_DOMAIN = process.env.BOS_BUNDLE_CDN_DOMAIN ?? "cdn.everything.dev";

const bucketName = process.env.BOS_STORAGE_BUCKET ?? "everything-bundles";

// KEEP: the stack name is Alchemy's state namespace. The deployed bucket and token
// are recorded under it, so a rename makes Alchemy see an empty stack and recreate both.
export default Alchemy.Stack(
  "CityNodeInfra",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- alchemy's Stack types resource yields as unknown
  Effect.gen(function* () {
    const { accountId } = yield* Cloudflare.CloudflareEnvironment;

    const bucket = yield* Cloudflare.R2.Bucket("Bundles", {
      name: bucketName,
      domains: [{ name: BUNDLE_CDN_DOMAIN }],
    }).pipe(RemovalPolicy.retain());

    const s3Token = yield* Cloudflare.ApiToken.AccountApiToken("BundlesS3", {
      name: "everything-bundles-s3",
      accountId,
      policies: Output.map(bucket.id, (bucketId) => [
        {
          effect: "allow" as const,
          permissionGroups: [
            "Workers R2 Storage Bucket Item Read",
            "Workers R2 Storage Bucket Item Write",
          ],
          resources: {
            // accountId/bucketId are alchemy Output proxies at code time;
            // String() would capture the proxy, not the resolved value.
            // eslint-disable-next-line typescript/restrict-template-expressions
            [`com.cloudflare.edge.r2.bucket.${accountId}/${bucketId}`]: "*",
          },
        },
      ]),
    });

    return {
      bucketName,
      domain: BUNDLE_CDN_DOMAIN,
      s3Endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      s3Region: "auto",
      s3AccessKeyId: s3Token.tokenId,
      s3SecretAccessKey: s3Token.value,
    };
  }),
);
