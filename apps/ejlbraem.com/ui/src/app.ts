
export { getBaseStyles } from "everything-dev/ui/head";

import type { ApiConnectionErrorCopy } from "everything-dev/ui/api";
import { type LocaleOptions, matchLocale } from "everything-dev/ui/i18n";
import {
  buildPublishedAccountHref,
  buildPublishedGatewayHref,
  buildRuntimeHref,
  getCspNonce,
  getRuntimeConfig,
} from "everything-dev/ui/runtime";
import {
  APP_LOCALE_COOKIE,
  APP_LOCALES,
  type AppLocale,
  DEFAULT_APP_LOCALE,
  getAppMessages,
} from "./i18n/catalogs";

export {
  buildPublishedAccountHref,
  buildPublishedGatewayHref,
  buildRuntimeHref,
  getCspNonce,
  getRuntimeConfig,
};

type RuntimeConfigInput = Partial<import("everything-dev/types").ClientRuntimeConfig> | undefined;

function readRuntimeConfig(config?: RuntimeConfigInput) {
  if (config) return config;
  if (typeof window === "undefined") return undefined;
  try {
    return getRuntimeConfig();
  } catch {
    return undefined;
  }
}

export function getActiveRuntime(config?: RuntimeConfigInput) {
  return readRuntimeConfig(config)?.runtime;
}

export function getGatewayId(config?: RuntimeConfigInput): string | null {
  return readRuntimeConfig(config)?.runtime?.gatewayId ?? null;
}

export function getAccount(config?: RuntimeConfigInput): string {
  return readRuntimeConfig(config)?.account ?? "every.near";
}

export function getRepository(config?: RuntimeConfigInput): string | undefined {
  return readRuntimeConfig(config)?.repository;
}

export function getAppName(config?: RuntimeConfigInput): string {
  return getActiveRuntime(config)?.title ?? getAccount(config);
}

export const appLocale: LocaleOptions<AppLocale> = {
  locales: APP_LOCALES,
  defaultLocale: DEFAULT_APP_LOCALE,
  cookieName: APP_LOCALE_COOKIE,
};

export const apiConnectionError: ApiConnectionErrorCopy = () => {
  const locale =
    (typeof document === "undefined"
      ? undefined
      : matchLocale(document.documentElement.lang, APP_LOCALES)) ?? DEFAULT_APP_LOCALE;
  const messages = getAppMessages(locale);
  return {
    title: String(messages["error.apiConnection.title"]),
    description: String(messages["error.apiConnection.description"]),
  };
};

import type { ApiClient } from "./lib/api";
import type { AuthClient as AuthClientType } from "./lib/auth";

export {
  type BuildTenantUrlOptions,
  buildDraftFromResolvedConfig,
  buildTenantUrl,
  computeSsrEntryIntegrity,
  computeSubresourceIntegrity,
  computeUiEntryIntegrity,
  diffDraft,
  draftUiOverride,
  emptyTenantConfigDraft,
  gatewayForAccount,
  type IntegrityCheckResult,
  isLocalHostname,
  normalizeBundleBaseUrl,
  resolveClientEntryUrl,
  resolveServerEntryUrl,
  type TenantConfigDraft,
  type TenantUiOverride,
  tenantConfigDraftSchema,
  tenantLabel,
  verifySsrIntegrity,
  verifyUiDigest,
  verifyUiIntegrity,
} from "everything-dev/ui/tenant";
export type { ApiClient } from "./lib/api";
export { createApiClient, useApiClient, useOrpc } from "./lib/api";
export type { AuthClient, AuthContext, Organization, Passkey, SessionData } from "./lib/auth";
export {
  clearAuthenticatedQueries,
  createAuthClient,
  pluginHref,
  pluginPath,
  pluginSearch,
  requireAdmin,
  requireSession,
  sessionQueryKey,
  sessionQueryOptions,
  useAuthClient,
} from "./lib/auth";

import type {
  CreateRouterOptions as BaseCreateRouterOptions,
  RenderOptions as BaseRenderOptions,
  RouterContextWithApi as BaseRouterContextWithApi,
} from "everything-dev/ui/types";
import type { SessionData } from "./lib/auth";

export type {
  ClientRuntimeConfig,
  ClientRuntimeInfo,
} from "everything-dev/types";
export type {
  HeadData,
  HeadLink,
  HeadMeta,
  HeadScript,
  RenderResult,
  RouterModule,
} from "everything-dev/ui/types";

export interface RouterContext extends BaseRouterContextWithApi<ApiClient, SessionData> {
  apiClient: ApiClient;
  authClient: AuthClientType;
}

export interface CreateRouterOptions
  extends Omit<BaseCreateRouterOptions<ApiClient, SessionData>, "context"> {
  context: RouterContext;
}

export interface RenderOptions extends Omit<BaseRenderOptions<SessionData>, "runtimeConfig"> {
  runtimeConfig: BaseRenderOptions<SessionData>["runtimeConfig"];
  apiClient: ApiClient;
  authClient?: AuthClientType;
}
