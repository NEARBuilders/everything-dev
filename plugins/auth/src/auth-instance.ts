import { apiKey } from "@better-auth/api-key";
import { passkey } from "@better-auth/passkey";
import { betterAuthReferral } from "@marinedotsh/better-auth-referral";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import {
  admin,
  anonymous,
  deviceAuthorization,
  haveIBeenPwned,
  lastLoginMethod,
  organization,
  phoneNumber,
} from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { DEFAULT_DEVICE_LINK_CLIENT_ID, type SIWNPluginOptions, siwn } from "better-near-auth";
import { gt } from "drizzle-orm";
import { apiKeyDefaultConfig } from "./api-key-default-config";
import type {
  AuthConfig,
  AuthCrossSubDomainCookiesConfig,
  AuthIpAddressConfig,
  AuthPermissionStatements,
  AuthRateLimitConfig,
} from "./auth-config";
import { custody } from "./custody";
import type { Database as AuthDatabase } from "./db/layer";
import * as schema from "./db/schema";
import { BOS_CLI_CLIENT_ID, deviceLink } from "./device-link";
import { emailVisibility } from "./email-visibility";
import {
  isNearInvitation,
  isNearNetwork,
  nearInvitationEmail,
  nearInvitations,
  normalizeNearAccountId,
} from "./near-invitations";
import { createOrganizationMembershipPolicy } from "./organization-membership-policy";
import {
  createPasskeySignUpUser,
  passkeyAuthenticatorSelection,
  passkeySignUp,
  requireUserVerifiedSignIn,
  requireWalletCapablePasskey,
} from "./passkey-sign-up";
import {
  activateDefaultOrganizationForSession,
  ensurePersonalOrganization,
  mirrorSessionOrganizationChoice,
} from "./personal-organization";
import { attributeReferralOnUserCreate, referralSignupGuard } from "./referral-signup";
import { setEmail } from "./set-email";
import type { OrgPermissionAuth } from "./utils";

function buildOrganizationAccess(permissions: AuthPermissionStatements) {
  const ac = createAccessControl(permissions.statements);
  const roles = Object.fromEntries(
    Object.entries(permissions.roles).map(([name, grants]) => [name, ac.newRole(grants)]),
  );
  return { ac, roles };
}

export function isRecipientsConfig(config: SIWNPluginOptions): config is SIWNPluginOptions & {
  recipients: { mainnet: string; testnet: string };
} {
  return "recipients" in config && config.recipients !== undefined;
}

export interface PasskeyRelyingPartyOptions {
  rpID: string;
  rpName: string;
  origin: string[];
}

function normalizeOrigin(value: string): string {
  try {
    if (/^https?:\/\//i.test(value)) {
      return new URL(value).origin;
    }
    const hostname = new URL(`https://${value}`).hostname;
    const protocol = hostname === "localhost" || hostname === "127.0.0.1" ? "http" : "https";
    return new URL(`${protocol}://${value}`).origin;
  } catch {
    throw new Error(`Invalid passkey origin value: "${value}". Must be a valid URL or hostname.`);
  }
}

function normalizeRpId(value: string): string {
  try {
    const hostname = /^https?:\/\//i.test(value)
      ? new URL(value).hostname
      : new URL(`https://${value}`).hostname;
    if (!hostname) {
      throw new TypeError("Missing hostname");
    }
    return hostname;
  } catch {
    throw new Error(`Invalid passkey RP ID value: "${value}". Must be a valid domain or URL.`);
  }
}

function isLocalOrigin(origin: string): boolean {
  const hostname = new URL(origin).hostname;
  return hostname === "localhost" || hostname === "127.0.0.1";
}

export function resolvePasskeyRelyingPartyOptions(
  config: Pick<AuthConfig, "baseUrl" | "passkey" | "network">,
): PasskeyRelyingPartyOptions {
  const passkey = config.passkey;
  const origin = normalizeOrigin(passkey?.origin?.trim() || config.baseUrl);
  const localDev = isLocalOrigin(origin) && process.env.PASSKEY_RPID === undefined;
  const rpID =
    !localDev && passkey?.rpID?.trim()
      ? normalizeRpId(passkey.rpID.trim())
      : new URL(origin).hostname;
  const rpName = passkey?.rpName?.trim() || "Everything Dev";
  const gatewayOrigins = (passkey?.gatewayOrigins?.[config.network ?? "mainnet"] ?? [])
    .map((value) => value.trim())
    .filter(Boolean)
    .map(normalizeOrigin);

  return { rpID, rpName, origin: [...new Set([origin, ...gatewayOrigins])] };
}

/**
 * Maps the authored rateLimit variables to better-auth's option shape,
 * passing only the fields the deployment set — absent fields fall through to
 * better-auth's own defaults (#688).
 */
export function compactRateLimit(
  rateLimit: AuthRateLimitConfig | undefined,
): { rateLimit: Record<string, unknown> } | Record<string, never> {
  if (!rateLimit) return {};
  const mapped = Object.fromEntries(
    Object.entries({
      enabled: rateLimit.enabled,
      window: rateLimit.window,
      max: rateLimit.max,
      storage: rateLimit.storage,
    }).filter(([, value]) => value !== undefined),
  );
  return Object.keys(mapped).length > 0 ? { rateLimit: mapped } : {};
}

export function compactIpAddress(
  ipAddress: AuthIpAddressConfig | undefined,
): { ipAddressHeaders: string[] } & { trustedProxies?: string[] } {
  return {
    ipAddressHeaders: ipAddress?.ipAddressHeaders ?? [],
    ...(ipAddress?.trustedProxies?.length ? { trustedProxies: ipAddress.trustedProxies } : {}),
  };
}

/**
 * Maps the authored crossSubDomainCookies variables to better-auth's advanced
 * option shape, emitting the block only when enabled so absent config leaves
 * better-auth's cookie behavior untouched (#668). A disabled block drops the
 * domain too — better-auth reads it only when enabled. Without a domain,
 * better-auth falls back to the root domain of the base URL.
 */
export function compactCrossSubDomainCookies(
  cookies: AuthCrossSubDomainCookiesConfig | undefined,
): { crossSubDomainCookies?: { enabled: boolean; domain?: string } } {
  if (!cookies?.enabled) return {};
  return {
    crossSubDomainCookies: {
      enabled: cookies.enabled,
      ...(cookies.domain !== undefined ? { domain: cookies.domain } : {}),
    },
  };
}

export function buildSiwnOptions(config: AuthConfig): Parameters<typeof siwn>[0] {
  const relyingParty = resolvePasskeyRelyingPartyOptions(config);
  const base = {
    passkeyWalletNetwork: config.network ?? "mainnet",
    passkeyWalletRelyingParty: { rpID: relyingParty.rpID, origins: relyingParty.origin },
    apiKey: config.siwn.apiKey,
    rpcUrl: config.siwn.rpcUrl,
    readRpcUrl: config.siwn.readRpcUrl,
    relayer: config.siwn.relayer,
    sessionGasKey: config.siwn.sessionGasKey,
    subAccount: config.siwn.subAccount,
  };

  if (isRecipientsConfig(config.siwn)) {
    return {
      ...base,
      recipients: {
        mainnet: config.siwn.recipients.mainnet,
        testnet: config.siwn.recipients.testnet,
      },
    };
  }

  return {
    ...base,
    recipient: config.siwn.recipient,
  };
}

async function sendEmail(
  { to, subject, text, html }: { to: string; subject: string; text: string; html?: string },
  emailApiKey?: string,
  from?: string,
) {
  if (!emailApiKey || !from) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Email delivery is not configured (RESEND_API_KEY and email.from required)");
    }
    console.log(`\n📧 [Email Preview — not configured] ===`);
    console.log(`To: ${to}`);
    console.log(`From: ${from ?? "(not configured)"}`);
    console.log(`Subject: ${subject}`);
    console.log(`----------------------------------------------------------------`);
    console.log(text);
    console.log(`================================================================\n`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${emailApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to, subject, text, ...(html ? { html } : {}) }),
  });
  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Resend error ${res.status}: ${errorText}`);
  }
}

async function sendSMS(
  { phoneNumber, code }: { phoneNumber: string; code: string },
  twilio?: { accountSid: string; authToken: string; phoneNumber: string },
) {
  if (twilio) {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${twilio.accountSid}/Messages.json`;
    const body = new URLSearchParams({
      To: phoneNumber,
      From: twilio.phoneNumber,
      Body: `Your verification code is: ${code}`,
    });
    const res = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: `Basic ${btoa(`${twilio.accountSid}:${twilio.authToken}`)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Twilio error ${res.status}: ${text}`);
    }
    return;
  }

  console.log(`\n📱 [SMS Preview] ================================================`);
  console.log(`To: ${phoneNumber}`);
  console.log(`Code: ${code}`);
  console.log(`Message: Your verification code is: ${code}`);
  console.log(`================================================================\n`);
}

export function createAuthInstance(
  config: AuthConfig,
  db: AuthDatabase,
  secrets?: { email?: { resend?: string } },
) {
  const { ac: orgAc, roles: orgRoles } = buildOrganizationAccess(config.siwn.permissions);
  const emailApiKey = secrets?.email?.resend;
  const emailConfig = config.email;
  const passkeyOptions = resolvePasskeyRelyingPartyOptions(config);
  const twilioConfig = config.phoneNumber?.twilio;
  const githubConfig = config.socialProviders?.github;
  const googleConfig = config.socialProviders?.google;
  const socialProviders: Record<string, { clientId: string; clientSecret: string }> = {};
  if (githubConfig?.clientId && githubConfig.clientSecret) {
    socialProviders.github = {
      clientId: githubConfig.clientId,
      clientSecret: githubConfig.clientSecret,
    };
  }
  if (googleConfig?.clientId && googleConfig.clientSecret) {
    socialProviders.google = {
      clientId: googleConfig.clientId,
      clientSecret: googleConfig.clientSecret,
    };
  }
  const network = config.network ?? "mainnet";
  const siwnOptions = buildSiwnOptions(config);
  const membershipPolicy = createOrganizationMembershipPolicy(config.organizationMembershipLimit);
  const deviceClientIds = new Set([
    config.deviceLink?.clientId ?? DEFAULT_DEVICE_LINK_CLIENT_ID,
    BOS_CLI_CLIENT_ID,
  ]);
  const mainnetRecipient = isRecipientsConfig(siwnOptions)
    ? siwnOptions.recipients.mainnet
    : siwnOptions.recipient;

  let authRef: OrgPermissionAuth | undefined;

  const auth = betterAuth({
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: schema,
    }),
    trustedOrigins: config.trustedOrigins?.length ? config.trustedOrigins : undefined,
    secret: config.secret,
    baseURL: config.baseUrl,
    user: {
      additionalFields: {
        locale: { type: "string", required: false, input: true },
      },
    },
    // better-auth's core limiter defaults to enabled in production with a
    // single shared per-path bucket when no client IP is resolvable — the
    // regression container's whole /api/auth/* traffic shares one bucket and
    // trips it within seconds. Test environments opt out explicitly; authored
    // config (#688) tunes window/max/storage for the deployment. Absent config
    // leaves better-auth's own defaults.
    ...(process.env.BETTER_AUTH_RATE_LIMIT_DISABLED === "1"
      ? { rateLimit: { enabled: false } }
      : compactRateLimit(config.rateLimit)),
    socialProviders,
    plugins: [
      siwn(siwnOptions),
      betterAuthReferral({
        maskReferredUserEmail: config.referral?.maskReferredUserEmail,
        steps: config.referral?.steps,
      }),
      referralSignupGuard(),
      admin({ defaultRole: "user", adminRoles: ["admin"] }),
      anonymous({ emailDomainName: mainnetRecipient }),
      haveIBeenPwned({ enabled: process.env.NODE_ENV !== "test" }),
      lastLoginMethod(),
      ...(twilioConfig
        ? [
            phoneNumber({
              sendOTP: async ({ phoneNumber, code }) => {
                await sendSMS({ phoneNumber, code }, twilioConfig);
              },
              signUpOnVerification: {
                getTempEmail: (phoneNumber) => `${phoneNumber}@${mainnetRecipient}`,
                getTempName: (phoneNumber) => phoneNumber,
              },
            }),
          ]
        : []),
      passkey({
        ...passkeyOptions,
        authenticatorSelection: passkeyAuthenticatorSelection,
        authentication: { afterVerification: requireUserVerifiedSignIn },
        registration: {
          requireSession: false,
          afterVerification: requireWalletCapablePasskey,
          resolveUser: (args) => createPasskeySignUpUser(args, mainnetRecipient),
        },
      }),
      passkeySignUp({ network, referral: config.referral }),
      setEmail({ requireVerification: Boolean(emailApiKey && emailConfig?.from) }),
      emailVisibility({ getAuth: () => authRef }),
      organization({
        ac: orgAc,
        roles: orgRoles,
        // KEEP: better-auth turns membershipLimit into a SQL LIMIT, and its
        // `membershipLimit || 100` fallback would silently re-cap at 100 if it
        // were omitted — so an unlimited policy must pass a finite value.
        membershipLimit: Number.isFinite(membershipPolicy.limit)
          ? membershipPolicy.limit
          : Number.MAX_SAFE_INTEGER,
        requireEmailVerificationOnInvitation: config.requireEmailVerificationOnInvitation ?? true,
        teams: {
          enabled: true,
          defaultTeam: { enabled: false },
          allowRemovingAllTeams: true,
        },
        schema: {
          organization: {
            additionalFields: {
              status: { type: "string", required: false, input: false, defaultValue: "active" },
            },
          },
          team: {
            additionalFields: {
              metadata: { type: "string", required: false, input: true },
            },
          },
          invitation: {
            additionalFields: {
              nearAccountId: { type: "string", required: false, input: true },
              nearNetwork: { type: "string", required: false, input: true },
            },
          },
        },
        organizationHooks: {
          beforeCreateInvitation: async ({ invitation }) => {
            const accountId =
              typeof invitation.nearAccountId === "string" ? invitation.nearAccountId : undefined;
            const suppliedNetwork = invitation.nearNetwork;
            if (accountId) {
              const normalizedAccountId = normalizeNearAccountId(accountId);
              if (!normalizedAccountId) {
                throw new APIError("BAD_REQUEST", { message: "Invalid NEAR account id" });
              }
              if (!isNearNetwork(suppliedNetwork)) {
                throw new APIError("BAD_REQUEST", {
                  message: "A wallet invitation requires a mainnet or testnet network",
                });
              }
              const duplicate = await db.query.invitation.findFirst({
                where: (stored, { and, eq }) =>
                  and(
                    eq(stored.organizationId, invitation.organizationId),
                    eq(stored.status, "pending"),
                    gt(stored.expiresAt, new Date()),
                    eq(stored.nearAccountId, normalizedAccountId),
                    eq(stored.nearNetwork, suppliedNetwork),
                  ),
              });
              if (duplicate) {
                throw new APIError("BAD_REQUEST", {
                  message: "Wallet invitation already exists for this account and network",
                });
              }
              return {
                data: {
                  ...invitation,
                  email: nearInvitationEmail(normalizedAccountId, suppliedNetwork),
                  nearAccountId: normalizedAccountId,
                  nearNetwork: suppliedNetwork,
                },
              };
            }
            if (suppliedNetwork !== undefined) {
              throw new APIError("BAD_REQUEST", {
                message: "A NEAR network can only be supplied for wallet invitations",
              });
            }
            return undefined;
          },
          beforeAcceptInvitation: async ({ invitation }) => {
            if (isNearInvitation(invitation)) {
              throw new APIError("BAD_REQUEST", {
                message:
                  "Wallet invitations are accepted by signing in with the invited NEAR account",
              });
            }
          },
        },
        async sendInvitationEmail(data) {
          if (isNearInvitation(data.invitation)) return;
          const inviteLink = `${config.baseUrl}/orgs/invites/${data.id}`;
          await sendEmail(
            {
              to: data.email,
              subject: `Invitation to join ${data.organization.name}`,
              text: `You've been invited by ${data.inviter.user.name} (${data.inviter.user.email}) to join ${data.organization.name}.\n\nClick here to accept: ${inviteLink}`,
            },
            emailApiKey,
            emailConfig?.from,
          );
        },
      }),
      nearInvitations(db, membershipPolicy),
      deviceAuthorization({
        verificationUri: "/login/device",
        validateClient: (clientId) => deviceClientIds.has(clientId),
      }),
      deviceLink(db),
      custody(db, config.secret, network),
      apiKeyDefaultConfig(),
      apiKey([
        {
          configId: "user-keys",
          defaultPrefix: "api_",
          references: "user",
          enableSessionForAPIKeys: true,
          enableMetadata: true,
          maximumNameLength: 64,
          keyExpiration: {
            minExpiresIn: 1,
            maxExpiresIn: 3650,
          },
          rateLimit: {
            enabled: true,
            timeWindow: 60 * 1000,
            maxRequests: 1000,
          },
        },
        {
          configId: "org-keys",
          defaultPrefix: "org_",
          references: "organization",
          enableMetadata: true,
          maximumNameLength: 64,
          rateLimit: {
            enabled: true,
            timeWindow: 60 * 1000,
            maxRequests: 1000,
          },
        },
      ]),
    ],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail(
          {
            to: user.email,
            subject: "Reset your password",
            text: `Click the link to reset your password: ${url}`,
          },
          emailApiKey,
          emailConfig?.from,
        );
      },
    },
    emailVerification: {
      sendVerificationEmail: async ({ user, url }) => {
        await sendEmail(
          {
            to: user.email,
            subject: "Verify your email",
            text: `Click the link to verify your email: ${url}`,
          },
          emailApiKey,
          emailConfig?.from,
        );
      },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            const userData = user as typeof schema.user.$inferInsert & { isAnonymous?: boolean };
            if (userData.isAnonymous) return;
            await ensurePersonalOrganization(db, user);
            await attributeReferralOnUserCreate(user, config.referral);
          },
        },
      },
      session: {
        create: {
          after: async (session) => {
            await activateDefaultOrganizationForSession(db, session).catch((error) => {
              console.warn(
                "[Auth] Failed to activate default organization on session create",
                error,
              );
            });
          },
        },
        update: {
          after: async (session) => {
            await mirrorSessionOrganizationChoice(db, session).catch((error) => {
              console.warn("[Auth] Failed to remember organization preference", error);
            });
          },
        },
      },
    },
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ["siwn", "email-password"],
        allowDifferentEmails: true,
        updateUserInfoOnLink: true,
      },
    },
    advanced: {
      // One switch for the Secure attribute and the __Secure- name prefix,
      // derived from the baseURL protocol — not NODE_ENV. An https baseURL
      // (production, staging) keeps Secure cookies; an http baseURL (the
      // regression container serving http://localhost:<port> in production
      // mode) must issue cookies plain clients can send back.
      useSecureCookies: config.baseUrl.startsWith("https://"),
      defaultCookieAttributes: {
        sameSite: "lax",
        httpOnly: true,
      },
      // Behind a reverse proxy (Railway, and most PaaS ingress) the socket
      // address is the proxy's, so Better Auth cannot resolve the client IP
      // and rate limiting collapses into one shared per-path bucket. Better
      // Auth refuses comma-separated forwarded chains from untrusted proxies,
      // so an appending chain (Cloudflare + Railway) still fails to resolve —
      // deployments name a single trusted header (e.g. cf-connecting-ip) or
      // list their proxies in trustedProxies (#688, trust boundary #338).
      // Unset config trusts no forwarded header: Better Auth falls back to
      // the socket address, which behind a proxy is one shared bucket (its
      // documented direct-connection trade-off). Deployments behind ingress
      // MUST name their trusted header or list trusted proxies, per the
      // auth-config guidance.
      ipAddress: compactIpAddress(config.ipAddress),
      // Sibling subdomains sharing one session cookie (#668): authored config
      // only — absent config keeps cookies host-scoped. The domain must be the
      // shared registrable domain (schema-enforced dot-prefix), and every app
      // sealing cookies for it must run the same BETTER_AUTH_SECRET.
      ...compactCrossSubDomainCookies(config.crossSubDomainCookies),
    },
  });
  authRef = auth;
  return auth;
}

export type Auth = ReturnType<typeof createAuthInstance>;
export type AuthSession = Auth["$Infer"]["Session"];
export type { AuthConfig } from "./auth-config";
