import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimedPorts,
  getRegistryPath,
  isPidAlive,
  pruneDead,
  pruneDeadEffect,
  readRegistry,
  registerStandalone,
  setRegistryLockApiForTests,
  unregisterPid,
  writeRegistry,
} from "../../src/services/processes/registry";

const ORIG_REGISTRY_PATH = process.env.BO_PID_REGISTRY_PATH;

describe("process-registry", () => {
  let tempDir: string;
  let registryPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "bos-registry-"));
    registryPath = join(tempDir, "pids.json");
    process.env.BO_PID_REGISTRY_PATH = registryPath;
  });

  afterEach(() => {
    if (ORIG_REGISTRY_PATH === undefined) delete process.env.BO_PID_REGISTRY_PATH;
    else process.env.BO_PID_REGISTRY_PATH = ORIG_REGISTRY_PATH;
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  it("readRegistry returns empty when the file does not exist", () => {
    expect(readRegistry()).toEqual([]);
  });

  it("getRegistryPath honors BO_PID_REGISTRY_PATH over the default", () => {
    expect(getRegistryPath()).toBe(registryPath);
  });

  it("registerStandalone writes a single standalone entry", () => {
    const projectDir = mkdtempSync(join(tmpdir(), "bos-project-"));
    try {
      const entry = registerStandalone({
        pid: 999_999,
        configDir: projectDir,
        ports: { host: 3000, api: 3001 },
        startedAt: 1234,
        description: "test",
      });
      expect(entry.description).toBe("test");

      const live = readRegistry();
      expect(live).toHaveLength(1);
      expect(live[0]).toMatchObject({
        pid: 999_999,
        configDir: projectDir,
        ports: { host: 3000, api: 3001 },
      });
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it("registerStandalone de-duplicates by pid", () => {
    const projectDir = mkdtempSync(join(tmpdir(), "bos-project-"));
    try {
      registerStandalone({
        pid: process.pid,
        configDir: projectDir,
        ports: {},
        startedAt: 1,
        description: "first",
      });
      registerStandalone({
        pid: process.pid,
        configDir: projectDir,
        ports: { host: 3000 },
        startedAt: 2,
        description: "second",
      });
      const live = readRegistry();
      expect(live).toHaveLength(1);
      expect(live[0]?.description).toBe("second");
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it("unregisterPid removes the matching pid and preserves others", () => {
    const aDir = mkdtempSync(join(tmpdir(), "bos-a-"));
    const bDir = mkdtempSync(join(tmpdir(), "bos-b-"));
    try {
      writeRegistry([
        {
          pid: process.pid,
          configDir: aDir,
          ports: {},
          startedAt: 1,
          description: "a",
        },
        {
          pid: process.ppid,
          configDir: bDir,
          ports: {},
          startedAt: 2,
          description: "b",
        },
      ]);
      unregisterPid(process.pid);
      const live = readRegistry();
      expect(live.map((e) => e.pid)).toEqual([process.ppid]);
    } finally {
      rmSync(aDir, { recursive: true, force: true });
      rmSync(bDir, { recursive: true, force: true });
    }
  });

  it("writes registry atomically (tmp file is not left behind)", () => {
    const projectDir = mkdtempSync(join(tmpdir(), "bos-project-"));
    try {
      writeRegistry([
        {
          pid: 7,
          configDir: projectDir,
          ports: {},
          startedAt: 0,
          description: "c",
        },
      ]);
      expect(existsSync(registryPath)).toBe(true);
      expect(existsSync(`${registryPath}.tmp`)).toBe(false);
      const raw = JSON.parse(readFileSync(registryPath, "utf-8"));
      expect(raw).toHaveLength(1);
      expect(raw[0].pid).toBe(7);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it("pruneDead drops dead pids (ESRCH)", () => {
    const projectDir = mkdtempSync(join(tmpdir(), "bos-project-"));
    try {
      writeRegistry([
        {
          pid: 9_999_999,
          configDir: projectDir,
          ports: {},
          startedAt: 0,
          description: "y",
        },
      ]);
      const pruned = pruneDead(readRegistry());
      expect(pruned.map((e) => e.pid)).not.toContain(9_999_999);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it("pruneDead drops entries with pid <= 1 (init/kernel guards)", () => {
    const projectDir = mkdtempSync(join(tmpdir(), "bos-project-"));
    try {
      writeRegistry([
        {
          pid: 0,
          configDir: projectDir,
          ports: {},
          startedAt: 0,
          description: "kernel",
        },
        {
          pid: 1,
          configDir: projectDir,
          ports: {},
          startedAt: 0,
          description: "init",
        },
      ]);
      const pruned = pruneDead(readRegistry());
      expect(pruned).toHaveLength(0);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it("pruneDead drops entries whose configDir no longer exists", () => {
    const deadDir = join(tmpdir(), "bos-deleted-never-existed");
    writeRegistry([
      {
        pid: process.pid,
        configDir: deadDir,
        ports: {},
        startedAt: 0,
        description: "gone",
      },
    ]);
    expect(existsSync(deadDir)).toBe(false);
    const pruned = pruneDead(readRegistry());
    expect(pruned).toHaveLength(0);
  });

  it("pruneDead cleans stale fixtures that leaked from prior test runs", () => {
    writeRegistry([
      {
        pid: 1,
        configDir: "/alive-implies-other-process",
        ports: {},
        startedAt: 0,
        description: "x",
      },
    ]);
    const pruned = pruneDead(readRegistry());
    expect(pruned).toHaveLength(0);
  });

  it("isPidAlive returns false for an unused pid (ESRCH)", () => {
    expect(isPidAlive(9_999_999)).toBe(false);
  });

  it("readRegistry tolerates a corrupted file by returning []", () => {
    mkdirSync(join(tempDir, ".."), { recursive: true });
    writeFileSync(registryPath, "{ not valid json");
    expect(readRegistry()).toEqual([]);
  });

  it("claimedPorts flattens live entries into a Set of port numbers", () => {
    const aDir = mkdtempSync(join(tmpdir(), "bos-claim-a-"));
    const bDir = mkdtempSync(join(tmpdir(), "bos-claim-b-"));
    try {
      writeRegistry([
        {
          pid: process.pid,
          configDir: aDir,
          ports: { host: 3100, api: 3101, ui: 3103 },
          startedAt: 0,
          description: "a",
        },
        {
          pid: process.ppid,
          configDir: bDir,
          ports: { host: 3200, auth: 3202 },
          startedAt: 0,
          description: "b",
        },
      ]);
      const claimed = claimedPorts();
      expect(claimed.has(3100)).toBe(true);
      expect(claimed.has(3101)).toBe(true);
      expect(claimed.has(3103)).toBe(true);
      expect(claimed.has(3200)).toBe(true);
      expect(claimed.has(3202)).toBe(true);
      expect(claimed.has(3300)).toBe(false);
      expect(claimed.size).toBe(5);
    } finally {
      rmSync(aDir, { recursive: true, force: true });
      rmSync(bDir, { recursive: true, force: true });
    }
  });

  it("claimedPorts skips dead entries (pruneDead applied)", () => {
    const dir = mkdtempSync(join(tmpdir(), "bos-claim-dead-"));
    try {
      writeRegistry([
        {
          pid: 9_999_999,
          configDir: dir,
          ports: { host: 9999 },
          startedAt: 0,
          description: "dead",
        },
        {
          pid: process.pid,
          configDir: dir,
          ports: { host: 4000 },
          startedAt: 0,
          description: "alive",
        },
      ]);
      const claimed = claimedPorts();
      expect(claimed.has(9999)).toBe(false);
      expect(claimed.has(4000)).toBe(true);
      expect(claimed.size).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("pruneDeadEffect async-filters dead pids, missing configDirs, and pid<=1", async () => {
    const liveDir = mkdtempSync(join(tmpdir(), "bos-prune-effect-live-"));
    const deadDir = join(tmpdir(), "bos-prune-effect-dead-not-exist");
    try {
      writeRegistry([
        {
          pid: 0,
          configDir: liveDir,
          ports: {},
          startedAt: 0,
          description: "kernel",
        },
        {
          pid: 9_999_999,
          configDir: liveDir,
          ports: {},
          startedAt: 0,
          description: "dead-pid",
        },
        {
          pid: process.pid,
          configDir: deadDir,
          ports: {},
          startedAt: 0,
          description: "missing-dir",
        },
        {
          pid: process.pid,
          configDir: liveDir,
          ports: {},
          startedAt: 0,
          description: "alive",
        },
      ]);

      const pruned = await Effect.runPromise(pruneDeadEffect(readRegistry()));
      expect(pruned).toHaveLength(1);
      expect(pruned[0]?.description).toBe("alive");
    } finally {
      rmSync(liveDir, { recursive: true, force: true });
    }
  });

  it("pruneDead drops an entry whose recorded processStart no longer matches (PID reuse)", () => {
    const projectDir = mkdtempSync(join(tmpdir(), "bos-project-"));
    try {
      writeRegistry([
        {
          pid: process.pid,
          configDir: projectDir,
          ports: { host: 4100 },
          startedAt: 0,
          processStart: "proc:999999999",
          description: "reused-pid",
        },
      ]);
      expect(isPidAlive(process.pid)).toBe(true);
      const pruned = pruneDead(readRegistry());
      expect(pruned).toHaveLength(0);
      expect(claimedPorts()).toEqual(new Set());
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it("pruneDead keeps an entry whose recorded processStart matches", () => {
    const projectDir = mkdtempSync(join(tmpdir(), "bos-project-"));
    try {
      registerStandalone({
        pid: process.pid,
        configDir: projectDir,
        ports: { host: 4100 },
        startedAt: Date.now(),
        description: "live",
      });
      const [entry] = readRegistry();
      expect(entry?.processStart).toBeDefined();
      expect(pruneDead(readRegistry())).toHaveLength(1);
      expect(claimedPorts().has(4100)).toBe(true);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it("pruneDead keeps unverifiable legacy entries (no processStart) alive-pid-gated", () => {
    const projectDir = mkdtempSync(join(tmpdir(), "bos-project-"));
    try {
      writeRegistry([
        {
          pid: process.pid,
          configDir: projectDir,
          ports: { host: 4100 },
          startedAt: 0,
          description: "legacy",
        },
      ]);
      expect(pruneDead(readRegistry())).toHaveLength(1);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it("readRegistry keeps pre-role entries that still carry a role field", () => {
    const projectDir = mkdtempSync(join(tmpdir(), "bos-project-"));
    try {
      writeFileSync(
        registryPath,
        JSON.stringify([
          {
            pid: process.pid,
            configDir: projectDir,
            role: "standalone",
            ports: { host: 4100 },
            startedAt: 0,
            description: "old format",
          },
        ]),
      );
      const live = readRegistry();
      expect(live).toHaveLength(1);
      expect(live[0]?.description).toBe("old format");
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  describe("registry write lock (issue #1198)", () => {
    const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const holders: ChildProcessWithoutNullStreams[] = [];

    afterEach(() => {
      for (const holder of holders.splice(0)) holder.kill();
    });

    function spawnRegistryLockHolder(): ChildProcessWithoutNullStreams {
      const holderScript = [
        `const { openSync } = await import("node:fs");`,
        `const { createRequire } = await import("node:module");`,
        `const require2 = createRequire(${JSON.stringify(join(pkgRoot, "package.json"))});`,
        `const fsx = require2("fs-native-extensions");`,
        `const fd = openSync(${JSON.stringify(`${registryPath}.lock`)}, "a+");`,
        `if (!fsx.tryLock(fd)) { console.log("BUSY"); process.exit(1); }`,
        `console.log("held " + process.pid);`,
        `setInterval(() => {}, 1000);`,
      ].join("\n");
      const holder = spawn(process.execPath, ["--input-type=module", "-e", holderScript], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      holders.push(holder);
      return holder;
    }

    async function waitForHolderLine(holder: ChildProcessWithoutNullStreams): Promise<void> {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("lock holder never reported")), 10_000);
        holder.stdout.on("data", (chunk: Buffer) => {
          if (chunk.toString().includes("held")) {
            clearTimeout(timer);
            resolve();
          }
        });
        holder.once("exit", () => {
          clearTimeout(timer);
          reject(new Error("lock holder exited before holding"));
        });
      });
    }

    it("writes through a held lock after the bounded spin, with a warning", async () => {
      const holder = spawnRegistryLockHolder();
      await waitForHolderLine(holder);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      registerStandalone({
        pid: process.pid,
        configDir: tempDir,
        ports: {},
        startedAt: Date.now(),
        description: "degraded write",
      });

      expect(warn).toHaveBeenCalledWith(expect.stringContaining("registry lock still held"));
      warn.mockRestore();
      expect(readRegistry().some((e) => e.description === "degraded write")).toBe(true);

      holder.kill();
      await new Promise<void>((resolve) => holder.once("exit", () => resolve()));
      warn.mockImplementation(() => {});
      const clean = vi.spyOn(console, "warn");
      registerStandalone({
        pid: process.pid,
        configDir: tempDir,
        ports: {},
        startedAt: Date.now(),
        description: "clean write",
      });
      expect(clean).not.toHaveBeenCalled();
      clean.mockRestore();
      warn.mockRestore();
    }, 20_000);

    it("keeps the rendezvous lock file and never leaves a tmp file behind", async () => {
      registerStandalone({
        pid: process.pid,
        configDir: tempDir,
        ports: {},
        startedAt: Date.now(),
        description: "rendezvous",
      });
      expect(existsSync(`${registryPath}.lock`)).toBe(true);
      expect(existsSync(`${registryPath}.tmp`)).toBe(false);
      unregisterPid(process.pid);
      expect(existsSync(`${registryPath}.lock`)).toBe(true);
    });

    it("degrades to an unlocked write when the flock addon cannot load (musl)", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      setRegistryLockApiForTests(null);
      try {
        registerStandalone({
          pid: process.pid,
          configDir: tempDir,
          ports: {},
          startedAt: Date.now(),
          description: "addon-absent write",
        });
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("flock unavailable"));
        expect(readRegistry().some((e) => e.description === "addon-absent write")).toBe(true);
      } finally {
        setRegistryLockApiForTests(undefined);
        warn.mockRestore();
      }
    });

    it("two concurrent writer processes do not lose each other's entries", async () => {
      const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
      const script = (slug: string) =>
        [
          `const { registerStandalone, updateChildPids } = await import(${JSON.stringify(join(pkgRoot, "src", "services", "processes", "registry.ts"))});`,
          `const entry = { pid: process.pid, configDir: process.cwd(), ports: {}, startedAt: Date.now(), description: ${JSON.stringify(slug)} };`,
          `registerStandalone(entry);`,
          `for (let i = 0; i < 10; i++) updateChildPids(process.pid, [i]);`,
          `console.log("done");`,
          `setInterval(() => {}, 1000);`,
        ].join("\n");
      const children = ["writer-a", "writer-b"].map((slug) => {
        const child = spawn(
          process.execPath,
          ["--import", "tsx", "--input-type=module", "-e", script(slug)],
          { cwd: pkgRoot, stdio: ["ignore", "pipe", "pipe"] },
        );
        holders.push(child as ChildProcessWithoutNullStreams);
        let out = "";
        child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
        child.stderr?.on("data", (chunk: Buffer) => (out += chunk.toString()));
        return { out: () => out };
      });
      await Promise.all(
        children.map(
          ({ out }) =>
            new Promise<void>((resolve, reject) => {
              const timer = setTimeout(
                () => reject(new Error(`writer never finished: ${out()}`)),
                20_000,
              );
              const poll = vi.waitFor(
                () => {
                  expect(out()).toContain("done");
                  return true;
                },
                { timeout: 20_000, interval: 100 },
              );
              poll.then(
                () => {
                  clearTimeout(timer);
                  resolve();
                },
                (error: unknown) => {
                  clearTimeout(timer);
                  reject(error);
                },
              );
            }),
        ),
      );
      const descriptions = readRegistry().map((e) => e.description);
      expect(descriptions).toContain("writer-a");
      expect(descriptions).toContain("writer-b");
    }, 45_000);
  });
});
