import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createDatabaseDriver } from "../../src/db/driver";
import { LOCK_FILE_NAME, releaseDataDirLock, takeDataDirLock } from "../../src/db/lockfile";

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function tempDir(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), name));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function waitExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => child.once("exit", () => resolve()));
}

const fixtureDir = fileURLToPath(new URL("../fixtures/", import.meta.url));
const lockHolderPath = join(fixtureDir, "lock-holder.mjs");

function spawnLockHolder(dir: string): ChildProcess {
  const child = spawn(process.execPath, [lockHolderPath, dir, LOCK_FILE_NAME], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  cleanups.push(() => child.kill());
  return child;
}

async function waitForHolderLine(child: ChildProcess): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("lock holder never reported")), 10_000);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("held")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error("lock holder exited before holding"));
    });
  });
}

function readHolder(lockPath: string): {
  pid: number;
  token: string;
  host: string;
  acquiredAt: string;
} {
  return JSON.parse(readFileSync(lockPath, "utf-8")) as {
    pid: number;
    token: string;
    host: string;
    acquiredAt: string;
  };
}

describe("takeDataDirLock", () => {
  it("creates the lockfile with a parseable holder record", async () => {
    const dir = tempDir("everything-dev-pglite-lock-take-");
    const handle = await takeDataDirLock(dir);

    expect(handle.lockPath).toBe(join(dir, LOCK_FILE_NAME));
    const holder = readHolder(handle.lockPath);
    expect(holder.pid).toBe(process.pid);
    expect(holder.token).toBe(handle.token);
    expect(holder.host).not.toBe("");
    expect(Number.isNaN(Date.parse(holder.acquiredAt))).toBe(false);

    await releaseDataDirLock(handle);
  });

  it("refuses a second exclusive take while the first holds, then admits it after release", async () => {
    const dir = tempDir("everything-dev-pglite-lock-contend-");
    const first = await takeDataDirLock(dir);

    await expect(takeDataDirLock(dir)).rejects.toThrow(/locked by another process/);

    await releaseDataDirLock(first);
    const second = await takeDataDirLock(dir);
    expect(second.token).not.toBe(first.token);
    await releaseDataDirLock(second);
  });

  it("refuses a live holder from another process and succeeds once it dies (kernel release)", async () => {
    const dir = tempDir("everything-dev-pglite-lock-live-");
    const child = spawnLockHolder(dir);
    await waitForHolderLine(child);
    cleanups.push(() => child.kill());

    const refusal = await takeDataDirLock(dir).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toContain(`"${dir}"`);
    expect((refusal as Error).message).toContain(`pid ${child.pid}`);
    expect((refusal as Error).message).toContain("`bos ps` / `bos kill`");
    expect(existsSync(join(dir, LOCK_FILE_NAME))).toBe(true);

    child.kill();
    await waitExit(child);

    const handle = await takeDataDirLock(dir);
    await releaseDataDirLock(handle);
  }, 20_000);

  it("does not stick on a stale record — a take with no live holder succeeds and rewrites it", async () => {
    const dir = tempDir("everything-dev-pglite-lock-dead-");
    writeFileSync(
      join(dir, LOCK_FILE_NAME),
      `${JSON.stringify({ pid: 999_999_999, token: "foreign-token", host: "ghost", acquiredAt: "2026-01-01T00:00:00.000Z" })}\n`,
    );

    const handle = await takeDataDirLock(dir);
    const holder = readHolder(handle.lockPath);
    expect(holder.pid).toBe(process.pid);
    expect(holder.token).toBe(handle.token);
    await releaseDataDirLock(handle);
  });

  it("refuses when the record is unreadable while a lock is held", async () => {
    const dir = tempDir("everything-dev-pglite-lock-garbage-");
    const handle = await takeDataDirLock(dir);
    writeFileSync(join(dir, LOCK_FILE_NAME), "{not json");

    const refusal = await takeDataDirLock(dir).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toContain("could not be read");

    await releaseDataDirLock(handle);
  });
});

describe("two-process repro (issue #1071/#1112)", () => {
  it("a child process attempting a real open against a parent-held dir is refused", async () => {
    const dir = tempDir("everything-dev-pglite-lock-repro-");
    const parentLock = await takeDataDirLock(dir);

    const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const script = [
      `const { createDatabaseDriver } = await import(${JSON.stringify(join(pkgRoot, "src", "db", "driver.ts"))});`,
      `try {`,
      `  const driver = await createDatabaseDriver(${JSON.stringify(`pglite:${dir}`)}, {}, undefined);`,
      `  await driver.close();`,
      `  console.log("OPENED");`,
      `  process.exit(0);`,
      `} catch (error) {`,
      `  console.log("REFUSED: " + (error instanceof Error ? error.message : String(error)));`,
      `  process.exit(1);`,
      `}`,
    ].join("\n");
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "-e", script],
      { cwd: pkgRoot, stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => (out += chunk.toString()));
    cleanups.push(() => child.kill());

    const exit = await new Promise<number | null>((resolve) =>
      child.once("exit", (code) => resolve(code)),
    );

    expect(exit).toBe(1);
    expect(out).toContain("REFUSED:");
    expect(out).toContain("locked by another process");
    expect(readHolder(join(dir, LOCK_FILE_NAME)).token).toBe(parentLock.token);
  }, 30_000);
});

describe("releaseDataDirLock", () => {
  it("keeps the lockfile (the rendezvous inode is never removed) and frees the lock", async () => {
    const dir = tempDir("everything-dev-pglite-lock-release-");
    const handle = await takeDataDirLock(dir);
    await releaseDataDirLock(handle);

    expect(existsSync(handle.lockPath)).toBe(true);
    const again = await takeDataDirLock(dir);
    await releaseDataDirLock(again);
  });

  it("is idempotent", async () => {
    const dir = tempDir("everything-dev-pglite-lock-twice-");
    const handle = await takeDataDirLock(dir);
    await releaseDataDirLock(handle);
    await expect(releaseDataDirLock(handle)).resolves.toBeUndefined();
  });

  it("releases without complaint after the file was removed under it", async () => {
    const dir = tempDir("everything-dev-pglite-lock-gone-");
    const handle = await takeDataDirLock(dir);
    rmSync(handle.lockPath);
    await expect(releaseDataDirLock(handle)).resolves.toBeUndefined();
  });
});

describe("driver lockfile integration", () => {
  it("holds the lock for the driver's lifetime, and the dir is re-takable after close", async () => {
    const dir = tempDir("everything-dev-pglite-lock-driver-");
    const driver = await createDatabaseDriver(`pglite:file://${dir}`, {}, undefined);
    expect(existsSync(join(dir, LOCK_FILE_NAME))).toBe(true);

    const refused = await takeDataDirLock(dir).then(
      () => false,
      () => true,
    );
    expect(refused).toBe(true);

    await driver.close();

    const again = await takeDataDirLock(dir);
    await releaseDataDirLock(again);
  });
});
