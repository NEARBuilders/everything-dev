import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildLayers,
  clearWorkspaceRootCache,
  DepsBuildFailure,
  ensureFreshDeps,
  findWorkspaceRoot,
  localDepsOf,
  mtimeStalenessOracle,
  type WorkspaceMember,
  type WorkspaceRoot,
} from "../../src/services/workspace/workspace";

const tmpDirs: string[] = [];

function makeRoot(layout: Record<string, Record<string, unknown>>): string {
  const dir = mkdtempSync(join(tmpdir(), "workspace-"));
  tmpDirs.push(dir);
  for (const [relPath, manifest] of Object.entries(layout)) {
    const memberDir = join(dir, relPath);
    mkdirSync(memberDir, { recursive: true });
    writeFileSync(join(memberDir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  }
  clearWorkspaceRootCache();
  return dir;
}

function makeRootFromMembers(rootDir: string, members: readonly WorkspaceMember[]): WorkspaceRoot {
  return { dir: rootDir, members };
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
  clearWorkspaceRootCache();
});

describe("localDepsOf", () => {
  const rootDir = "/";
  const member = (name: string, localDeps: readonly string[]): WorkspaceMember => ({
    name,
    dir: `${rootDir}${name}`,
    localDeps,
  });

  it("closes over transitive declared edges, dependencies before dependents", () => {
    const root = makeRootFromMembers(rootDir, [
      member("every-plugin", []),
      member("everything-dev", ["every-plugin"]),
      member("ui", ["everything-dev", "every-plugin", "better-near-auth"]),
      member("better-near-auth", []),
    ]);

    const closure = localDepsOf(root, [`${rootDir}ui`]);

    expect(closure.map((entry) => entry.name)).toEqual([
      "every-plugin",
      "everything-dev",
      "better-near-auth",
    ]);
  });

  it("excludes the targets themselves", () => {
    const root = makeRootFromMembers(rootDir, [member("ui", []), member("api", ["ui"])]);

    expect(localDepsOf(root, [`${rootDir}api`, `${rootDir}ui`]).map((e) => e.name)).toEqual(["ui"]);
  });

  it("ignores dependencies that are not workspace members", () => {
    const root = makeRootFromMembers(rootDir, [member("api", ["react", "zod", "effect"])]);

    expect(localDepsOf(root, [`${rootDir}api`])).toEqual([]);
  });

  it("returns empty when a target dir is not a member", () => {
    const root = makeRootFromMembers(rootDir, [member("ui", [])]);

    expect(localDepsOf(root, ["/elsewhere/not-a-member"])).toEqual([]);
  });

  it("survives cycles and emits each member once", () => {
    const root = makeRootFromMembers(rootDir, [
      member("a", ["b"]),
      member("b", ["a"]),
      member("c", ["a", "b"]),
    ]);

    const closure = localDepsOf(root, [`${rootDir}c`]);

    expect(closure.map((entry) => entry.name).sort()).toEqual(["a", "b"]);
  });

  it("deduplicates shared dependencies across diamond targets", () => {
    const root = makeRootFromMembers(rootDir, [
      member("base", []),
      member("left", ["base"]),
      member("right", ["base"]),
    ]);

    const closure = localDepsOf(root, [`${rootDir}left`, `${rootDir}right`]);

    expect(closure.map((entry) => entry.name)).toEqual(["base"]);
  });
});

describe("findWorkspaceRoot", () => {
  it("finds the nearest package.json declaring workspaces and enumerates members", () => {
    const root = makeRoot({
      "pkgs/base": { name: "base", dependencies: { react: "*" } },
      app: { name: "app", dependencies: { base: "*" } },
      stray: { name: "stray-without-workspace-coverage" },
    });
    writeFileSync(
      join(root, "package.json"),
      `${JSON.stringify({ workspaces: { packages: ["pkgs/*", "app"] } }, null, 2)}\n`,
    );

    const found = findWorkspaceRoot(join(root, "pkgs", "base"));

    expect(found?.dir).toBe(root);
    expect(found?.members.map((member) => member.name).sort()).toEqual(["app", "base"]);
    const base = found?.members.find((member) => member.name === "base");
    expect(base?.localDeps).toEqual([]);
    const app = found?.members.find((member) => member.name === "app");
    expect(app?.localDeps).toEqual(["base"]);
  });

  it("accepts array-form workspaces globs and skips glob dirs without package.json", () => {
    const root = makeRoot({ "packages/one": { name: "one" } });
    mkdirSync(join(root, "packages", "empty"), { recursive: true });
    writeFileSync(
      join(root, "package.json"),
      `${JSON.stringify({ workspaces: ["packages/*"] })}\n`,
    );

    const found = findWorkspaceRoot(root);

    expect(found?.members.map((member) => member.name)).toEqual(["one"]);
  });

  it("returns null when no ancestor declares workspaces", () => {
    const root = makeRoot({ nested: { name: "nested" } });

    expect(findWorkspaceRoot(join(root, "nested"))).toBeNull();
  });

  it("memoizes per start dir and honors the cache clear", () => {
    const root = makeRoot({ pkg: { name: "pkg" } });
    writeFileSync(join(root, "package.json"), `${JSON.stringify({ workspaces: ["pkg"] })}\n`);

    expect(findWorkspaceRoot(root)?.members).toHaveLength(1);
    writeFileSync(join(root, "pkg", "package.json"), `${JSON.stringify({ name: "renamed" })}\n`);
    expect(findWorkspaceRoot(root)?.members).toHaveLength(1);
    clearWorkspaceRootCache();
    expect(findWorkspaceRoot(root)?.members.map((member) => member.name)).toEqual(["renamed"]);
  });
});

describe("buildLayers", () => {
  const member = (name: string, localDeps: readonly string[]): WorkspaceMember => ({
    name,
    dir: `/x/${name}`,
    localDeps,
  });

  it("orders a chain one layer at a time, dependencies first", () => {
    const layers = buildLayers([
      member("everything-dev", ["better-near-auth", "every-plugin"]),
      member("better-near-auth", []),
      member("every-plugin", []),
    ]);

    expect(layers.map((layer) => layer.map((m) => m.name).sort())).toEqual([
      ["better-near-auth", "every-plugin"],
      ["everything-dev"],
    ]);
  });

  it("groups independent members into the same layer", () => {
    const layers = buildLayers([
      member("base", []),
      member("left", ["base"]),
      member("right", ["base"]),
    ]);

    expect(layers.map((layer) => layer.map((m) => m.name).sort())).toEqual([
      ["base"],
      ["left", "right"],
    ]);
  });

  it("throws on a dependency cycle", () => {
    expect(() => buildLayers([member("a", ["b"]), member("b", ["a"])])).toThrowError(/cycle/);
  });
});

function writeBuildFixture(root: string, name: string, deps: Record<string, string>): string {
  const memberDir = join(root, "pkgs", name);
  mkdirSync(memberDir, { recursive: true });
  writeFileSync(
    join(memberDir, "package.json"),
    `${JSON.stringify(
      {
        name,
        module: "dist/index.mjs",
        scripts: { build: "mkdir -p dist && printf 'built' > dist/index.mjs" },
        dependencies: deps,
      },
      null,
      2,
    )}\n`,
  );
  mkdirSync(join(memberDir, "src"), { recursive: true });
  writeFileSync(join(memberDir, "src", "index.ts"), "export {};\n");
  return memberDir;
}

describe("ensureFreshDeps", () => {
  it("builds the stale dependency closure and reports it", async () => {
    const { root, app } = writeGraph();

    const report = await ensureFreshDeps(root, [app]);

    expect(report.rebuilt.map((member) => member.name).sort()).toEqual(["base", "mid"]);
    expect(report.fresh).toEqual([]);
  });

  it("treats freshly built members as fresh on the next run", async () => {
    const { root, app, mid, base } = writeGraph();
    await ensureFreshDeps(root, [app]);
    const future = new Date(Date.now() + 60_000);
    for (const dir of [mid, base]) {
      utimesSync(join(dir, "dist", "index.mjs"), future, future);
    }

    const report = await ensureFreshDeps(root, [app]);

    expect(report.rebuilt).toEqual([]);
    expect(report.fresh.map((member) => member.name).sort()).toEqual(["base", "mid"]);
  });

  it("rebuilds only the member whose sources changed", async () => {
    const { root, app, mid, base } = writeGraph();
    await ensureFreshDeps(root, [app]);
    const future = new Date(Date.now() + 60_000);
    for (const dir of [mid, base]) {
      utimesSync(join(dir, "dist", "index.mjs"), future, future);
    }
    writeFileSync(join(mid, "src", "index.ts"), "export const changed = true;\n");

    const report = await ensureFreshDeps(root, [app]);

    expect(report.rebuilt.map((member) => member.name)).toEqual(["mid"]);
    expect(report.fresh.map((member) => member.name)).toEqual(["base"]);
  });

  it("builds all closure members when forced", async () => {
    const { root, app, mid, base } = writeGraph();
    await ensureFreshDeps(root, [app]);
    const future = new Date(Date.now() + 60_000);
    for (const dir of [mid, base]) {
      utimesSync(join(dir, "dist", "index.mjs"), future, future);
    }

    const report = await ensureFreshDeps(root, [app], { force: true });

    expect(report.rebuilt.map((member) => member.name).sort()).toEqual(["base", "mid"]);
  });

  it("marks subpath-only packages (no root export) stale via their first dist subpath", async () => {
    const root = makeRoot({});
    writeFileSync(
      join(root, "package.json"),
      `${JSON.stringify({ workspaces: ["pkgs/*", "app"] })}\n`,
    );
    const appDir = join(root, "app");
    mkdirSync(appDir, { recursive: true });
    writeFileSync(
      join(appDir, "package.json"),
      `${JSON.stringify({ name: "app", dependencies: { subonly: "*" } })}\n`,
    );
    const memberDir = join(root, "pkgs", "subonly");
    mkdirSync(join(memberDir, "src"), { recursive: true });
    writeFileSync(
      join(memberDir, "package.json"),
      `${JSON.stringify({
        name: "subonly",
        exports: {
          "./db": {
            require: "./dist/db/index.cjs",
            import: "./dist/db/index.mjs",
          },
        },
        scripts: {
          build:
            "mkdir -p dist/db && printf 'built' > dist/db/index.cjs && printf 'built' > dist/db/index.mjs",
        },
      })}\n`,
    );
    writeFileSync(join(memberDir, "src", "index.ts"), "export {};\n");

    const first = await ensureFreshDeps(root, [appDir]);
    expect(first.rebuilt.map((member) => member.name)).toEqual(["subonly"]);

    const future = new Date(Date.now() + 60_000);
    utimesSync(join(memberDir, "dist", "db", "index.mjs"), future, future);

    const second = await ensureFreshDeps(root, [appDir]);
    expect(second.rebuilt).toEqual([]);
    expect(second.fresh.map((member) => member.name)).toEqual(["subonly"]);
  });

  it("throws DepsBuildFailure naming the failing member", async () => {
    const root = makeRoot({});
    writeFileSync(
      join(root, "package.json"),
      `${JSON.stringify({ workspaces: ["pkgs/*", "app"] })}\n`,
    );
    const app = join(root, "app");
    mkdirSync(app, { recursive: true });
    writeFileSync(
      join(app, "package.json"),
      `${JSON.stringify({ name: "app", dependencies: { broken: "*" } })}\n`,
    );
    const broken = join(root, "pkgs", "broken");
    mkdirSync(broken, { recursive: true });
    writeFileSync(
      join(broken, "package.json"),
      `${JSON.stringify({
        name: "broken",
        module: "dist/index.mjs",
        scripts: { build: "mkdir -p dist && exit 3" },
      })}\n`,
    );

    const outcome = await ensureFreshDeps(root, [app]).then(
      () => null,
      (error: unknown) => error,
    );

    expect(outcome).toBeInstanceOf(DepsBuildFailure);
    const failure = outcome as DepsBuildFailure;
    expect(failure.failures.map((entry) => entry.member.name)).toEqual(["broken"]);
    expect(failure.failures[0].exitCode).toBe(3);
    expect(failure.message).toContain("broken");
  });

  it("builds a stale closure in dependency order — deps finish before dependents start", async () => {
    const root = makeRoot({});
    writeFileSync(
      join(root, "package.json"),
      `${JSON.stringify({ workspaces: ["pkgs/*", "app"] }, null, 2)}\n`,
    );
    const orderLog = join(root, "build-order.log");
    const writeOrdered = (name: string, deps: Record<string, string>): string => {
      const memberDir = join(root, "pkgs", name);
      mkdirSync(memberDir, { recursive: true });
      writeFileSync(
        join(memberDir, "package.json"),
        `${JSON.stringify(
          {
            name,
            module: "dist/index.mjs",
            scripts: { build: `printf '${name}\\n' >> ${JSON.stringify(orderLog)}` },
            dependencies: deps,
          },
          null,
          2,
        )}\n`,
      );
      return memberDir;
    };
    const app = join(root, "app");
    mkdirSync(app, { recursive: true });
    writeFileSync(
      join(app, "package.json"),
      `${JSON.stringify({ name: "app", dependencies: { mid: "*" } })}\n`,
    );
    writeOrdered("mid", { base: "*" });
    writeOrdered("base", {});

    await ensureFreshDeps(root, [app]);

    expect(readFileSync(orderLog, "utf-8").trim().split("\n")).toEqual(["base", "mid"]);
  });

  it("is a no-op when the start dir belongs to no workspace", async () => {
    const root = makeRoot({ pkg: { name: "pkg" } });

    const report = await ensureFreshDeps(join(root, "pkg"), []);

    expect(report).toEqual({ rebuilt: [], fresh: [] });
  });

  it("stays a no-op for a workspace root whose globs match no members", async () => {
    const root = makeRoot({ pkg: { name: "pkg" } });
    writeFileSync(
      join(root, "package.json"),
      `${JSON.stringify({ workspaces: ["matches-nothing/*"] })}\n`,
    );

    const report = await ensureFreshDeps(root, [join(root, "pkg")]);

    expect(report).toEqual({ rebuilt: [], fresh: [] });
  });
});

describe("ensureFreshDeps default oracle (#1176)", () => {
  it("judges a content edit under an old mtime stale — the mtime blind spot", async () => {
    const { root, app, mid } = writeGraph();
    await ensureFreshDeps(root, [app]);
    const past = new Date(Date.now() - 120_000);
    writeFileSync(join(mid, "src", "index.ts"), "export const changed = true;\n");
    utimesSync(join(mid, "src", "index.ts"), past, past);

    const report = await ensureFreshDeps(root, [app]);

    expect(report.rebuilt.map((member) => member.name)).toEqual(["mid"]);
  });

  it("judges an mtime-only touch of unchanged content fresh", async () => {
    const { root, app, mid } = writeGraph();
    await ensureFreshDeps(root, [app]);
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(mid, "src", "index.ts"), future, future);

    const report = await ensureFreshDeps(root, [app]);

    expect(report.rebuilt).toEqual([]);
    expect(report.fresh.map((member) => member.name).sort()).toEqual(["base", "mid"]);
  });
});
function writeGraph(): { root: string; app: string; mid: string; base: string } {
  const root = makeRoot({});
  writeFileSync(
    join(root, "package.json"),
    `${JSON.stringify({ workspaces: ["pkgs/*", "app"] }, null, 2)}\n`,
  );
  const app = writeBuildFixture(root, "app", { mid: "*" });
  const mid = writeBuildFixture(root, "mid", { base: "*" });
  const base = writeBuildFixture(root, "base", {});
  return { root, app, mid, base };
}

describe("ensureFreshDeps staleness oracle seam", () => {
  it("consults the injected oracle instead of the mtime default", async () => {
    const { root, app } = writeGraph();
    const judged: string[] = [];

    const report = await ensureFreshDeps(root, [app], {
      oracle: {
        isStale: async (member) => {
          judged.push(member.name);
          return member.name === "mid";
        },
      },
    });

    expect(judged.sort()).toEqual(["base", "mid"]);
    expect(report.rebuilt.map((member) => member.name)).toEqual(["mid"]);
    expect(report.fresh.map((member) => member.name)).toEqual(["base"]);
  });

  it("force skips the oracle entirely", async () => {
    const { root, app } = writeGraph();

    const report = await ensureFreshDeps(root, [app], {
      force: true,
      oracle: {
        isStale: async () => {
          throw new Error("oracle must not run under force");
        },
      },
    });

    expect(report.rebuilt.map((member) => member.name).sort()).toEqual(["base", "mid"]);
  });

  it("accepts an explicit mtime oracle through the seam — the no-workspace-frame fallback choice", async () => {
    const { root, app, mid, base } = writeGraph();
    await ensureFreshDeps(root, [app]);
    const future = new Date(Date.now() + 60_000);
    for (const dir of [mid, base]) {
      utimesSync(join(dir, "dist", "index.mjs"), future, future);
    }

    const report = await ensureFreshDeps(root, [app], {
      oracle: mtimeStalenessOracle,
    });

    expect(report.rebuilt).toEqual([]);
    expect(report.fresh.map((member) => member.name).sort()).toEqual(["base", "mid"]);
  });
});
