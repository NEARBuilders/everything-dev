import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type BuildTargetsDeps,
  buildWorkspaceTargets,
  trainBuildEnv,
  type WorkspaceBuildOutcome,
  type WorkspaceBuildRender,
  type WorkspaceStalenessRow,
} from "../../src/services/workspace/build-train";
import type { BosConfig } from "../../src/types";

const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});

const tmpRoots: string[] = [];

afterEach(() => {
  for (const dir of tmpRoots.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

afterEach(() => {
  consoleSpy.mockClear();
  return () => consoleSpy.mockRestore();
});

const configDir = tmpdir();

const bosConfig = {
  account: "dev.everything.near",
  app: {
    ui: { development: "local:ui" },
    host: { development: "local:host" },
    api: { development: "local:api" },
  },
  plugins: {},
} as unknown as BosConfig;

function makeDeps(
  overrides: {
    run?: BuildTargetsDeps["runChild"];
    freshDeps?: BuildTargetsDeps["freshDeps"];
    render?: WorkspaceBuildRender;
  } = {},
): BuildTargetsDeps {
  return {
    runChild: overrides.run ?? (async () => ({ stdout: "", stderr: "", exitCode: 0 })),
    freshDeps: overrides.freshDeps ?? (async () => ({ rebuilt: [], fresh: [] })),
    fileExists: async () => true,
    render: overrides.render,
  };
}

type RunEvent = { target: string; event: "start" | "end" };

async function runDeploy(input: { targets?: string[]; deps?: BuildTargetsDeps }) {
  return buildWorkspaceTargets(
    {
      configDir,
      bosConfig,
      runtimeConfig: null,
      targets: input.targets ?? ["ui", "host"],
      deploy: true,
      verbose: false,
    },
    input.deps ?? makeDeps(),
  );
}

describe("buildWorkspaceTargets", () => {
  it("runs the deploy build train with non-host targets in parallel and host after", async () => {
    const events: RunEvent[] = [];
    const run = async (_cmd: string, _args: string[], opts: { cwd?: string } | undefined) => {
      const target = opts.cwd?.split("/").pop() ?? "?";
      events.push({ target, event: "start" });
      await Promise.resolve();
      events.push({ target, event: "end" });
      return { stdout: "", stderr: "", exitCode: 0 };
    };

    const { built } = await runDeploy({ deps: makeDeps({ run }) });

    expect(built).toEqual(["ui", "host"]);
    expect(events.map((e) => `${e.target}:${e.event}`)).toEqual([
      "ui:start",
      "ui:end",
      "host:start",
      "host:end",
    ]);
  });

  it("buffers child stderr and attributes warnings to the workspace outcome", async () => {
    const run = async (
      _cmd: string,
      _args: string[],
      opts: { onChunk?: (stream: "stdout" | "stderr", chunk: Buffer) => void } | undefined,
    ) => {
      // Simulate a plugin build via the chunk stream: a banner line, a
      // WARNING box, ordinary noise.
      opts?.onChunk?.("stderr", Buffer.from("$ every-plugin build\n"));
      opts?.onChunk?.("stderr", Buffer.from("WARNING in ./src/index.ts\n"));
      opts?.onChunk?.("stderr", Buffer.from("  ⚠ something smells (rsbuild)\n\n"));
      return { stdout: "", stderr: "", exitCode: 0 };
    };

    const outcomes: WorkspaceBuildOutcome[] = [];
    const render: WorkspaceBuildRender = { outcome: (o) => outcomes.push(o) };
    const { built } = await runDeploy({
      targets: ["ui"],
      deps: makeDeps({ run, render }),
    });

    expect(built).toEqual(["ui"]);
    const warnings = outcomes[0]?.warnings ?? [];
    expect(warnings.some((w) => w.includes("WARNING in ./src/index.ts"))).toBe(true);
    expect(warnings.some((w) => w.includes("every-plugin build"))).toBe(false);
  });

  it("caps parallel deploy builds at the input concurrency", async () => {
    let running = 0;
    let maxRunning = 0;
    let releases: Array<() => void> = [];
    const run = async (_cmd: string, _args: string[], _opts: { cwd?: string } | undefined) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise<void>((resolve) => releases.push(resolve));
      running -= 1;
      return { stdout: "", stderr: "", exitCode: 0 };
    };
    const deferredRun = new Proxy(run, {
      // Release each build on its next tick after all four start, so the cap
      // is what bounds concurrency — not early completions.
      apply(target, _context, args) {
        const result = Reflect.apply(target, _context, args);
        queueMicrotask(() => {
          const release = releases.shift();
          release?.();
        });
        return result;
      },
    });

    const scopedConfig = {
      ...bosConfig,
      plugins: {
        votes: { development: "local:plugins/votes" },
        registry: { development: "local:plugins/registry" },
      },
    } as unknown as BosConfig;

    const { built } = await buildWorkspaceTargets(
      {
        configDir,
        bosConfig: scopedConfig,
        runtimeConfig: null,
        targets: ["ui", "api", "votes", "registry", "host"],
        deploy: true,
        verbose: false,
        concurrency: 2,
      },
      makeDeps({ run: deferredRun }),
    );

    expect(built).toContain("ui");
    expect(maxRunning).toBe(2);
    releases = [];
  });

  it("attributes captured stderr to the workspace outcome", async () => {
    const outcomes: WorkspaceBuildOutcome[] = [];
    const render: WorkspaceBuildRender = {
      outcome: (outcome) => outcomes.push(outcome),
    };

    await runDeploy({
      targets: ["ui"],
      deps: makeDeps({
        run: async () => ({ stdout: "", stderr: "warn: deprecation\n", exitCode: 0 }),
        render,
      }),
    });

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.key).toBe("ui");
    expect(outcomes[0]?.stderr).toBe("warn: deprecation\n");
  });

  it("renders banner, outcomes and a trailing newline through the render dep without touching the console", async () => {
    const banners: number[] = [];
    const rendered: string[] = [];
    const ends: boolean[] = [];
    const render: WorkspaceBuildRender = {
      banner: (total) => banners.push(total),
      prerequisites: (names) => rendered.push(`prerequisites:${names.join(",")}`),
      outcome: (outcome) => rendered.push(`${outcome.success ? "ok" : "err"}:${outcome.key}`),
      end: () => ends.push(true),
    };

    const { deployResults } = await runDeploy({ deps: makeDeps({ render }) });

    expect(banners).toEqual([2]);
    expect(rendered).toEqual(["ok:ui", "ok:host"]);
    expect(ends).toEqual([true]);
    expect(consoleSpy).not.toHaveBeenCalled();
    expect(deployResults?.map((r) => r.key)).toEqual(["ui", "host"]);
  });

  it("renders rebuilt prerequisites with their workspace names", async () => {
    const rendered: string[] = [];
    const render: WorkspaceBuildRender = {
      prerequisites: (names) => rendered.push(names.join(",")),
    };

    await runDeploy({
      targets: ["ui"],
      deps: makeDeps({
        render,
        freshDeps: async () => ({
          rebuilt: [{ name: "every-plugin", dir: "", localDeps: [] }],
          fresh: [],
        }),
      }),
    });

    expect(rendered).toEqual(["every-plugin"]);
  });

  it("reports a failed workspace with the output tail and excludes it from built", async () => {
    const outcomes: WorkspaceBuildOutcome[] = [];
    const render: WorkspaceBuildRender = {
      outcome: (outcome) => outcomes.push(outcome),
    };

    const { built, deployResults } = await runDeploy({
      targets: ["ui"],
      deps: makeDeps({
        render,
        run: async () => ({
          stdout: "line1\nline2\nline3\nline4\nline5\nline6",
          stderr: "",
          exitCode: 2,
        }),
      }),
    });

    expect(built).toEqual([]);
    expect(deployResults?.[0]?.success).toBe(false);
    expect(outcomes[0]?.error).toContain("Build failed (exit code 2)");
    expect(outcomes[0]?.error).toContain("line3");
    expect(outcomes[0]?.error).not.toContain("line1\nline2");
  });

  it("emits no outcome events in non-deploy mode", async () => {
    const rendered: WorkspaceBuildOutcome[] = [];
    const render: WorkspaceBuildRender = { outcome: (outcome) => rendered.push(outcome) };

    const { built } = await buildWorkspaceTargets(
      {
        configDir,
        bosConfig,
        runtimeConfig: null,
        targets: ["ui", "host"],
        deploy: false,
      },
      makeDeps({ render }),
    );

    expect(built).toEqual(["ui", "host"]);
    expect(rendered).toEqual([]);
  });

  it("consults the content-hash oracle on every train; forceBuild keeps the blanket force", async () => {
    const wsRoot = mkdtempSync(join(tmpdir(), "bos-train-root-"));
    tmpRoots.push(wsRoot);
    writeFileSync(join(wsRoot, "pnpm-workspace.yaml"), "packages:\n  - ui\n");
    mkdirSync(join(wsRoot, "ui"), { recursive: true });
    writeFileSync(join(wsRoot, "ui", "package.json"), `${JSON.stringify({ name: "ui" })}\n`);

    const calls: { force?: boolean; oracle?: boolean }[] = [];
    const probe = async (
      _start: unknown,
      _dirs: unknown,
      opts: { force?: boolean; oracle?: unknown },
    ) => {
      calls.push({ force: opts?.force, oracle: opts?.oracle !== undefined });
      return { rebuilt: [], fresh: [] };
    };

    const run = async (targets: string[], deploy: boolean, forceBuild?: boolean) =>
      buildWorkspaceTargets(
        {
          configDir: wsRoot,
          bosConfig,
          runtimeConfig: null,
          targets,
          deploy,
          verbose: false,
          ...(forceBuild ? { forceBuild: true } : {}),
        },
        makeDeps({ freshDeps: probe }),
      );

    await run(["ui"], true);
    await run(["ui"], true, true);
    await run(["ui"], false);
    await run(["ui"], false, true);

    expect(calls).toEqual([
      { force: false, oracle: true },
      { force: true, oracle: false },
      { force: false, oracle: true },
      { force: true, oracle: false },
    ]);
  });

  it("skips targets that resolve to no local workspace", async () => {
    const { built, skipped } = await runDeploy({ targets: ["ui", "remote-plugin"] });

    expect(built).toEqual(["ui"]);
    expect(skipped).toEqual(["remote-plugin"]);
  });

  it("stamps deploy build children with MF_BUILD_VERSION from the installed framework version (#546)", async () => {
    const root = mkdtempSync(join(tmpdir(), "mf-build-version-"));
    tmpRoots.push(root);
    writeFileSync(join(root, "package.json"), "{}\n");
    mkdirSync(join(root, "node_modules", "everything-dev"), { recursive: true });
    writeFileSync(
      join(root, "node_modules", "everything-dev", "package.json"),
      `${JSON.stringify({ name: "everything-dev", version: "2.0.0-rc.18" })}\n`,
    );
    mkdirSync(join(root, "ui"), { recursive: true });
    writeFileSync(join(root, "ui", "package.json"), "{}\n");

    const envs: Array<Record<string, string>> = [];
    await buildWorkspaceTargets(
      {
        configDir: root,
        bosConfig,
        runtimeConfig: null,
        targets: ["ui"],
        deploy: true,
        verbose: false,
      },
      makeDeps({
        run: async (_cmd, _args, opts) => {
          envs.push(opts.env as Record<string, string>);
          return { stdout: "", stderr: "", exitCode: 0 };
        },
      }),
    );

    expect(envs.length).toBeGreaterThan(0);
    expect(envs.every((env) => env.MF_BUILD_VERSION === "2.0.0-rc.18")).toBe(true);
  });

  it("dev builds carry no MF_BUILD_VERSION — the toolchain keeps its workspace fallback", async () => {
    const envs: Array<Record<string, string>> = [];
    await buildWorkspaceTargets(
      {
        configDir,
        bosConfig,
        runtimeConfig: null,
        targets: ["ui"],
        deploy: false,
        verbose: false,
      },
      makeDeps({
        run: async (_cmd, _args, opts) => {
          envs.push(opts.env as Record<string, string>);
          return { stdout: "", stderr: "", exitCode: 0 };
        },
      }),
    );

    expect(envs.length).toBeGreaterThan(0);
    expect(envs.every((env) => env.MF_BUILD_VERSION === undefined)).toBe(true);
  });
});

function makeRealTargetRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "build-train-live-"));
  for (const key of ["ui", "host"]) {
    mkdirSync(join(root, key), { recursive: true });
    writeFileSync(join(root, key, "package.json"), "{}\n");
  }
  tmpRoots.push(root);
  return root;
}

describe("trainBuildEnv (#940)", () => {
  const ambient = {
    BOS_UI_SSR_BUILD: "1",
    BOS_DEV_SSR_INTENT: "1",
    BOS_DEV_SERVER: "1",
    DEPLOY: "true",
    PATH: "/bin",
  };

  it("a dev-shape train build strips the session intent wires and DEPLOY, keeps the dev-server escape hatch", () => {
    const env = trainBuildEnv({ configDir, deploy: false }, ambient);
    expect(env.NODE_ENV).toBe("development");
    expect(env.BOS_UI_SSR_BUILD).toBeUndefined();
    expect(env.BOS_DEV_SSR_INTENT).toBeUndefined();
    expect(env.DEPLOY).toBeUndefined();
    expect(env.BOS_DEV_SERVER).toBe("1");
    expect(env.MF_BUILD_VERSION).toBeUndefined();
  });

  it("a deploy train build stamps production shape without the dev-session intent wires", () => {
    const root = mkdtempSync(join(tmpdir(), "train-env-"));
    tmpRoots.push(root);
    writeFileSync(join(root, "package.json"), "{}\n");
    mkdirSync(join(root, "node_modules", "everything-dev"), { recursive: true });
    writeFileSync(
      join(root, "node_modules", "everything-dev", "package.json"),
      `${JSON.stringify({ name: "everything-dev", version: "2.0.0-rc.18" })}\n`,
    );

    const env = trainBuildEnv({ configDir: root, deploy: true }, ambient);
    expect(env.NODE_ENV).toBe("production");
    expect(env.DEPLOY).toBe("true");
    expect(env.BOS_UI_SSR_BUILD).toBeUndefined();
    expect(env.BOS_DEV_SSR_INTENT).toBeUndefined();
    expect(env.MF_BUILD_VERSION).toBe("2.0.0-rc.18");
  });

  it("deploy without an installed framework version carries no MF_BUILD_VERSION", () => {
    const env = trainBuildEnv({ configDir, deploy: true }, { PATH: "/bin" });
    expect(env.MF_BUILD_VERSION).toBeUndefined();
  });
});

describe("BuildTrainService", () => {
  it("Live resolves the composition-provided render through the context", async () => {
    const rendered: string[] = [];
    const { BuildTrainService, WorkspaceBuildRenderService } = await import(
      "../../src/services/workspace/build-train"
    );
    const { Effect, Layer } = await import("effect");

    const result = await Effect.gen(function* () {
      const train = yield* BuildTrainService;
      return yield* Effect.promise(() =>
        train.buildTargets(
          {
            configDir: makeRealTargetRoot(),
            bosConfig,
            runtimeConfig: null,
            targets: ["ui"],
            deploy: true,
            verbose: false,
          },
          makeDeps(),
        ),
      );
    }).pipe(
      Effect.provide(
        BuildTrainService.Live.pipe(
          Layer.provideMerge(
            Layer.succeed(
              WorkspaceBuildRenderService,
              WorkspaceBuildRenderService.of({
                outcome: (outcome) => rendered.push(`${outcome.key}:${outcome.success}`),
              }),
            ),
          ),
        ),
      ),
      Effect.runPromise,
    );

    expect(result.built).toEqual(["ui"]);
    expect(rendered).toEqual(["ui:true"]);
  });

  it("Live falls back to a quiet render when the composition provides none", async () => {
    const { BuildTrainService } = await import("../../src/services/workspace/build-train");
    const { Effect } = await import("effect");

    const result = await Effect.gen(function* () {
      const train = yield* BuildTrainService;
      return yield* Effect.promise(() =>
        train.buildTargets(
          {
            configDir: makeRealTargetRoot(),
            bosConfig,
            runtimeConfig: null,
            targets: ["ui"],
            deploy: true,
            verbose: false,
          },
          makeDeps(),
        ),
      );
    })
      .pipe(Effect.provide(BuildTrainService.Live), Effect.runPromise)
      .then((result) => ({ ...result, renderedOk: consoleSpy.mock.calls.length === 0 }));

    expect(result.built).toEqual(["ui"]);
    expect(result.renderedOk).toBe(true);
  });
});

function makeStalenessFixture(): string {
  const root = mkdtempSync(join(tmpdir(), "bos-train-dry-"));
  tmpRoots.push(root);
  writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - ui\n");
  mkdirSync(join(root, "ui", "src"), { recursive: true });
  writeFileSync(
    join(root, "ui", "package.json"),
    `${JSON.stringify({ name: "ui", module: "dist/index.mjs" })}\n`,
  );
  writeFileSync(join(root, "ui", "src", "index.ts"), "export {};\n");
  mkdirSync(join(root, "ui", "dist"), { recursive: true });
  writeFileSync(join(root, "ui", "dist", "index.mjs"), "export {};\n");
  return root;
}

describe("dry run (#483)", () => {
  it("judges the closure through the content-hash oracle on a dev build without building", async () => {
    const root = makeStalenessFixture();

    const rows: WorkspaceStalenessRow[] = [];
    const buildCalls: string[] = [];
    const freshDepsCalls: number[] = [];

    const { built } = await buildWorkspaceTargets(
      {
        configDir: root,
        bosConfig,
        runtimeConfig: null,
        targets: ["ui"],
        deploy: false,
        verbose: false,
        dryRun: true,
      },
      makeDeps({
        run: async (_cmd, _args, opts) => {
          buildCalls.push(opts.cwd ?? "?");
          return { stdout: "", stderr: "", exitCode: 0 };
        },
        freshDeps: async () => {
          freshDepsCalls.push(1);
          return { rebuilt: [], fresh: [] };
        },
        render: { verdicts: (rendered) => rows.push(...rendered) },
      }),
    );

    expect(built).toEqual([]);
    expect(buildCalls).toEqual([]);
    expect(freshDepsCalls).toEqual([]);
    expect(rows).toEqual([
      { member: "ui", verdict: "stale", reason: "no-cache-entry", oracle: "content-hash" },
    ]);
  });

  it("deploy dry runs judge through the content-hash oracle", async () => {
    const root = makeStalenessFixture();

    const rows: WorkspaceStalenessRow[] = [];
    const buildCalls: string[] = [];

    await buildWorkspaceTargets(
      {
        configDir: root,
        bosConfig,
        runtimeConfig: null,
        targets: ["ui"],
        deploy: true,
        verbose: false,
        dryRun: true,
      },
      makeDeps({
        run: async (_cmd, _args, opts) => {
          buildCalls.push(opts.cwd ?? "?");
          return { stdout: "", stderr: "", exitCode: 0 };
        },
        render: { verdicts: (rendered) => rows.push(...rendered) },
      }),
    );

    expect(buildCalls).toEqual([]);
    expect(rows).toEqual([
      { member: "ui", verdict: "stale", reason: "no-cache-entry", oracle: "content-hash" },
    ]);
  });

  it("forceBuild turns every deploy dry-run row forced with reason null", async () => {
    const root = makeStalenessFixture();

    const rows: WorkspaceStalenessRow[] = [];
    const buildCalls: string[] = [];

    await buildWorkspaceTargets(
      {
        configDir: root,
        bosConfig,
        runtimeConfig: null,
        targets: ["ui"],
        deploy: true,
        verbose: false,
        dryRun: true,
        forceBuild: true,
      },
      makeDeps({
        run: async (_cmd, _args, opts) => {
          buildCalls.push(opts.cwd ?? "?");
          return { stdout: "", stderr: "", exitCode: 0 };
        },
        render: { verdicts: (rendered) => rows.push(...rendered) },
      }),
    );

    expect(buildCalls).toEqual([]);
    expect(rows).toEqual([
      { member: "ui", verdict: "forced", reason: null, oracle: "content-hash" },
    ]);
  });

  it("forceBuild forces every non-deploy dry-run row without consulting the oracle", async () => {
    const root = makeStalenessFixture();

    const rows: WorkspaceStalenessRow[] = [];
    const buildCalls: string[] = [];

    await buildWorkspaceTargets(
      {
        configDir: root,
        bosConfig,
        runtimeConfig: null,
        targets: ["ui"],
        deploy: false,
        verbose: false,
        dryRun: true,
        forceBuild: true,
      },
      makeDeps({
        run: async (_cmd, _args, opts) => {
          buildCalls.push(opts.cwd ?? "?");
          return { stdout: "", stderr: "", exitCode: 0 };
        },
        render: { verdicts: (rendered) => rows.push(...rendered) },
      }),
    );

    expect(buildCalls).toEqual([]);
    expect(rows).toEqual([
      { member: "ui", verdict: "forced", reason: null, oracle: "content-hash" },
    ]);
  });

  it("reports dependency attribution in closure order without building", async () => {
    const root = mkdtempSync(join(tmpdir(), "bos-train-dry-dep-"));
    tmpRoots.push(root);
    writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - dep\n  - app\n");
    for (const [name, deps] of [
      ["dep", {}],
      ["app", { dep: "*" }],
    ] as const) {
      mkdirSync(join(root, name, "src"), { recursive: true });
      writeFileSync(
        join(root, name, "package.json"),
        `${JSON.stringify({ name, module: "dist/index.mjs", ...(Object.keys(deps).length > 0 ? { dependencies: deps } : {}) })}\n`,
      );
      writeFileSync(join(root, name, "src", "index.ts"), "export {};\n");
      mkdirSync(join(root, name, "dist"), { recursive: true });
      writeFileSync(join(root, name, "dist", "index.mjs"), "export {};\n");
    }

    const scopedConfig = {
      ...bosConfig,
      app: { ...bosConfig.app, ui: { development: "local:app" } },
    } as unknown as BosConfig;

    const rows: WorkspaceStalenessRow[] = [];
    await buildWorkspaceTargets(
      {
        configDir: root,
        bosConfig: scopedConfig,
        runtimeConfig: null,
        targets: ["ui"],
        deploy: true,
        verbose: false,
        dryRun: true,
      },
      makeDeps({ render: { verdicts: (rendered) => rows.push(...rendered) } }),
    );

    expect(rows.map((row) => row.member)).toEqual(["dep", "app"]);
    expect(rows.every((row) => row.reason === "no-cache-entry")).toBe(true);
    expect(rows.every((row) => row.oracle === "content-hash")).toBe(true);
  });
});

function makeContentFixture(): { root: string; libDir: string } {
  const root = mkdtempSync(join(tmpdir(), "bos-train-content-"));
  tmpRoots.push(root);
  writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - lib\n  - app\n");
  for (const [name, deps] of [
    ["lib", {}],
    ["app", { lib: "*" }],
  ] as const) {
    const dir = join(root, name);
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      `${JSON.stringify({
        name,
        module: "dist/index.mjs",
        scripts: { build: "mkdir -p dist && printf 'built' > dist/index.mjs" },
        ...(Object.keys(deps).length > 0 ? { dependencies: deps } : {}),
      })}\n`,
    );
    writeFileSync(join(dir, "src", "index.ts"), "export {};\n");
  }
  return { root, libDir: join(root, "lib") };
}

describe("non-deploy prerequisite judgement (#1176)", () => {
  it("rebuilds a prerequisite whose content changed under an old mtime", async () => {
    const { root, libDir } = makeContentFixture();
    const scopedConfig = {
      ...bosConfig,
      app: { ...bosConfig.app, ui: { development: "local:app" } },
    } as unknown as BosConfig;

    const prerequisites: string[][] = [];
    const render: WorkspaceBuildRender = {
      prerequisites: (names) => prerequisites.push(names),
    };
    const run = () =>
      buildWorkspaceTargets(
        {
          configDir: root,
          bosConfig: scopedConfig,
          runtimeConfig: null,
          targets: ["ui"],
          deploy: false,
          verbose: false,
        },
        {
          runChild: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
          fileExists: async () => true,
          render,
        },
      );

    const first = await run();
    const past = new Date(Date.now() - 120_000);
    writeFileSync(join(libDir, "src", "index.ts"), "export const changed = true;\n");
    utimesSync(join(libDir, "src", "index.ts"), past, past);
    const second = await run();

    expect(first.built).toEqual(["ui"]);
    expect(second.built).toEqual(["ui"]);
    expect(prerequisites).toEqual([["lib"], ["lib"]]);
  });

  it("skips a prerequisite whose content is unchanged even when its mtimes moved", async () => {
    const { root, libDir } = makeContentFixture();
    const scopedConfig = {
      ...bosConfig,
      app: { ...bosConfig.app, ui: { development: "local:app" } },
    } as unknown as BosConfig;

    const prerequisites: string[][] = [];
    const render: WorkspaceBuildRender = {
      prerequisites: (names) => prerequisites.push(names),
    };

    await buildWorkspaceTargets(
      {
        configDir: root,
        bosConfig: scopedConfig,
        runtimeConfig: null,
        targets: ["ui"],
        deploy: false,
        verbose: false,
      },
      {
        runChild: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
        fileExists: async () => true,
        render,
      },
    );
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(libDir, "src", "index.ts"), future, future);
    const second = await buildWorkspaceTargets(
      {
        configDir: root,
        bosConfig: scopedConfig,
        runtimeConfig: null,
        targets: ["ui"],
        deploy: false,
        verbose: false,
      },
      {
        runChild: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
        fileExists: async () => true,
        render,
      },
    );

    expect(second.built).toEqual(["ui"]);
    expect(prerequisites).toEqual([["lib"]]);
  });
});
