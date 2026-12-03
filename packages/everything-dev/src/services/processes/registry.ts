import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { access } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";

export interface PidEntry {
  pid: number;
  configDir: string;
  parentPid?: number;
  ports: Record<string, number>;
  childPids?: number[];
  budget?: { min: number; max: number };
  // Lease seam (ADR 0012 §6): entries are leases on shared resources, keyed
  // by what they hold; refcount-ready for the shared-plugin broker.
  leaseKey?: string;
  refcount?: number;
  startedAt: number;
  // Identity of the claimed pid captured at registration time (ADR 0012
  // amendment): PIDs are reused across container restarts, so a bare pid
  // cannot prove a claim live. `processStartTime` is stable per process
  // generation — a mismatch proves the recorded session is dead.
  processStart?: string;
  description: string;
  ready?: boolean;
}

function getRegistryDir(): string {
  return join(homedir(), ".cache", "everything-dev");
}

function ensureRegistryDir(): void {
  const path = getRegistryPath();
  const dir = join(path, "..");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

export function readRegistry(): PidEntry[] {
  const path = getRegistryPath();
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, "utf-8"));
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (entry): entry is PidEntry =>
        entry &&
        typeof entry === "object" &&
        typeof entry.pid === "number" &&
        typeof entry.configDir === "string",
    );
  } catch {
    return [];
  }
}

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/**
 * Identity of a process generation, stable across PID reuse: Linux reads the
 * kernel's starttime tick from /proc, macOS falls back to `ps -o lstart=`.
 * Null when the generation cannot be determined (the caller then treats the
 * claim as unverifiable and keeps legacy behavior).
 */
export function processStartTime(pid: number): string | null {
  if (pid <= 1) return null;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf-8");
    const close = stat.lastIndexOf(")");
    const fields = stat.slice(close + 2).split(" ");
    const starttime = fields[19];
    return starttime ? `proc:${starttime}` : null;
  } catch {
    try {
      const out = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { timeout: 5000 });
      const text = out.stdout?.toString().trim();
      return text ? `ps:${text}` : null;
    } catch {
      return null;
    }
  }
}

export function isEntryLive(entry: PidEntry): boolean {
  if (entry.pid <= 1) return false;
  if (!existsSync(entry.configDir)) return false;
  if (!isPidAlive(entry.pid)) return false;
  if (entry.processStart !== undefined) {
    return processStartTime(entry.pid) === entry.processStart;
  }
  return true;
}

export function pruneDead(entries: PidEntry[]): PidEntry[] {
  return entries.filter(isEntryLive);
}

export function pruneDeadEffect(entries: PidEntry[]): Effect.Effect<PidEntry[]> {
  return Effect.forEach(
    entries,
    (entry) => {
      if (entry.pid <= 1) return Effect.succeed(null);
      return Effect.gen(function* () {
        const dirExists = yield* Effect.promise(() =>
          access(entry.configDir)
            .then(() => true)
            .catch(() => false),
        );
        if (!dirExists) return null;
        if (!isPidAlive(entry.pid)) return null;
        if (entry.processStart !== undefined) {
          const current = yield* Effect.promise(() => Promise.resolve(processStartTime(entry.pid)));
          if (current !== entry.processStart) return null;
        }
        return entry;
      });
    },
    { concurrency: "unbounded" },
  ).pipe(Effect.map((results) => results.filter((e): e is PidEntry => e !== null)));
}

export function writeRegistry(entries: PidEntry[]): void {
  ensureRegistryDir();
  const path = getRegistryPath();
  const tmpPath = `${path}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(entries, null, 2)}\n`);
  renameSync(tmpPath, path);
}

type RegistryFileLock = { tryLock(fd: number): boolean; unlock(fd: number): void };

let registryLockApi: RegistryFileLock | undefined | null;
let registryLockLookupDone = false;

export type RegistryLockApi = RegistryFileLock | null;

export function setRegistryLockApiForTests(api: RegistryLockApi | undefined): void {
  registryLockApi = api ?? undefined;
  registryLockLookupDone = api !== undefined;
}

function loadRegistryLockApi(): RegistryFileLock | null {
  if (!registryLockLookupDone) {
    registryLockLookupDone = true;
    try {
      const require2 = createRequire(import.meta.url);
      registryLockApi = require2("fs-native-extensions") as RegistryFileLock;
    } catch {
      registryLockApi = null;
    }
  }
  return registryLockApi ?? null;
}

function sleepSync(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end);
  }
}

const REGISTRY_LOCK_SPIN_MS = 250;

function withRegistryLock<T>(fn: () => T): T {
  const lockApi = loadRegistryLockApi();
  if (!lockApi) {
    console.warn(
      "[processes] registry flock unavailable on this platform — writing unlocked (concurrent sessions may race)",
    );
    return fn();
  }
  const lockPath = `${getRegistryPath()}.lock`;
  ensureRegistryDir();
  const fd = openSync(lockPath, "a+");
  let locked = lockApi.tryLock(fd);
  const deadline = Date.now() + REGISTRY_LOCK_SPIN_MS;
  while (!locked && Date.now() < deadline) {
    sleepSync(10);
    locked = lockApi.tryLock(fd);
  }
  if (!locked) {
    closeSync(fd);
    console.warn(
      `[processes] registry lock still held after ${REGISTRY_LOCK_SPIN_MS}ms — writing ${getRegistryPath()} unlocked (concurrent sessions may race)`,
    );
    return fn();
  }
  try {
    return fn();
  } finally {
    try {
      lockApi.unlock(fd);
    } finally {
      closeSync(fd);
    }
  }
}

export function registerStandalone(entry: PidEntry): PidEntry {
  return withRegistryLock(() => {
    const live = pruneDead(readRegistry());
    const full: PidEntry = {
      ...entry,
      processStart: processStartTime(entry.pid) ?? entry.processStart,
    };
    const withoutSelf = live.filter((existing) => existing.pid !== entry.pid);
    withoutSelf.push(full);
    writeRegistry(withoutSelf);
    return full;
  });
}

export function registerEntry(entry: PidEntry): void {
  withRegistryLock(() => {
    const live = pruneDead(readRegistry());
    const withoutSelf = live.filter((existing) => existing.pid !== entry.pid);
    withoutSelf.push({
      ...entry,
      processStart: processStartTime(entry.pid) ?? entry.processStart,
    });
    writeRegistry(withoutSelf);
  });
}

export function updateChildPids(pid: number, childPids: number[]): void {
  withRegistryLock(() => {
    const live = pruneDead(readRegistry());
    const entry = live.find((existing) => existing.pid === pid);
    if (!entry) return;
    entry.childPids = childPids;
    writeRegistry(live);
  });
}

export function markSessionReady(pid: number): void {
  withRegistryLock(() => {
    const entries = readRegistry();
    const entry = entries.find((existing) => existing.pid === pid);
    if (!entry || entry.ready) return;
    entry.ready = true;
    writeRegistry(entries);
  });
}

export function unregisterPid(pid: number): void {
  withRegistryLock(() => {
    const entries = readRegistry();
    const next = pruneDead(entries).filter((entry) => entry.pid !== pid);
    if (next.length === entries.length) return;
    writeRegistry(next);
  });
}

export function removeRegistryFile(): void {
  withRegistryLock(() => {
    const path = getRegistryPath();
    if (existsSync(path)) {
      rmSync(path, { force: true });
    }
  });
}

export function getRegistryPath(): string {
  return process.env.BO_PID_REGISTRY_PATH ?? join(getRegistryDir(), "pids.json");
}

export function claimedPorts(): Set<number> {
  const out = new Set<number>(claimedPortOwners().keys());
  return out;
}

/** Port → the live registry entry claiming it, for occupancy diagnostics. */
export function claimedPortOwners(): Map<number, PidEntry> {
  const live = pruneDead(readRegistry());
  const out = new Map<number, PidEntry>();
  for (const entry of live) {
    for (const port of Object.values(entry.ports)) {
      if (typeof port === "number") out.set(port, entry);
    }
  }
  return out;
}
