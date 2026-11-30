import type {
  DualNetworkConfig,
  RelayerConfig,
  RelayerDualNetworkConfig,
  SessionGasKeyConfig,
  SessionGasKeyDualNetworkConfig,
  SubAccountConfig,
} from "better-near-auth";
import { DEFAULT_DEVICE_LINK_CLIENT_ID } from "better-near-auth";
import type { AuthConfig, AuthNetwork, AuthPermissionStatements } from "./auth-config";
import type { AuthPluginSecrets, AuthPluginVariables } from "./config-schemas";
import { localDevTrustedOrigins } from "./utils";

export function ensureOrigin(value: string): string | null {
  if (/^https?:\/\//i.test(value)) {
    try {
      return new URL(value).origin;
    } catch {
      console.warn(`[Auth] Invalid origin URL: ${value}`);
      return null;
    }
  }
  const isLoopback =
    value === "localhost" ||
    value.startsWith("localhost:") ||
    value === "127.0.0.1" ||
    value.startsWith("127.0.0.1:") ||
    value === "::1" ||
    value.startsWith("[::1]");
  const host = value === "::1" ? "[::1]" : value;
  const withProtocol = isLoopback ? `http://${host}` : `https://${value}`;
  try {
    new URL(withProtocol);
    return withProtocol;
  } catch {
    console.warn(`[Auth] Invalid origin: ${value} (resolved to ${withProtocol})`);
    return null;
  }
}

export function parseTrustedOrigins(
  baseUrlInput?: string,
  trustedOriginsInput?: string[],
): { baseUrl: string; trustedOrigins: string[] } {
  const baseUrl = baseUrlInput ? ensureOrigin(baseUrlInput) : "http://localhost:3000";
  const origins: string[] = [];
  if (baseUrl) origins.push(baseUrl);
  if (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") {
    origins.push(...localDevTrustedOrigins);
  }

  for (const entry of trustedOriginsInput ?? []) {
    const trimmed = entry.trim();
    if (trimmed) {
      const origin = ensureOrigin(trimmed);
      if (origin) origins.push(origin);
    }
  }

  return { baseUrl: baseUrl ?? "http://localhost:3000", trustedOrigins: [...new Set(origins)] };
}

function pickDefined<T extends Record<string, unknown>>(obj: T | undefined): T | undefined {
  if (!obj) return undefined;
  const result = { ...obj };
  for (const key of Object.keys(result)) {
    if (result[key] === undefined) delete result[key];
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export function buildRelayerConfig(
  siwn: Partial<AuthPluginVariables["siwn"]>,
  secrets: AuthPluginSecrets,
): RelayerDualNetworkConfig | undefined {
  if (!siwn.relayer) return undefined;

  function resolveRelayerPrivateKey(
    config: { accountId?: string } | undefined,
    privateKey: string | undefined,
  ): RelayerConfig | undefined {
    const base = pickDefined(config);
    if (!base?.accountId) {
      return base as RelayerConfig | undefined;
    }
    if (!privateKey) {
      throw new Error(
        `Relayer accountId "${base.accountId}" is set but no NEAR_RELAYER_PRIVATE_KEY is configured for its network. ` +
          `Set the secret for that network or remove accountId to use ephemeral mode.`,
      );
    }
    return { ...base, privateKey };
  }

  return {
    mainnet: resolveRelayerPrivateKey(
      siwn.relayer.mainnet,
      secrets.NEAR_RELAYER_PRIVATE_KEY_MAINNET,
    ),
    testnet: resolveRelayerPrivateKey(
      siwn.relayer.testnet,
      secrets.NEAR_RELAYER_PRIVATE_KEY_TESTNET,
    ),
  };
}

export function buildSubAccountConfig(
  siwn: Partial<AuthPluginVariables["siwn"]>,
): DualNetworkConfig<SubAccountConfig> | undefined {
  if (!siwn.subAccount) return undefined;

  return {
    mainnet: pickDefined(siwn.subAccount.mainnet),
    testnet: pickDefined(siwn.subAccount.testnet),
  } as DualNetworkConfig<SubAccountConfig>;
}

export function buildSessionGasKeyConfig(
  siwn: Partial<AuthPluginVariables["siwn"]>,
): SessionGasKeyDualNetworkConfig | undefined {
  if (!siwn.sessionGasKey) return undefined;

  return {
    mainnet: pickDefined(siwn.sessionGasKey.mainnet) as SessionGasKeyConfig | undefined,
    testnet: pickDefined(siwn.sessionGasKey.testnet) as SessionGasKeyConfig | undefined,
  };
}

function networkOf(accountId: string): AuthNetwork {
  return accountId.endsWith(".testnet") ? "testnet" : "mainnet";
}

export function resolveAuthNetwork(variables: AuthPluginVariables): AuthNetwork {
  if (variables.account) return networkOf(variables.account);
  return networkOf(variables.siwn.recipient ?? variables.siwn.recipients?.mainnet ?? "");
}

export function validatePermissionGrants(permissions: AuthPermissionStatements): void {
  const { statements, roles } = permissions;
  for (const [roleName, grants] of Object.entries(roles)) {
    for (const [statement, actions] of Object.entries(grants)) {
      const declared = statements[statement];
      if (!declared) {
        throw new Error(
          `[auth] role "${roleName}" grants statement "${statement}" which is not declared in siwn.permissions.statements — declare it or remove the grant`,
        );
      }
      for (const action of actions) {
        if (!declared.includes(action)) {
          throw new Error(
            `[auth] role "${roleName}" grants action "${statement}:${action}" which is not in the declared actions for "${statement}" (${declared.join(", ")})`,
          );
        }
      }
    }
  }
}

export function normalizeAuthConfig(
  variables: AuthPluginVariables,
  secrets: AuthPluginSecrets,
): { authConfig: AuthConfig; apiKeyHeaders: string[] } {
  const { baseUrl, trustedOrigins } = parseTrustedOrigins(
    variables.baseUrl,
    variables.trustedOrigins,
  );

  const relayer = buildRelayerConfig(variables.siwn, secrets);
  const sessionGasKey = buildSessionGasKeyConfig(variables.siwn);
  const subAccount = buildSubAccountConfig(variables.siwn);
  const permissions = variables.siwn.permissions;
  validatePermissionGrants(permissions);
  const commonSiwn = {
    apiKey: variables.siwn.apiKey,
    rpcUrl: variables.siwn.rpcUrl,
    readRpcUrl: variables.siwn.readRpcUrl,
    relayer,
    sessionGasKey,
    subAccount,
    permissions,
  };

  const siwn =
    variables.siwn.recipients !== undefined
      ? {
          recipients: {
            mainnet: variables.siwn.recipients.mainnet,
            testnet: variables.siwn.recipients.testnet,
          },
          ...commonSiwn,
        }
      : {
          recipient: variables.siwn.recipient,
          ...commonSiwn,
        };

  const authConfig: AuthConfig = {
    secret: secrets.BETTER_AUTH_SECRET,
    baseUrl,
    network: resolveAuthNetwork(variables),
    organizationMembershipLimit: variables.organizationMembershipLimit,
    requireEmailVerificationOnInvitation: variables.requireEmailVerificationOnInvitation,
    trustedOrigins,
    // Derived from the served origin, not NODE_ENV: the published bundle bakes
    // NODE_ENV at build time (#635), so localhost ran with production cookie
    // settings — secure cookies plus the 5-minute cookie cache — and sessions
    // silently dropped on plain http. https-vs-not is the actual condition the
    // cookie settings care about.
    isProduction: new URL(baseUrl).protocol === "https:",
    rateLimit: variables.rateLimit,
    ipAddress: variables.ipAddress,
    crossSubDomainCookies: variables.crossSubDomainCookies,
    socialProviders: {
      github: {
        clientId: variables.socialProviders?.github?.clientId,
        clientSecret: secrets.GITHUB_CLIENT_SECRET,
      },
      google: {
        clientId: variables.socialProviders?.google?.clientId,
        clientSecret: secrets.GOOGLE_CLIENT_SECRET,
      },
    },
    passkey: variables.passkey,
    referral: variables.referral,
    deviceLink: { clientId: variables.deviceLink?.clientId ?? DEFAULT_DEVICE_LINK_CLIENT_ID },
    phoneNumber:
      secrets.TWILIO_ACCOUNT_SID && secrets.TWILIO_AUTH_TOKEN && secrets.TWILIO_PHONE_NUMBER
        ? {
            twilio: {
              accountSid: secrets.TWILIO_ACCOUNT_SID,
              authToken: secrets.TWILIO_AUTH_TOKEN,
              phoneNumber: secrets.TWILIO_PHONE_NUMBER,
            },
          }
        : undefined,
    siwn: {
      ...siwn,
      apiKey: secrets.FASTNEAR_API_KEY,
    },
    email: variables.email?.from
      ? {
          from: variables.email.from,
        }
      : undefined,
  };

  return { authConfig, apiKeyHeaders: variables.apiKeyHeaders ?? ["x-api-key"] };
}
