import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { widenRouteTreeWithComposedRoutes } from "../../src/services/codegen/route-tree-composed";
import type { ComposedRoute } from "../../src/services/codegen/runtime-map";

const STOCK_TREE = `import { createRoute } from "@tanstack/react-router";
import { rootRoute } from "./root";

const AuthRoute = createRoute({
  id: "/auth",
  path: "/auth",
  getParentRoute: () => rootRoute,
});

export const routeTree = rootRoute.addChildren([AuthRoute]);

export interface FileRoutesByFullPath {
  "/auth": typeof AuthRoute,
}
export interface FileRoutesByTo {
  "/auth": typeof AuthRoute,
}
export interface FileRoutesById {
  __root__: typeof rootRoute,
  "/auth": typeof AuthRoute,
}
export interface FileRouteTypes {
  fullPaths:
    | "/auth"
  to:
    | "/auth"
  id:
    | "__root__"
    | "/auth"
  fileRoutesByFullPath: FileRoutesByFullPath
  fileRoutesByTo: FileRoutesByTo
  fileRoutesById: FileRoutesById
}
`;

const composedRoute = (overrides: Partial<ComposedRoute> = {}): ComposedRoute => ({
  id: "/settings",
  owner: "auth",
  mount: "auth",
  type: "path",
  path: "/settings",
  parentId: null,
  fullPath: "/settings",
  core: false,
  nav: null,
  ...overrides,
});

const createdDirs: string[] = [];
function setup(tree: string): string {
  const dir = mkdtempSync(join(tmpdir(), "route-tree-widening-"));
  createdDirs.push(dir);
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "routeTree.gen.ts"), tree);
  return dir;
}

afterEach(() => {
  for (const dir of createdDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("widenRouteTreeWithComposedRoutes", () => {
  it("appends the composed paths to the tree types and emits typing-only nodes", () => {
    const dir = setup(STOCK_TREE);
    const result = widenRouteTreeWithComposedRoutes(dir, [composedRoute()]);
    expect(result?.paths).toBe(1);
    expect(result?.nodes).toBe(1);

    const widened = readFileSync(join(dir, "src", "routeTree.gen.ts"), "utf8");
    expect(widened).toContain(`"/settings": typeof ComposedAuthSettingsRoute, // composed`);
    expect(widened).toContain(`    | "/settings" // composed`);
    expect(widened).toContain(`const ComposedAuthSettingsRoute = composedCreateRoute({`);
    expect(widened).toContain(`getParentRoute: () => AuthRoute,`);
    expect(widened).toContain("KEEP: Composed plugin routes");
  });

  it("re-applies idempotently: the second generation reproduces the first output", () => {
    const dir = setup(STOCK_TREE);
    widenRouteTreeWithComposedRoutes(dir, [composedRoute()]);
    const afterFirst = readFileSync(join(dir, "src", "routeTree.gen.ts"), "utf8");
    widenRouteTreeWithComposedRoutes(dir, [composedRoute()]);
    const afterSecond = readFileSync(join(dir, "src", "routeTree.gen.ts"), "utf8");
    expect(afterSecond).toBe(afterFirst);
  });

  it("fails loud in strict mode when a mount variable is missing from the tree", () => {
    const dir = setup(STOCK_TREE);
    const strict = () =>
      widenRouteTreeWithComposedRoutes(dir, [composedRoute({ mount: "ghost" })], { strict: true });
    expect(strict).toThrow(/mount route variables missing/);

    const relaxed = widenRouteTreeWithComposedRoutes(dir, [composedRoute({ mount: "ghost" })]);
    expect(relaxed?.paths).toBe(0);
    expect(relaxed?.notes[0]).toMatch(/mount route variables missing/);
    expect(readFileSync(join(dir, "src", "routeTree.gen.ts"), "utf8")).toBe(STOCK_TREE);
  });

  it("fails loud instead of silently shrinking when the generator layout is not recognized", () => {
    const drifted = STOCK_TREE.replace("  id:\n", "");
    const dir = setup(drifted);
    const strict = () => widenRouteTreeWithComposedRoutes(dir, [composedRoute()], { strict: true });
    expect(strict).toThrow(/layout not recognized/);
    expect(readFileSync(join(dir, "src", "routeTree.gen.ts"), "utf8")).toBe(drifted);

    const relaxed = widenRouteTreeWithComposedRoutes(dir, [composedRoute()]);
    expect(relaxed?.paths).toBe(0);
    expect(relaxed?.notes.join(" ")).toMatch(/layout not recognized/);
    expect(readFileSync(join(dir, "src", "routeTree.gen.ts"), "utf8")).toBe(drifted);
  });
});
