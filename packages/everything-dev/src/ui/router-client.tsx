/**
 * Client router factory — creates a TanStack Router with browser history.
 * The app-specific route tree is injected as `defaultRouteTree` (the
 * bundled core-only fallback); the composed tree wins when manifest
 * construction produced one.
 */

import { dehydrate, hydrate } from "@tanstack/react-query";
import {
  type AnyRoute,
  createBrowserHistory,
  createRouter as createTanStackRouter,
} from "@tanstack/react-router";
import { createAuthClient } from "./auth";
import { defaultNotFoundComponent, defaultPendingComponent } from "./router-defaults";
import { RouterError } from "./router-error";
import type { CreateRouterOptions, RouterContextWithApi } from "./types";

interface CoreRouterOptions<TApiClient = unknown, TSession = unknown>
  extends CreateRouterOptions<TApiClient, TSession> {
  /** The app's generated route tree — the core-only fallback when no composed tree is passed. */
  defaultRouteTree?: unknown;
}

export function createRouter<
  TApiClient = unknown,
  TSession = unknown,
  TRouteTree extends AnyRoute = AnyRoute,
>(
  opts: CoreRouterOptions<TApiClient, TSession> & {
    context: RouterContextWithApi<TApiClient, TSession> & { authClient?: unknown };
  },
) {
  const queryClient = opts.context.queryClient;
  const history = opts.history ?? createBrowserHistory();
  const cspNonce = opts.context.cspNonce;

  const routeTree = opts.routeTree ?? opts.defaultRouteTree;
  if (!routeTree) {
    throw new Error(
      "createRouter: no route tree — compose failed and no core-only fallback was constructed",
    );
  }

  const router = createTanStackRouter({
    routeTree: routeTree as TRouteTree,
    history,
    basepath: opts.basepath ?? opts.context.runtimeConfig?.runtime?.runtimeBasePath ?? "/",
    context: {
      queryClient,
      runtimeConfig: opts.context.runtimeConfig,
      cspNonce: opts.context.cspNonce,
      apiClient: opts.context.apiClient,
      authClient:
        opts.context.authClient ??
        createAuthClient({
          runtimeConfig: opts.context.runtimeConfig,
          cspNonce: opts.context.cspNonce,
        }),
      session: opts.context.session,
      locale: opts.context.locale,
      pluginNav: opts.context.pluginNav,
    },
    ...(cspNonce ? { ssr: { nonce: cspNonce } } : {}),
    defaultPreload: "intent",
    scrollRestoration: true,
    ...(opts.scrollToTopSelectors ? { scrollToTopSelectors: opts.scrollToTopSelectors } : {}),
    defaultStructuralSharing: true,
    defaultPreloadStaleTime: 0,
    // Pending boundary at 333ms: brief navigations keep the previous page
    // rendered with the root progress bar carrying the signal, and the
    // compact spinner is reserved for genuinely slow or first loads — still
    // well inside the 1000ms blank window #683 fixed.
    defaultPendingMs: 333,
    defaultPendingMinMs: 0,
    defaultErrorComponent: RouterError,
    defaultNotFoundComponent,
    defaultPendingComponent,
    dehydrate: () => {
      if (typeof window === "undefined") {
        return { queryClientState: dehydrate(queryClient) };
      }

      return { queryClientState: {} };
    },
    hydrate: (dehydrated: { queryClientState?: unknown }) => {
      if (typeof window !== "undefined" && dehydrated?.queryClientState) {
        hydrate(queryClient, dehydrated.queryClientState);
      }
    },
  });

  return { router, queryClient };
}
