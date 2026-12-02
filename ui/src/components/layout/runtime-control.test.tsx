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

const mapState = vi.hoisted(() => ({
  unresolved: [] as Array<{ key: string; kind: string; reason: string }>,
  declined: [] as Array<{
    owner: string;
    id: string;
    cause: string;
    detail: string;
  }>,
}));

vi.mock("@/lib/runtime-map.gen", () => ({
  RUNTIME_MAP_ENV: "development",
  RUNTIME_RELEASE: "2.0.0-rc.21",
  RUNTIME_EXTENDS: "bos://dev.everything.near/everything.dev",
  RUNTIME_LOCKFILE: {
    pointerDigest: "sha256-pointerdigest000000",
    release: "2.0.0-rc.21",
    resolvedAt: "2026-12-01T00:00:00.000Z",
    drift: [{ key: "auth", kind: "auth", serving: null, frozen: "frozen" }],
  },
  RUNTIME_SOURCES: [
    {
      key: "ui",
      kind: "core",
      source: "local",
      location: "ui",
      manifestUrl: null,
      digest: null,
      note: null,
    },
    {
      key: "auth",
      kind: "auth-ui",
      source: "local",
      location: "plugins/auth/ui",
      manifestUrl: null,
      digest: null,
      note: null,
    },
    {
      key: "docs",
      kind: "plugin-ui",
      source: "remote",
      location: "https://cdn.test/bundles/docs/",
      manifestUrl: "https://cdn.test/bundles/docs/manifest.gen.json",
      digest: "sha256-docsmanifest456",
      note: null,
    },
  ],
  RUNTIME_BACKENDS: [
    { key: "host", kind: "host", name: "host", source: "local", location: "host" },
    {
      key: "auth",
      kind: "auth",
      name: "@everything-dev/auth-plugin",
      source: "remote",
      location: "https://cdn.test/bundles/auth/",
      pluginVersion: "2.0.0-rc.8",
      contractSha256: "sha256-contract789",
    },
  ],
  RUNTIME_CONTENT_SOURCES: [{ name: "app", mount: "/", source: "docs" }],
  REMOTE_ROUTES: [
    {
      id: "_authenticated/settings",
      path: "/settings",
      mount: "authenticated",
      owner: "auth",
      type: "index",
    },
    {
      id: "_authenticated/chat",
      path: "/chat",
      mount: "authenticated",
      owner: "ai",
      type: "route",
    },
  ],
  get DECLINED_CLAIMS() {
    return mapState.declined;
  },
  get UNRESOLVED_SOURCES() {
    return mapState.unresolved;
  },
}));
function stubMatchMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", ((query: string) => ({
    matches,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia);
}

async function renderInRouter(ui: ReactNode, initialPath = "/") {
  const rootRoute = createRootRoute({ component: () => ui });
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => null,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  });
  render(<RouterProvider router={router} />);
  await act(async () => {});
}

const runtimeConfig = {
  account: "spike.near",
  repository: "https://github.com/everything-project/everything-dev",
  deploymentDigest: "secret-serving-digest-abc123",
  runtime: { title: "Spike Runtime", gatewayId: "spike.gateway" },
  ui: {
    name: "ui",
    url: "https://ui.test",
    entry: "entry.js",
    compose: {
      digest: "digest-abc",
      remotes: [],
      manifests: [{ name: "docs", manifestVersion: 2, routes: [] }],
    },
  },
} as never;

describe("RuntimeControl", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    mapState.unresolved = [];
    mapState.declined = [];
  });

  it("renders exactly one trigger with an accessible label", async () => {
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />);
    const triggers = screen.getAllByTestId("runtime-control");
    expect(triggers).toHaveLength(1);
    expect(triggers[0]?.getAttribute("aria-label")).toBe("Inspect runtime");
  });

  it("opens the panel and shows runtime identity, release, lineage, and serving digest", async () => {
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />);
    fireEvent.click(screen.getByTestId("runtime-control"));
    expect(screen.getByTestId("runtime-control-panel")).toBeDefined();
    expect(screen.getByTestId("runtime-control-release").textContent).toBe("2.0.0-rc.21");
    expect(screen.getByTestId("runtime-control-lineage").textContent).toBe(
      "bos://dev.everything.near/everything.dev",
    );
    expect(screen.getByTestId("runtime-control-deploy").textContent).toBe(
      "secret-servi… · 1 drifted",
    );
  });

  it("shows the page owner from the runtime map — core when unclaimed", async () => {
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />);
    fireEvent.click(screen.getByTestId("runtime-control"));
    expect(screen.getByTestId("runtime-control-owner").textContent).toBe("core ui");

    cleanup();
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />, "/settings");
    fireEvent.click(screen.getByTestId("runtime-control"));
    expect(screen.getByTestId("runtime-control-owner").textContent).toBe(
      "auth (authenticated) — /settings",
    );
  });

  it("shows composed sources with kind, availability, digests, and route counts", async () => {
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />);
    fireEvent.click(screen.getByTestId("runtime-control"));
    const sources = screen.getAllByTestId("runtime-control-source").map((node) => node.textContent);
    expect(sources).toEqual([
      "ui (core) · local",
      "auth (auth-ui) · local · 1 route",
      "docs (plugin-ui) · remote · sha256-docsm…",
    ]);
  });

  it("shows backends with the composed plugin version and contract hash", async () => {
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />);
    fireEvent.click(screen.getByTestId("runtime-control"));
    const backends = screen.getAllByTestId("runtime-control-backend").map((n) => n.textContent);
    expect(backends).toEqual(["host (host) · local", "auth (auth) · 2.0.0-rc.8 · sha256-contr…"]);
  });

  it("links the repository and remote manifests", async () => {
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />);
    fireEvent.click(screen.getByTestId("runtime-control"));
    const link = screen.getByTestId("runtime-control-repository");
    expect(link.getAttribute("href")).toBe("https://github.com/everything-project/everything-dev");
    expect(screen.getByText("docs manifest").getAttribute("href")).toBe(
      "https://cdn.test/bundles/docs/manifest.gen.json",
    );
  });

  it("says so when a source is unresolved — it never guesses", async () => {
    mapState.unresolved = [
      { key: "nostr", kind: "plugin-ui", reason: "fetch failed: HTTP 404 Not Found" },
    ];
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />);
    fireEvent.click(screen.getByTestId("runtime-control"));
    expect(screen.getByTestId("runtime-control-unresolved").textContent).toContain("nostr");
    expect(screen.getByTestId("runtime-control-unresolved").textContent).toContain("HTTP 404");
  });

  it("shows declined claims with their cause", async () => {
    mapState.declined = [
      {
        owner: "proposals",
        id: "_authenticated",
        cause: "core-wins",
        detail: 'mount "authenticated" is declared by core ui',
      },
    ];
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />);
    fireEvent.click(screen.getByTestId("runtime-control"));
    expect(screen.getByTestId("runtime-control-declined").textContent).toContain(
      "proposals/_authenticated — core-wins",
    );
  });

  it("renders the full compose digest and raw serving digest nowhere", async () => {
    stubMatchMedia(false);
    await renderInRouter(<RuntimeControl runtimeConfig={runtimeConfig} />);
    fireEvent.click(screen.getByTestId("runtime-control"));
    expect(screen.queryByText(/digest-abc/)).toBeNull();
    expect(screen.queryByText(/secret-serving-digest-abc123/)).toBeNull();
  });
});
