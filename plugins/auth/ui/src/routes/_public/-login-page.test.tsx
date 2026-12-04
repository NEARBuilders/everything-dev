// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route as LoginRoute } from "./login/index";

const harness = vi.hoisted(() => ({
  createAccountWithPasskey: vi.fn(),
  signInWithPasskey: vi.fn(),
  refreshSessionCache: vi.fn(),
  deviceCode: vi.fn(),
  deviceToken: vi.fn(),
  cancelPasskeyCeremony: vi.fn(),
  signInNear: vi.fn(),
  sessionData: null as unknown,
}));

vi.mock("everything-dev/ui/auth", () => ({
  LOGIN_BANNED_HASH: "banned",
  sessionQueryKey: ["session"],
  sessionQueryOptions: () => ({
    queryKey: ["session"],
    queryFn: async () => harness.sessionData,
  }),
  refreshSessionCache: harness.refreshSessionCache,
  createAccountWithPasskey: harness.createAccountWithPasskey,
  signInWithPasskey: harness.signInWithPasskey,
  cancelPasskeyCeremony: harness.cancelPasskeyCeremony,
  isPasskeyCeremonyAborted: (error: { code?: string }) => error.code === "ERROR_CEREMONY_ABORTED",
  isUnsupportedAuthenticatorError: (error: { code?: string }) =>
    error.code === "PASSKEY_UNSUPPORTED_AUTHENTICATOR",
  getDeviceLinkClientId: () => "test-client",
  useAuthClient: () => ({
    near: { detectNearAccount: async () => null },
    signIn: { near: harness.signInNear },
    device: { code: harness.deviceCode, token: harness.deviceToken },
  }),
}));

vi.mock("better-near-auth/client", () => ({ isPasskeyWalletAvailable: () => true }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("qrcode", () => {
  const toDataURL = vi.fn(async () => "data:image/png;base64,fake");
  return { default: { toDataURL }, toDataURL };
});

function renderLogin(initialEntry = "/login?redirect=%2Forgs") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRouteWithContext<Record<string, unknown>>()({ component: Outlet });
  const loginRoute = LoginRoute.update({
    ...LoginRoute.options,
    getParentRoute: () => root,
    path: "/login",
    id: undefined,
  } as never);
  const targetRoute = createRoute({
    getParentRoute: () => root,
    path: "/orgs",
    component: () => <div data-testid="target">orgs</div>,
  });
  const router = createRouter({
    routeTree: root.addChildren([loginRoute as never, targetRoute]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
    context: { queryClient, authClient: {}, runtimeConfig: { networkId: "mainnet" } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return router;
}

const originalMatchMedia = window.matchMedia;

afterEach(() => {
  cleanup();
  window.matchMedia = originalMatchMedia;
  harness.sessionData = null;
  vi.clearAllMocks();
});

describe("login page", () => {
  it("renders the panel skeleton while the session check resolves, then the form", async () => {
    let release: (value: null) => void = () => {};
    harness.sessionData = new Promise<null>((resolve) => {
      release = resolve;
    });
    renderLogin();

    expect(await screen.findByTestId("login.session-skeleton")).toBeTruthy();
    release(null);
    expect(await screen.findByTestId("login.passkey-button")).toBeTruthy();
    expect(screen.queryByTestId("login.session-skeleton")).toBeNull();
  });

  it("bounces a signed-in visitor to the redirect target once the session resolves", async () => {
    harness.sessionData = {
      user: { id: "user-1", name: "Tester", banned: false },
      session: { id: "session-1", activeOrganizationId: null },
    };
    const router = renderLogin();

    await waitFor(() => expect(router.state.location.pathname).toBe("/orgs"));
  });

  it("shows the suspended notice to a visitor arriving with the banned hash", async () => {
    renderLogin("/login#banned");

    expect(await screen.findByTestId("login.banned")).toBeTruthy();
    expect(await screen.findByTestId("login.passkey-button")).toBeTruthy();
  });

  it("leads with passkey sign-in and hints at other methods when none is found", async () => {
    harness.signInWithPasskey.mockImplementation(
      async (_auth: unknown, options?: { onError?: (error: Error) => void }) => {
        options?.onError?.(new Error("no passkey"));
      },
    );
    renderLogin();

    await screen.findByTestId("login.heading");
    fireEvent.click(await screen.findByTestId("login.passkey-button"));

    expect(await screen.findByTestId("login.no-passkey-hint")).toBeTruthy();
    expect(screen.getByTestId("near.signin-button")).toBeTruthy();
    expect(screen.getByTestId("login.device-button")).toBeTruthy();
  });

  it("does not arm a passkey ceremony or render an autofill field on load", async () => {
    renderLogin();

    await screen.findByTestId("login.heading");
    expect(harness.signInWithPasskey).not.toHaveBeenCalled();
    expect(screen.queryByTestId("login.passkey-autofill")).toBeNull();
  });

  it("aborts a pending passkey ceremony when choosing the NEAR wallet instead", async () => {
    harness.signInWithPasskey.mockImplementation(
      async (
        _auth: unknown,
        options?: { onError?: (error: Error & { code?: string }) => void },
      ) => {
        options?.onError?.(Object.assign(new Error("aborted"), { code: "ERROR_CEREMONY_ABORTED" }));
      },
    );
    renderLogin();

    await screen.findByTestId("login.heading");
    fireEvent.click(await screen.findByTestId("login.passkey-button"));
    expect(harness.cancelPasskeyCeremony).toHaveBeenCalled();

    fireEvent.click(await screen.findByTestId("near.signin-button"));
    expect(harness.cancelPasskeyCeremony).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("login.no-passkey-hint")).toBeNull();
  });

  it("tells visitors coming from staking that signing in lets them stake", async () => {
    renderLogin(`/login?redirect=${encodeURIComponent("/stake?node=india")}`);
    expect(await screen.findByText("Sign in to stake with a community.")).toBeTruthy();
    cleanup();
    renderLogin();
    expect(await screen.findByText("Welcome back. Pick how you want to sign in.")).toBeTruthy();
    expect(screen.queryByText("Sign in to stake with a community.")).toBeNull();
  });

  it("creates an account with a passkey and continues to the redirect target", async () => {
    harness.createAccountWithPasskey.mockImplementation(
      async (_auth: unknown, options?: { onSuccess?: (result: object) => void }) => {
        options?.onSuccess?.({});
      },
    );
    const router = renderLogin();

    fireEvent.click(await screen.findByTestId("login.create-account-link"));
    expect(screen.getByTestId("login.heading").textContent).toBe("Create your account");
    fireEvent.click(screen.getByTestId("login.create-account-button"));

    await waitFor(() => expect(router.state.location.pathname).toBe("/orgs"));
    expect(harness.refreshSessionCache).toHaveBeenCalledOnce();
  });

  it("surfaces a referral code from ?ref and forwards it on passkey signup", async () => {
    harness.createAccountWithPasskey.mockImplementation(
      async (_auth: unknown, options?: { onSuccess?: (result: object) => void }) => {
        options?.onSuccess?.({});
      },
    );
    renderLogin(`/login?ref=${"ab".toUpperCase()}CD1234`);

    expect(await screen.findByTestId("login.referral-chip").then((el) => el.textContent)).toBe(
      "Referral code ABCD1234 applied",
    );

    fireEvent.click(await screen.findByTestId("login.create-account-link"));
    fireEvent.click(screen.getByTestId("login.create-account-button"));

    await waitFor(() =>
      expect(harness.createAccountWithPasskey).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ referralCode: "ABCD1234" }),
      ),
    );
  });

  it("ignores a malformed ?ref value instead of showing the chip", async () => {
    renderLogin("/login?ref=bad-code");

    expect(await screen.findByTestId("login.heading")).toBeTruthy();
    expect(screen.queryByTestId("login.referral-chip")).toBeNull();
  });

  it("offers a NEAR wallet when the device cannot create a supported passkey", async () => {
    harness.createAccountWithPasskey.mockImplementation(
      async (
        _auth: unknown,
        options?: { onError?: (error: Error & { code?: string }) => void },
      ) => {
        options?.onError?.(
          Object.assign(new Error("unsupported"), { code: "PASSKEY_UNSUPPORTED_AUTHENTICATOR" }),
        );
      },
    );
    renderLogin();

    fireEvent.click(await screen.findByTestId("login.create-account-link"));
    fireEvent.click(screen.getByTestId("login.create-account-button"));

    expect(await screen.findByTestId("login.unsupported-authenticator")).toBeTruthy();
    expect(screen.getByTestId("near.signin-button")).toBeTruthy();
  });

  it("hides the phone sign-in option on mobile", async () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    renderLogin();

    await screen.findByTestId("login.passkey-button");
    expect(screen.queryByTestId("login.device-button")).toBeNull();
    expect(screen.getByTestId("near.signin-button")).toBeTruthy();
  });

  it("opens the pairing QR directly from the ?method=phone deep link", async () => {
    harness.deviceCode.mockResolvedValue({
      data: {
        device_code: "dc-1",
        user_code: "ABCD-2345",
        verification_uri: "/login/device",
        verification_uri_complete: "/login/device?user_code=ABCD-2345",
        interval: 5,
      },
      error: null,
    });
    harness.deviceToken.mockResolvedValue({ data: null, error: null });

    renderLogin("/login?method=phone");

    await screen.findByTestId("login.heading");
    expect((await screen.findByTestId("device.user-code")).textContent).toBe("ABCD-2345");
  });

  it("ignores the ?method=phone deep link on mobile", async () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    renderLogin("/login?method=phone");

    expect((await screen.findByTestId("login.heading")).textContent).toBe("Sign in to continue");
    expect(screen.queryByTestId("device.user-code")).toBeNull();
  });

  it("reports a server failure inline with the server detail collapsed", async () => {
    harness.signInNear.mockImplementation(
      async (callbacks?: {
        onSuccess?: () => void;
        onError?: (error: { message?: string; detail?: string; status?: number }) => void;
      }) => {
        callbacks?.onError?.({
          message: "The API is currently unavailable.",
          detail: "Plugin auth failed: shared dependency version skew",
          status: 503,
        });
      },
    );
    renderLogin();

    fireEvent.click(await screen.findByTestId("near.signin-button"));

    expect(await screen.findByTestId("login.error").then((el) => el.textContent)).toBe(
      "The API is currently unavailable.",
    );
    fireEvent.click(screen.getByTestId("login.error.detail-toggle"));
    expect(screen.getByTestId("login.error.detail").textContent).toBe(
      "Plugin auth failed: shared dependency version skew",
    );
    expect(screen.queryByTestId("login.no-passkey-hint")).toBeNull();
  });

  it("does not duplicate a sign-in failure into a toast", async () => {
    harness.signInNear.mockImplementation(
      async (callbacks?: {
        onSuccess?: () => void;
        onError?: (error: { message?: string; status?: number }) => void;
      }) => {
        callbacks?.onError?.({ message: "The API is currently unavailable.", status: 503 });
      },
    );
    renderLogin();

    fireEvent.click(await screen.findByTestId("near.signin-button"));

    expect(await screen.findByTestId("login.error")).toBeTruthy();
    expect(vi.mocked(toast.error).mock.calls.filter((call) => call[0] !== undefined)).toHaveLength(
      0,
    );
  });

  it("reports a passkey server failure inline instead of claiming no passkey", async () => {
    harness.signInWithPasskey.mockImplementation(
      async (
        _auth: unknown,
        options?: {
          onError?: (error: Error & { message?: string; status?: number }) => void;
        },
      ) => {
        options?.onError?.(
          Object.assign(new Error("The API is currently unavailable."), { status: 503 }),
        );
      },
    );
    renderLogin();

    fireEvent.click(await screen.findByTestId("login.passkey-button"));

    expect(await screen.findByTestId("login.error").then((el) => el.textContent)).toBe(
      "The API is currently unavailable.",
    );
    expect(screen.queryByTestId("login.no-passkey-hint")).toBeNull();
  });
});
