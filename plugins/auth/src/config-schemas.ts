import { DEFAULT_DEVICE_LINK_CLIENT_ID } from "better-near-auth";
import { z } from "zod";
import { onboardConfigSchema } from "./onboard-config";
export const API_KEY_CONFIG_IDS = ["user-keys", "org-keys"] as const;

export const subAccountNetworkSchema = z.object({
  parentAccount: z.string().optional(),
  parentHasFullAccess: z.boolean().optional(),
  minDeposit: z.string().optional(),
  deploy: z
    .object({
      fromPublished: z
        .object({
          accountId: z.string().optional(),
          codeHash: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
  init: z
    .object({
      methodName: z.string(),
      args: z.record(z.string(), z.any()).optional(),
    })
    .optional(),
});

export const relayerNetworkSchema = z.object({
  accountId: z.string().optional(),
  whitelistedContracts: z.array(z.string()).optional(),
  maxGasPerTransaction: z.string().optional(),
  maxDepositPerTransaction: z.string().optional(),
});

export const sessionGasKeyNetworkSchema = z.object({
  receiverId: z.string(),
  methodNames: z.array(z.string()).optional(),
  fundAmount: z.string().optional(),
  topUpThreshold: z.string().optional(),
  maxFundPerUser: z.string().optional(),
  numNonces: z.number().optional(),
});

export const permissionsSchema = z.object({
  statements: z.record(z.string(), z.array(z.string())),
  areas: z.array(z.string()).optional(),
  roles: z
    .record(z.string(), z.record(z.string(), z.array(z.string())))
    .refine((roles) => ["owner", "admin", "member"].every((name) => name in roles), {
      message:
        "roles must declare owner, admin, and member — Better Auth assigns the owner role on organization creation and the plugin's member routes expect all three",
    }),
});

export const authSiwnBaseSchema = z.object({
  apiKey: z.string().optional(),
  rpcUrl: z.string().optional(),
  readRpcUrl: z.string().optional(),
  relayer: z
    .object({
      mainnet: relayerNetworkSchema.optional(),
      testnet: relayerNetworkSchema.optional(),
    })
    .optional(),
  sessionGasKey: z
    .object({
      mainnet: sessionGasKeyNetworkSchema.optional(),
      testnet: sessionGasKeyNetworkSchema.optional(),
    })
    .optional(),
  subAccount: z
    .object({
      mainnet: subAccountNetworkSchema.optional(),
      testnet: subAccountNetworkSchema.optional(),
    })
    .optional(),
  permissions: permissionsSchema,
});

export const authSiwnRecipientSchema = authSiwnBaseSchema.extend({
  recipient: z.string(),
  recipients: z.never().optional(),
});

export const authSiwnRecipientsSchema = authSiwnBaseSchema.extend({
  recipient: z.never().optional(),
  recipients: z.object({
    mainnet: z.string(),
    testnet: z.string(),
  }),
});

export const authVariablesSchema = z.object({
  account: z.string().optional(),
  baseUrl: z.string().optional(),
  trustedOrigins: z.array(z.string()).optional(),
  apiKeyHeaders: z.array(z.string()).default(["x-api-key"]),
  organizationMembershipLimit: z
    .union([z.number().int().positive(), z.null(), z.literal(false)])
    .optional(),
  requireEmailVerificationOnInvitation: z.boolean().optional(),
  profile: z
    .object({
      sections: z
        .array(
          z.object({
            id: z.string().min(1),
            title: z.string().optional(),
            remote: z.string().min(1),
            expose: z.string().min(1),
            namedExport: z.string().min(1),
          }),
        )
        .optional(),
    })
    .optional(),
  abuseControl: z
    .object({
      rateLimits: z
        .object({
          createOrganization: z
            .object({ window: z.number().int().positive(), max: z.number().int().positive() })
            .optional(),
          createOnboardingCode: z
            .object({ window: z.number().int().positive(), max: z.number().int().positive() })
            .optional(),
          redeemOnboardingCode: z
            .object({ window: z.number().int().positive(), max: z.number().int().positive() })
            .optional(),
        })
        .optional(),
    })
    .optional(),
  socialProviders: z
    .object({
      github: z
        .object({
          clientId: z.string().optional(),
        })
        .optional(),
      google: z
        .object({
          clientId: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
  passkey: z
    .object({
      rpID: z.string().optional(),
      rpName: z.string().optional(),
      origin: z.string().optional(),
      gatewayOrigins: z
        .object({
          mainnet: z.array(z.string()).optional(),
          testnet: z.array(z.string()).optional(),
        })
        .optional(),
    })
    .optional(),
  siwn: z.union([authSiwnRecipientSchema, authSiwnRecipientsSchema]),
  referral: z
    .object({
      maskReferredUserEmail: z.boolean().optional(),
      steps: z
        .array(z.string().trim().min(1))
        .refine((steps) => !steps.includes("sign_up"), {
          message: '"sign_up" is reserved for the automatic signup step',
        })
        .optional(),
    })
    .optional(),
  deviceLink: z
    .object({
      clientId: z.string().min(1).default(DEFAULT_DEVICE_LINK_CLIENT_ID),
    })
    .optional(),
  email: z
    .object({
      from: z.string(),
    })
    .optional(),
  onboard: onboardConfigSchema.optional(),
  rateLimit: z
    .object({
      enabled: z.boolean().optional(),
      window: z.number().int().positive().optional(),
      max: z.number().int().positive().optional(),
      storage: z.enum(["memory", "database"]).optional(),
    })
    .optional(),
  ipAddress: z
    .object({
      ipAddressHeaders: z.array(z.string()).optional(),
      trustedProxies: z.array(z.string()).optional(),
    })
    .optional(),
  crossSubDomainCookies: z
    .object({
      enabled: z.boolean(),
      domain: z
        .string()
        .trim()
        .regex(
          /^\.[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i,
          'must be a dot-prefixed registrable domain (e.g. ".example.com")',
        )
        .optional(),
    })
    .refine((cookies) => !cookies.enabled || cookies.domain !== undefined, {
      message:
        "domain is required when crossSubDomainCookies is enabled — siblings can only send a cookie scoped to a named domain",
    })
    .optional(),
});

export const authSecretsSchema = z.object({
  AUTH_DATABASE_URL: z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (value) return value;
      // Fail closed in production (issues #803/#804): an unset URL here
      // silently bound a deployed host to a fresh, empty PGlite auth DB —
      // every user signs in as a brand-new identity and orgs/memberships
      // appear missing. The zero-config default stays dev-only; an operator
      // running pglite in production deliberately can set
      // AUTH_ALLOW_PGLITE_DEFAULT=1.
      if (process.env.NODE_ENV === "production" && process.env.AUTH_ALLOW_PGLITE_DEFAULT !== "1") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "AUTH_DATABASE_URL is unset in a production host — refusing to bind auth to a fresh, empty PGlite data dir. Set AUTH_DATABASE_URL to a postgres:// URL (or AUTH_ALLOW_PGLITE_DEFAULT=1 to accept the local default deliberately).",
        });
        return z.NEVER;
      }
      return "pglite:.bos/db/auth";
    })
    .describe(
      "Database connection string. pglite: is a persistent local data dir (.bos/db/<workspace>; dev-only default); postgres:// for production or shared access.",
    ),
  BETTER_AUTH_SECRET: z.string(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  FASTNEAR_API_KEY: z.string().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_PHONE_NUMBER: z.string().optional(),
  NEAR_RELAYER_PRIVATE_KEY_MAINNET: z.string().optional(),
  NEAR_RELAYER_PRIVATE_KEY_TESTNET: z.string().optional(),
  NEAR_INTENTS_AGENT_API_KEY: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  AUTH_BOOTSTRAP_ADMIN_API_KEY: z
    .string()
    .optional()
    .describe(
      "Dev/test-only: boot the instance with a platform admin + API key carrying this exact secret, " +
        "so regression fixtures can seed through the admin routes. Never set in production.",
    ),
});

export type AuthPluginVariables = z.infer<typeof authVariablesSchema>;
export type AuthPluginSecrets = z.infer<typeof authSecretsSchema>;
