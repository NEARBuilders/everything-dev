// @vitest-environment jsdom

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RuntimeControl } from "./runtime-control";

function stubMatchMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", ((query: string) => ({
    matches,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia);
}

async function renderInRouter(ui: ReactNode) {
  const rootRoute = createRootRoute({ component: () => ui });
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => null,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(<RouterProvider router={router} />);
  await act(async () => {});
}

const runtimeConfig = {
  account: "spike.near",
  runtime: { title: "Spike Runtime", gatewayId: "spike.gateway" },
  ui: {
    name: "ui",
    url: "https://ui.test",
    entry: "entry.js",
    compose: {
      digest: "digest-abc",
      remotes: [],
      manifests: [
        { name: "docs", manifestVersion: 2, routes: [] },
        { name: "auth", manifestVersion: 2, routes: [] },
      ],
    },
  },
  deploymentDigest: "secret-serving-digest-abc123",
} as never;

describe("RuntimeControl", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders exactly one trigger with an accessible label", async () => {
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />);
    const triggers = screen.getAllByTestId("runtime-control");
    expect(triggers).toHaveLength(1);
    expect(triggers[0]?.getAttribute("aria-label")).toBe("Inspect runtime");
  });

  it("opens the panel and shows public runtime context", async () => {
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />);
    fireEvent.click(screen.getByTestId("runtime-control"));
    expect(screen.getByTestId("runtime-control-panel")).toBeDefined();
    expect(screen.getByTestId("runtime-control-path").textContent).toBe("/");
    const sources = screen.getAllByTestId("runtime-control-source").map((node) => node.textContent);
    expect(sources).toEqual(["docs", "auth"]);
  });

  it("does not render serving digests or other non-public data", async () => {
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />);
    fireEvent.click(screen.getByTestId("runtime-control"));
    expect(screen.queryByText(/secret-serving-digest/)).toBeNull();
    expect(screen.queryByText(/digest-abc/)).toBeNull();
  });
});
