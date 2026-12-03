import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Exit, Layer, Queue, Stream } from "effect";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ShellEnvLive } from "../../src/env/project-env";
import { probeOk } from "../../src/services/boot/readiness";
import { BootFailure } from "../../src/services/boot/types";
import {
  Supervisor,
  SupervisorError,
  type UnitEvent,
  type UnitSpec,
} from "../../src/services/boot/units";
import { remoteUiCsrNotice } from "../../src/services/dev/boot";
import { DevRenderer } from "../../src/services/dev/render";
import {
  DevGeneratedEnvLive,
  DevRuntimeConfigLive,
  type ServiceDescriptor,
  ServiceDescriptorMapLive,
} from "../../src/services/dev/service-descriptor";
import type { DevSessionDeps, DevSessionHandle } from "../../src/services/dev/session";
import { runDevSession } from "../../src/services/dev/session";

const mocks = vi.hoisted(() => {
  const state = {
    fakeUnits: [] as Array<{ name: string; pid: number }>,
    queues: {} as Record<string, Queue.Queue<UnitEvent>>,
    kills: [] as string[],
    sequence: [] as string[],
    failStarts: [] as string[],
    view: {
      updateProcess: vi.fn(),
      addLog: vi.fn(),
      setServiceTimings: vi.fn(),
      unmount: vi.fn(() => {
        state.sequence.push("unmount");
      }),
    },
    tmpRoot: "",
    registryPath: "",
    /** Ephemeral port for probes/HTTP — an ambient stack on 3000 must not answer them. */
    httpPort: 0,
  };
  return state;
});

/** The scripted supervisor: spawn succeeds (or fails per `failStarts`), the
 * handle exposes an offerable event queue, terminate records kills. Readiness
 * is the session's HTTP poll against nothing — tests scale its deadline down
 * via `readinessDeadlineMs`. */
const ScriptedSupervisor = Layer.succeed(Supervisor, {
  spawn: (unit: UnitSpec) => {
    if (mocks.failStarts.includes(unit.name)) {
      return Effect.fail(new SupervisorError({ unit: unit.name, detail: "poisoned boot" }));
    }
    return Effect.gen(function* () {
      const queue = yield* Queue.unbounded<UnitEvent>();
      const pid = 5100 + mocks.fakeUnits.length;
      mocks.fakeUnits.push({ name: unit.name, pid });
      mocks.queues[unit.name] = queue;
      return {
        pid,
        events: Stream.fromQueue(queue),
        terminate: () =>
          Effect.sync(() => {
            mocks.kills.push(unit.name);
            mocks.sequence.push(`kill:${unit.name}`);
          }),
      } satisfies UnitHandle;
    });
  },
});

const emitLog = (unit: string, line: string, stderr = true) => {
  const queue = mocks.queues[unit];
  if (!queue) throw new Error(`no scripted queue for ${unit}`);
  void Effect.runPromise(Queue.offer(queue, { type: "log", line, stderr } satisfies UnitEvent));
};

const makeDescriptor = (name: string): ServiceDescriptor => ({
  key: name,
  source: "local",
  url: `http://localhost:300${name.length}`,
  entry: "unused",
  name,
  localPath: mocks.tmpRoot,
  command: process.execPath,
  args: ["-e", "setInterval(() => {}, 1000)"],
  port: mocks.httpPort,
  readinessPath: "/",
  defaultPort: mocks.httpPort,
});

const fakeRuntimeConfig = {
  env: "development",
  host: { port: 3000, source: "local" },
  api: { port: 3001, source: "local" },
  ui: { port: 3003, source: "local" },
  auth: undefined,
  plugins: {},
} as never;

const remoteRuntimeConfig = {
  env: "development",
  host: { port: 3000, source: "local" },
  api: { port: 3001, source: "local" },
  ui: { port: 443, source: "remote" },
  auth: { port: 443, source: "remote" },
  plugins: {
    "remote-widget": { port: 443, source: "remote", ui: { port: 443, source: "remote" } },
    "local-widget": { port: 3010, source: "local", ui: { port: 3011, source: "local" } },
  },
} as never;

const orchestrator = {
  packages: ["api", "host"],
  description: "test session",
  env: {},
};

const runSession = (deps: DevSessionDeps = {}, runtimeConfig: unknown = fakeRuntimeConfig) => {
  let handle: DevSessionHandle | null = null;
  const program = Effect.scoped(
    runDevSession(
      mocks.tmpRoot,
      orchestrator as never,
      (h) => {
        handle = h;
      },
      { readinessDeadlineMs: 250, ...deps },
    ),
  ).pipe(
    Effect.provide(
      Layer.mergeAll(
        ServiceDescriptorMapLive(
          new Map([
            ["host", makeDescriptor("host")],
            ["api", makeDescriptor("api")],
          ]),
        ),
        DevRuntimeConfigLive(runtimeConfig),
        DevGeneratedEnvLive({}),
        ShellEnvLive({}),
        Layer.succeed(DevRenderer, DevRenderer.of({ create: () => mocks.view })),
        ScriptedSupervisor,
      ),
    ),
  );
  return {
    program,
    getHandle: () => handle as unknown as DevSessionHandle,
  };
};

const waitForSpawns = async (count: number, timeoutMs = 10_000) => {
  await vi.waitFor(
    () => {
      expect(mocks.fakeUnits.length).toBeGreaterThanOrEqual(count);
    },
    { timeout: timeoutMs },
  );
};

/** The session's readiness poll is HTTP (nothing listens in tests) — startup
 * settles once both phase deadlines lapse. */
const awaitStartupSettled = async () => {
  await new Promise((resolve) => setTimeout(resolve, 2_000));
};

const registryEntries = (): Array<Record<string, unknown>> => {
  try {
    return JSON.parse(readFileSync(mocks.registryPath, "utf-8")) as never;
  } catch {
    return [];
  }
};

describe("runDevSession quit correctness", () => {
  beforeAll(async () => {
    mocks.tmpRoot = mkdtempSync(join(tmpdir(), "dev-session-test-"));
    mocks.registryPath = join(mocks.tmpRoot, "pids.json");
    process.env.BO_PID_REGISTRY_PATH = mocks.registryPath;
    mocks.httpPort = await new Promise<number>((resolve) => {
      const probe = createServer();
      probe.listen(0, "127.0.0.1", () => {
        const port = (probe.address() as AddressInfo).port;
        probe.close(() => resolve(port));
      });
    });
  });

  beforeEach(() => {
    mocks.fakeUnits = [];
    mocks.queues = {};
    mocks.kills = [];
    mocks.sequence = [];
    mocks.failStarts = [];
    mocks.view.addLog.mockClear();
    mocks.view.updateProcess.mockClear();
    mocks.view.setServiceTimings.mockClear();
  });

  afterEach(() => {
    try {
      rmSync(mocks.registryPath, { force: true });
    } catch {
      // ignore
    }
  });

  it("kills spawned units and exits cleanly when graceful shutdown fires during startup", async () => {
    const { program, getHandle } = runSession();
    const exitPromise = Effect.runPromiseExit(program);

    await waitForSpawns(1);
    getHandle().shutdown("graceful");

    const exit = await exitPromise;
    expect(Exit.isSuccess(exit)).toBe(true);
    expect(mocks.kills).toContain("api");
    // The host is phase 2 — not yet spawned mid-api startup, so nothing to kill.
    expect(mocks.kills).not.toContain("host");
    expect(mocks.view.unmount).toHaveBeenCalled();
  });

  it("terminates all units and unregisters after a clean running-phase quit", async () => {
    const { program, getHandle } = runSession();
    const exitPromise = Effect.runPromiseExit(program);

    await waitForSpawns(2);
    await vi.waitFor(() => {
      const entry = registryEntries().find((e) => e.pid === process.pid);
      expect((entry?.childPids as number[])?.length).toBe(2);
    });

    getHandle().shutdown("graceful");

    const exit = await exitPromise;
    expect(Exit.isSuccess(exit)).toBe(true);
    expect(new Set(mocks.kills)).toEqual(new Set(["api", "host"]));
    const killIndexes = mocks.sequence
      .filter((s) => s.startsWith("kill:"))
      .map((s) => mocks.sequence.indexOf(s));
    const unmountIndex = mocks.sequence.indexOf("unmount");
    expect(unmountIndex).toBeGreaterThanOrEqual(0);
    for (const killIndex of killIndexes) {
      expect(killIndex).toBeLessThan(unmountIndex);
    }
    await vi.waitFor(() => {
      expect(registryEntries().filter((e) => e.pid === process.pid).length).toBe(0);
    });
  });

  it("registers only locally-bound ports — remote extends-chain entries never reach the registry or teardown probe", async () => {
    const { program, getHandle } = runSession({}, remoteRuntimeConfig);
    const exitPromise = Effect.runPromiseExit(program);

    await waitForSpawns(2);
    await vi.waitFor(() => {
      const entry = registryEntries().find((e) => e.pid === process.pid);
      expect(entry?.ports).toEqual({
        host: 3000,
        api: 3001,
        "plugin:local-widget": 3010,
        "plugin-ui:local-widget": 3011,
      });
    });

    getHandle().shutdown("graceful");

    const exit = await exitPromise;
    expect(Exit.isSuccess(exit)).toBe(true);
  });

  it("escalates to force — reap, pipeline flush, exit — when a graceful shutdown overruns its timer", async () => {
    const exitSpy = vi.fn();
    const reapSpy = vi.fn();
    const { program, getHandle } = runSession({ exit: exitSpy, reap: reapSpy, forceTimeoutMs: 50 });
    const exitPromise = Effect.runPromiseExit(program);

    await waitForSpawns(2);
    getHandle().shutdown("graceful");

    await exitPromise;
    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(reapSpy).toHaveBeenCalled();
  });

  it("a second graceful shutdown escalates straight to force", async () => {
    const exitSpy = vi.fn();
    const reapSpy = vi.fn();
    const { program, getHandle } = runSession({ exit: exitSpy, reap: reapSpy });
    const exitPromise = Effect.runPromiseExit(program);

    await waitForSpawns(2);
    getHandle().shutdown("graceful");
    getHandle().shutdown("graceful");

    await exitPromise;
    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(reapSpy).toHaveBeenCalled();
  });

  it("the orphan watchdog force-exits when the session is reparented", async () => {
    let ppid = 4242;
    const exitSpy = vi.fn();
    const reapSpy = vi.fn();
    const { program } = runSession({ exit: exitSpy, reap: reapSpy, ppid: () => ppid });
    const exitPromise = Effect.runPromiseExit(program);

    await waitForSpawns(2);
    ppid = 1;

    await vi.waitFor(() => {
      expect(exitSpy).toHaveBeenCalledWith(0);
    });
    expect(reapSpy).toHaveBeenCalledWith(5100);
    expect(reapSpy).toHaveBeenCalledWith(5101);
    await exitPromise;
  });

  it("force exit drains the pipeline's pending multi-line buffer through the display sink", async () => {
    const exitSpy = vi.fn();
    const reapSpy = vi.fn();
    const { program, getHandle } = runSession({ exit: exitSpy, reap: reapSpy });
    const exitPromise = Effect.runPromiseExit(program);

    await waitForSpawns(2);
    emitLog("api", "Error: pending multi-line tail");
    // queue → unit pump → pipeline ingest is a couple of async hops; the
    // pipeline's one-line lookahead holds it pending (not yet on display).
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mocks.view.addLog).not.toHaveBeenCalledWith(
      "api",
      "Error: pending multi-line tail",
      true,
    );

    getHandle().shutdown("force");

    await exitPromise;
    expect(mocks.view.addLog).toHaveBeenCalledWith("api", "Error: pending multi-line tail", true);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it("a production boot fails with BootFailure when a service fails to start, killing the healthy siblings", async () => {
    mocks.failStarts = ["host"];
    const { program } = runSession({}, { ...fakeRuntimeConfig, env: "production" });
    const resultPromise = Effect.runPromise(
      program.pipe(Effect.catchTag("BootFailure", (error) => Effect.succeed(error))),
    );
    await waitForSpawns(1);
    await awaitStartupSettled();
    const result = await resultPromise;
    expect(result).toBeInstanceOf(BootFailure);
    expect((result as BootFailure).failed).toContain("host");
    expect(mocks.kills).toContain("api");
    expect(mocks.view.unmount).toHaveBeenCalled();
  });

  it("a development session tolerates a failed start and keeps running until shutdown", async () => {
    mocks.failStarts = ["host"];
    const { program, getHandle } = runSession({}, { ...fakeRuntimeConfig, env: "development" });
    const exitPromise = Effect.runPromiseExit(program);

    await waitForSpawns(1);
    getHandle().shutdown("graceful");

    const exit = await exitPromise;
    expect(Exit.isSuccess(exit)).toBe(true);
    expect(mocks.kills).toContain("api");
  });

  it("dev restarts a crashed unit with bounded backoff, then fails it loud", async () => {
    // real HTTP endpoint so the readiness probes pass and units reach ready
    const servers: ReturnType<typeof createServer>[] = [];
    const listen = (port: number) =>
      new Promise<void>((resolve) => {
        const server = createServer((_req, res) => {
          res.writeHead(200);
          res.end("ok");
        });
        server.listen(port, "127.0.0.1", () => resolve());
        servers.push(server);
      });
    await listen(mocks.httpPort);

    const { program, getHandle } = runSession(
      { restartBackoffMs: 10, readinessDeadlineMs: 15_000 },
      { ...fakeRuntimeConfig, env: "development" },
    );
    const exitPromise = Effect.runPromiseExit(program);

    await vi.waitFor(
      async () => {
        const direct = await Effect.runPromise(probeOk([`http://127.0.0.1:${mocks.httpPort}/`]));
        expect(direct, "direct probe against the test server").toBe(true);
        expect(mocks.view.updateProcess).toHaveBeenCalledWith("api", "ready", undefined);
      },
      { timeout: 20_000 },
    );

    const crash = () => {
      void Effect.runPromise(
        Queue.offer(mocks.queues.api!, { type: "exited", code: 1 }).pipe(Effect.ignore),
      );
    };

    crash();
    await vi.waitFor(() => expect(mocks.fakeUnits.length).toBe(3), { timeout: 10_000 }); // initial 2 + restart 1
    crash();
    await vi.waitFor(() => expect(mocks.fakeUnits.length).toBe(4), { timeout: 10_000 });
    crash();
    await vi.waitFor(() => expect(mocks.fakeUnits.length).toBe(5), { timeout: 10_000 });
    crash(); // restart limit reached — no new unit, loud failure
    await vi.waitFor(() => {
      expect(mocks.view.updateProcess).toHaveBeenCalledWith("api", "error", "restart limit");
    });
    expect(mocks.fakeUnits.length).toBe(5);

    getHandle().shutdown("graceful");
    const exit = await exitPromise;
    expect(Exit.isSuccess(exit)).toBe(true);

    for (const server of servers) server.close();
  }, 120_000);

  it("a unit that exits before ready fails a production boot fast", async () => {
    const { program } = runSession({}, { ...fakeRuntimeConfig, env: "production" });
    const resultPromise = Effect.runPromise(
      program.pipe(Effect.catchTag("BootFailure", (error) => Effect.succeed(error))),
    );
    await waitForSpawns(2);
    emitLog("api", "Process exiting");
    void Effect.runPromise(
      Queue.offer(mocks.queues.api!, { type: "exited", code: 1 }).pipe(Effect.ignore),
    );
    const result = await resultPromise;
    expect(result).toBeInstanceOf(BootFailure);
    expect((result as BootFailure).failed).toContain("api");
  }, 60_000);

  it("the host spawns only after the non-host group settles (the phase barrier)", async () => {
    // No HTTP anywhere: api's readiness deadline lapses before the host
    // spawn — two spawns cannot exist inside the api deadline window.
    const { program, getHandle } = runSession({ readinessDeadlineMs: 15_000 });
    const exitPromise = Effect.runPromiseExit(program);
    try {
      await vi.waitFor(() => expect(mocks.fakeUnits.length).toBe(1), { timeout: 12_000 });
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(mocks.fakeUnits.length).toBe(1);
    } finally {
      getHandle().shutdown("graceful");
    }
    const exit = await exitPromise;
    expect(Exit.isSuccess(exit)).toBe(true);
  });

  it("captures per-service spawn→ready timings and pushes them to the renderer", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200);
      res.end("ok");
    });
    await new Promise<void>((resolve) =>
      server.listen(mocks.httpPort, "127.0.0.1", () => resolve()),
    );
    const { program, getHandle } = runSession({ readinessDeadlineMs: 15_000 });
    const exitPromise = Effect.runPromiseExit(program);
    try {
      await vi.waitFor(
        () => {
          const latest = mocks.view.setServiceTimings.mock.lastCall?.[0] as
            | Array<{ name: string; durationMs: number }>
            | undefined;
          const names = (latest ?? []).map((timing) => timing.name);
          expect(names).toContain("ready api");
          expect(names).toContain("ready host");
        },
        { timeout: 20_000 },
      );
    } finally {
      getHandle().shutdown("graceful");
    }
    const exit = await exitPromise;
    expect(Exit.isSuccess(exit)).toBe(true);
    const latest = mocks.view.setServiceTimings.mock.lastCall?.[0] as Array<{
      name: string;
      durationMs: number;
    }>;
    expect(latest).toHaveLength(2);
    expect(latest.every((timing) => timing.durationMs >= 0)).toBe(true);
    server.close();
  }, 60_000);
});

describe("the remote-ui CSR startup notice (plan 078 phase 3)", () => {
  beforeEach(() => {
    mocks.view.addLog.mockClear();
  });

  it("a remote-ui session announces the CSR shell through the session log once startup settles", async () => {
    const { program, getHandle } = runSession({}, remoteRuntimeConfig);
    const exitPromise = Effect.runPromiseExit(program);
    try {
      await vi.waitFor(
        () => {
          expect(mocks.view.addLog).toHaveBeenCalledWith("dev", remoteUiCsrNotice("remote"), false);
        },
        { timeout: 10_000 },
      );
    } finally {
      getHandle().shutdown("graceful");
    }
    const exit = await exitPromise;
    expect(Exit.isSuccess(exit)).toBe(true);
  });

  it("a ui-local session announces nothing — SSR is the default there", async () => {
    const { program, getHandle } = runSession();
    const exitPromise = Effect.runPromiseExit(program);
    try {
      await awaitStartupSettled();
      const devSourcedLogs = mocks.view.addLog.mock.calls.filter(([source]) => source === "dev");
      expect(devSourcedLogs).toEqual([]);
    } finally {
      getHandle().shutdown("graceful");
    }
    const exit = await exitPromise;
    expect(Exit.isSuccess(exit)).toBe(true);
  });
});
