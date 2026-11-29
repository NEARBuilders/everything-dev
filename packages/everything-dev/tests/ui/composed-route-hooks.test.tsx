// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
  useLoaderData,
  useParams,
} from "@tanstack/react-router";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { constructTree } from "../../src/ui/compose";
import { SUPPORTED_MANIFEST_VERSION } from "../../src/ui/manifest/index";

const PROFILE_ROUTE_ID = "/_authenticated/profile/$accountId";

interface ProfileData {
  accountId: string;
}

function LoaderDataPage() {
  const data = useLoaderData({ from: PROFILE_ROUTE_ID }) as ProfileData;

  return (
    <div data-testid="profile" data-loader-account={data.accountId}>
      {data.accountId}
    </div>
  );
}

function ParamsPage() {
  const params = useParams({ from: PROFILE_ROUTE_ID }) as { accountId: string };

  return (
    <div data-testid="profile" data-param-account={params.accountId}>
      {params.accountId}
    </div>
  );
}

const routes = [
  { id: "_authenticated", type: "layout", mount: "authenticated" },
  {
    id: "_authenticated/profile/$accountId",
    type: "route",
    path: "/profile/$accountId",
    parentId: "_authenticated",
  },
] as const;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function logActiveMatchIds(router: ReturnType<typeof createRouter>, hook: string) {
  const matchIds = router.state.matches.map((match) => match.routeId);
  console.log(`composed-route-hooks ${hook} active match ids:`, JSON.stringify(matchIds));
}

async function renderComposedProfile(component: () => ReactNode) {
  const tree = await constructTree({
    name: "hook-regression",
    plugins: [{ key: "ui", mfName: "ui" }],
    resolve: async () => ({
      key: "ui",
      manifest: {
        name: "ui",
        manifestVersion: SUPPORTED_MANIFEST_VERSION,
        routes: [...routes],
      },
      routeConfig: {
        routeConfigLoaders: {
          _authenticated: async () => ({}),
          "_authenticated/profile/$accountId": async () => ({
            loader: ({ params }: { params: { accountId: string } }) =>
              Promise.resolve({ accountId: params.accountId }),
            component,
          }),
        },
      },
    }),
    guards: { authenticated: async () => undefined },
  });

  const router = createRouter({
    routeTree: tree.rootRoute as never,
    history: createMemoryHistory({ initialEntries: ["/profile/user-1"] }),
  });

  await act(async () => {
    root.render(<RouterProvider router={router as never} />);
  });

  return router;
}

describe("composed route hooks", () => {
  it("renders from-bound useLoaderData under a composed mount route", async () => {
    const router = await renderComposedProfile(LoaderDataPage);

    try {
      await vi.waitFor(
        () => {
          const node = document.querySelector('[data-testid="profile"]');
          expect(node).not.toBeNull();
          expect(node?.getAttribute("data-loader-account")).toBe("user-1");
        },
        { timeout: 5000 },
      );
    } catch (error) {
      logActiveMatchIds(router, "useLoaderData");
      throw error;
    }

    const matchIds = router.state.matches.map((match) => match.routeId);
    expect(matchIds).toEqual(expect.arrayContaining([expect.stringContaining("__mount_")]));
  });

  it("renders from-bound useParams under a composed mount route", async () => {
    const router = await renderComposedProfile(ParamsPage);

    try {
      await vi.waitFor(
        () => {
          const node = document.querySelector('[data-testid="profile"]');
          expect(node).not.toBeNull();
          expect(node?.getAttribute("data-param-account")).toBe("user-1");
        },
        { timeout: 5000 },
      );
    } catch (error) {
      logActiveMatchIds(router, "useParams");
      throw error;
    }

    const matchIds = router.state.matches.map((match) => match.routeId);
    expect(matchIds).toEqual(expect.arrayContaining([expect.stringContaining("__mount_")]));
  });
});
