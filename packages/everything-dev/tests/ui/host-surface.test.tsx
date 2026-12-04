// @vitest-environment jsdom

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostSurface } from "../../src/ui/host-surface";
import type { RuntimeMapData, VersionPayload } from "../../src/ui/inspect";

const runtimeMap: RuntimeMapData = {
  env: "development",
  release: "2.0.0-rc.21",
  extends: "bos://dev.everything.near/everything.dev",
  lockfile: {
    pointerDigest: "sha256-pointerdigest000000",
    release: "2.0.0-rc.21",
    resolvedAt: "2026-12-01T00:00:00.000Z",
    drift: [{ key: "auth", kind: "auth", serving: null, frozen: "frozen" }],
  },
  sources: [
    {
      key: "ui",
      kind: "core",
      source: "local",
      location: "ui",
      manifestUrl: null,
      digest: null,
    },
    {
      key: "auth",
      kind: "auth-ui",
      source: "local",
      location: "plugins/auth/ui",
      manifestUrl: null,
      digest: null,
    },
    {
      key: "docs",
      kind: "plugin-ui",
      source: "remote",
      location: "https://cdn.test/bundles/docs/",
      manifestUrl: "https://cdn.test/bundles/docs/manifest.gen.json",
      digest: "sha256-docsmanifest456",
    },
  ],
  backends: [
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
  content: [{ name: "app", mount: "/", source: "docs", location: "plugins/docs" }],
  routes: [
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
  declined: [],
  unresolved: [],
};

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

function stubFetch(handler: (url: string) => unknown): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      const payload = handler(url);
      if (payload instanceof Error) return Promise.reject(payload);
      return Promise.resolve({ ok: true, json: async () => payload });
    }),
  );
}

const hangingFetch = (): void => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<never>(() => {})),
  );
};

const versionPayload = (overrides: Partial<VersionPayload>): VersionPayload => ({
  deploymentDigest: "sha256-deploydigest0000000",
  bootId: "boot-1234-abcdef",
  pointerDigest: "sha256-deploydigest0000000",
  remotes: {},
  ...overrides,
});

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

async function openInspector(initialPath = "/") {
  await renderInRouter(
    <HostSurface runtimeConfig={runtimeConfig} runtimeMap={runtimeMap}>
      <span>app</span>
    </HostSurface>,
    initialPath,
  );
  fireEvent.click(screen.getByTestId("host-surface.sphere"));
  fireEvent.click(screen.getByTestId("host-surface.inspect-item"));
  await screen.findByTestId("inspect.panel");
}

type StorageLessWindow = { localStorage?: Storage };

const clearStorage = (): void => {
  (window as unknown as StorageLessWindow).localStorage?.clear();
};

describe("HostSurface", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("the first-visit invitation shows once on the landing and never again", async () => {
    clearStorage();
    hangingFetch();
    await renderInRouter(
      <HostSurface runtimeConfig={runtimeConfig} runtimeMap={runtimeMap}>
        <span>app</span>
      </HostSurface>,
    );
    expect(screen.getByTestId("host-surface.intro")).toBeDefined();

    cleanup();
    await renderInRouter(
      <HostSurface runtimeConfig={runtimeConfig} runtimeMap={runtimeMap}>
        <span>app</span>
      </HostSurface>,
    );
    expect(screen.queryByTestId("host-surface.intro")).toBeNull();
  });

  it("renders exactly one sphere with an accessible label and the frame", async () => {
    hangingFetch();
    await renderInRouter(
      <HostSurface runtimeConfig={runtimeConfig} runtimeMap={runtimeMap}>
        <span>app</span>
      </HostSurface>,
    );
    expect(screen.getAllByTestId("host-surface.sphere")).toHaveLength(1);
    expect(screen.getByTestId("host-surface.sphere").getAttribute("aria-label")).toBe(
      "Inspect runtime",
    );
    expect(screen.getByTestId("host-surface.frame")).toBeDefined();
    expect(screen.getByTestId("host-surface.sphere").getAttribute("data-status")).toBe("unknown");
  });

  it("reflects the live status: parity, held generation, and restart requirement", async () => {
    stubFetch((url) =>
      url.includes("/.well-known/version") ? versionPayload({}) : { status: "ready" },
    );
    await renderInRouter(
      <HostSurface runtimeConfig={runtimeConfig} runtimeMap={runtimeMap}>
        <span>app</span>
      </HostSurface>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("host-surface.sphere").getAttribute("data-status")).toBe("ok"),
    );

    cleanup();
    stubFetch((url) =>
      url.includes("/.well-known/version")
        ? versionPayload({ pendingRestart: ["auth"] })
        : { status: "ready" },
    );
    await renderInRouter(
      <HostSurface runtimeConfig={runtimeConfig} runtimeMap={runtimeMap}>
        <span>app</span>
      </HostSurface>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("host-surface.sphere").getAttribute("data-status")).toBe("pending"),
    );

    cleanup();
    stubFetch((url) =>
      url.includes("/.well-known/version")
        ? versionPayload({ restartRequired: ["auth"], pointerDigest: "sha256-movedpointer00000" })
        : { status: "ready" },
    );
    await renderInRouter(
      <HostSurface runtimeConfig={runtimeConfig} runtimeMap={runtimeMap}>
        <span>app</span>
      </HostSurface>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("host-surface.sphere").getAttribute("data-status")).toBe("restart"),
    );
  });

  it("a failed version fetch reads unknown — it never guesses", async () => {
    stubFetch(() => new Error("HTTP 503"));
    await renderInRouter(
      <HostSurface runtimeConfig={runtimeConfig} runtimeMap={runtimeMap}>
        <span>app</span>
      </HostSurface>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("host-surface.sphere").getAttribute("data-status")).toBe("unknown"),
    );
  });

  it("the menu opens the inspector; escape closes it and restores focus to the sphere", async () => {
    hangingFetch();
    await renderInRouter(
      <HostSurface runtimeConfig={runtimeConfig} runtimeMap={runtimeMap}>
        <span>app</span>
      </HostSurface>,
    );
    const sphere = screen.getByTestId("host-surface.sphere");
    fireEvent.click(sphere);
    expect(screen.getByTestId("host-surface.menu")).toBeDefined();
    fireEvent.click(screen.getByTestId("host-surface.inspect-item"));
    expect(screen.getByTestId("inspect.panel")).toBeDefined();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("inspect.panel")).toBeNull();
    expect(document.activeElement).toBe(sphere);
  });

  it("shows runtime identity, release, lineage, serving digest, and page owner", async () => {
    hangingFetch();
    await openInspector("/settings");
    expect(screen.getByTestId("inspect.summary.release").textContent).toBe("2.0.0-rc.21");
    expect(screen.getByTestId("inspect.summary.lineage").textContent).toBe(
      "bos://dev.everything.near/everything.dev",
    );
    expect(screen.getByTestId("inspect.summary.deploy").textContent).toBe(
      "secret-servi… · 1 drifted",
    );
    expect(screen.getByTestId("inspect.summary.owner").textContent).toBe(
      "auth (authenticated) — /settings",
    );
  });

  it("shows composed sources and backends with kinds, availability, and digests", async () => {
    hangingFetch();
    await openInspector("/");
    expect(screen.getByTestId("inspect.summary.source.ui").textContent).toBe("ui (core) · local");
    expect(screen.getByTestId("inspect.summary.source.auth").textContent).toBe(
      "auth (auth-ui) · local · 1 route",
    );
    expect(screen.getByTestId("inspect.summary.source.docs").textContent).toBe(
      "docs (plugin-ui) · remote · sha256-docsm…",
    );
    expect(screen.getByTestId("inspect.summary.backend.auth").textContent).toBe(
      "auth (auth) · 2.0.0-rc.8 · sha256-contr…",
    );
  });

  it("marks the current route in the routes tab", async () => {
    hangingFetch();
    await openInspector("/settings");
    fireEvent.click(screen.getByTestId("inspect.tab.routes"));
    expect(screen.getByTestId("inspect.routes._authenticated/settings").textContent).toContain(
      "you are here",
    );
    expect(screen.getByTestId("inspect.routes._authenticated/chat").textContent).not.toContain(
      "you are here",
    );
  });

  it("renders the manifest and config tabs redacted — full digests and the compose payload never show", async () => {
    hangingFetch();
    await openInspector("/");
    fireEvent.click(screen.getByTestId("inspect.tab.manifest"));
    const manifest = screen.getByTestId("inspect.manifest").textContent ?? "";
    expect(manifest).toContain("sha256-docsm…");
    expect(manifest).not.toContain("sha256-docsmanifest456");

    fireEvent.click(screen.getByTestId("inspect.tab.config"));
    const config = screen.getByTestId("inspect.config").textContent ?? "";
    expect(config).toContain("spike.near");
    expect(config).not.toContain("digest-abc");
    expect(config).not.toContain("secret-serving-digest-abc123");
    expect(screen.queryByText(/secret-serving-digest-abc123/)).toBeNull();
  });

  it("says so when a source is unresolved and claims are declined — it never guesses", async () => {
    hangingFetch();
    const mapWithProblems: RuntimeMapData = {
      ...runtimeMap,
      unresolved: [{ key: "nostr", kind: "plugin-ui", reason: "fetch failed: HTTP 404 Not Found" }],
      declined: [
        {
          owner: "proposals",
          id: "_authenticated",
          cause: "core-wins",
          detail: 'mount "authenticated" is declared by core ui',
        },
      ],
    };
    await renderInRouter(
      <HostSurface runtimeConfig={runtimeConfig} runtimeMap={mapWithProblems}>
        <span>app</span>
      </HostSurface>,
    );
    fireEvent.click(screen.getByTestId("host-surface.sphere"));
    fireEvent.click(screen.getByTestId("host-surface.inspect-item"));
    await screen.findByTestId("inspect.panel");
    expect(screen.getByTestId("inspect.summary.unresolved").textContent).toContain("nostr");
    expect(screen.getByTestId("inspect.summary.unresolved").textContent).toContain("HTTP 404");
    expect(screen.getByTestId("inspect.summary.declined").textContent).toContain(
      "proposals/_authenticated — core-wins",
    );
  });

  it("shows build vs serving parity per remote in the modules tab", async () => {
    stubFetch((url) =>
      url.includes("/.well-known/version")
        ? versionPayload({
            remotes: { docs: "sha256-docsmanifest456", auth: "sha256-movedauth00000000" },
          })
        : { status: "ready" },
    );
    await renderInRouter(
      <HostSurface runtimeConfig={runtimeConfig} runtimeMap={runtimeMap}>
        <span>app</span>
      </HostSurface>,
    );
    fireEvent.click(screen.getByTestId("host-surface.sphere"));
    fireEvent.click(screen.getByTestId("host-surface.inspect-item"));
    await screen.findByTestId("inspect.panel");
    fireEvent.click(screen.getByTestId("inspect.tab.modules"));
    expect(screen.getByTestId("inspect.modules.docs").textContent).toContain("build = serving");
    expect(screen.getByTestId("inspect.modules.auth").textContent).not.toContain("build = serving");
  });

  it("the popover names the status, publishing namespace, and page owner", async () => {
    clearStorage();
    stubFetch((url) =>
      url.includes("/.well-known/version") ? versionPayload({}) : { status: "ready" },
    );
    await renderInRouter(
      <HostSurface runtimeConfig={runtimeConfig} runtimeMap={runtimeMap}>
        <span>app</span>
      </HostSurface>,
      "/settings",
    );
    await waitFor(() =>
      expect(screen.getByTestId("host-surface.sphere").getAttribute("data-status")).toBe("ok"),
    );
    fireEvent.click(screen.getByTestId("host-surface.sphere"));
    expect(screen.getByTestId("host-surface.status").textContent).toBe(
      "Serving matches the pinned composition",
    );
    expect(screen.getByTestId("host-surface.published").textContent).toBe(
      "Published under spike.near",
    );
    expect(screen.getByTestId("host-surface.owner").textContent).toBe("This page · auth");
  });

  it("give this page to my agent copies a prompt with origin, path, and the safety line", async () => {
    clearStorage();
    hangingFetch();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    await renderInRouter(
      <HostSurface runtimeConfig={runtimeConfig} runtimeMap={runtimeMap}>
        <span>app</span>
      </HostSurface>,
    );
    fireEvent.click(screen.getByTestId("host-surface.sphere"));
    fireEvent.click(screen.getByTestId("host-surface.handoff-item"));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const prompt = writeText.mock.calls[0][0] as string;
    expect(prompt).toContain("/llms.txt");
    expect(prompt).toContain("/api/mcp");
    expect(prompt).toContain("The current page is");
    expect(prompt.endsWith("Use bos login when needed; ask before publishing or spending.")).toBe(
      true,
    );
  });
});
