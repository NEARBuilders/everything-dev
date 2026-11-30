import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

function spawnIdleNode(): ChildProcess {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    stdio: "ignore",
  });
  cleanups.push(() => child.kill());
  return child;
}

async function waitExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => child.once("exit", () => resolve()));
}

function writeHolder(dir: string, pid: number, token = "foreign-token"): void {
  writeFileSync(
    join(dir, LOCK_FILE_NAME),
    `${JSON.stringify({ pid, token, host: "other-host", acquiredAt: "2026-01-01T00:00:00.000Z" })}\n`,
  );
}

describe("takeDataDirLock", () => {
  it("creates the lockfile with a parseable holder record", async () => {
    const dir = tempDir("everything-dev-pglite-lock-take-");
    const handle = await takeDataDirLock(dir);

    expect(handle.lockPath).toBe(join(dir, LOCK_FILE_NAME));
    const holder = JSON.parse(readFileSync(handle.lockPath, "utf-8")) as {
      pid: number;
      token: string;
      host: string;
      acquiredAt: string;
    };
    expect(holder.pid).toBe(process.pid);
    expect(holder.token).toBe(handle.token);
    expect(holder.host).not.toBe("");
    expect(Number.isNaN(Date.parse(holder.acquiredAt))).toBe(false);
  });

  it("takes over a lock held by this process (the registry owns same-process policy)", async () => {
    const dir = tempDir("everything-dev-pglite-lock-self-");
    const first = await takeDataDirLock(dir);
    const second = await takeDataDirLock(dir);

    expect(second.token).not.toBe(first.token);
    const holder = JSON.parse(readFileSync(second.lockPath, "utf-8")) as { token: string };
    expect(holder.token).toBe(second.token);

    await releaseDataDirLock(second);
    expect(existsSync(second.lockPath)).toBe(false);
    await releaseDataDirLock(first);
  });

  it("refuses a live foreign holder and succeeds once it is gone", async () => {
    const dir = tempDir("everything-dev-pglite-lock-live-");
    const child = spawnIdleNode();
    writeHolder(dir, child.pid!);

    const refusal = await takeDataDirLock(dir).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toContain(`"${dir}"`);
    expect((refusal as Error).message).toContain(`pid ${child.pid}`);
    expect((refusal as Error).message).toContain("other-host");
    expect((refusal as Error).message).toContain("`bos ps` / `bos kill`");
    expect(existsSync(join(dir, LOCK_FILE_NAME))).toBe(true);

    child.kill();
    await waitExit(child);

    const handle = await takeDataDirLock(dir);
    await releaseDataDirLock(handle);
    expect(existsSync(handle.lockPath)).toBe(false);
  });

  it("steals a lock whose holder pid is dead", async () => {
    const dir = tempDir("everything-dev-pglite-lock-dead-");
    const child = spawnIdleNode();
    child.kill();
    await waitExit(child);
    writeHolder(dir, child.pid);

    const handle = await takeDataDirLock(dir);
    const holder = JSON.parse(readFileSync(handle.lockPath, "utf-8")) as { token: string };
    expect(holder.token).toBe(handle.token);
    await releaseDataDirLock(handle);
    expect(existsSync(handle.lockPath)).toBe(false);
  });

  it("refuses a persistently unreadable holder (it may be a live creator mid-write)", async () => {
    const dir = tempDir("everything-dev-pglite-lock-garbage-");
    writeFileSync(join(dir, LOCK_FILE_NAME), "{not json");

    await expect(takeDataDirLock(dir)).rejects.toThrow(/could not be read/);
    expect(readFileSync(join(dir, LOCK_FILE_NAME), "utf-8")).toBe("{not json");
  });
});

describe("releaseDataDirLock", () => {
  it("removes the lockfile on release", async () => {
    const dir = tempDir("everything-dev-pglite-lock-release-");
    const handle = await takeDataDirLock(dir);
    expect(existsSync(handle.lockPath)).toBe(true);
    await releaseDataDirLock(handle);
    expect(existsSync(handle.lockPath)).toBe(false);
  });

  it("leaves the lockfile when the token does not match", async () => {
    const dir = tempDir("everything-dev-pglite-lock-mismatch-");
    const handle = await takeDataDirLock(dir);
    await releaseDataDirLock({ ...handle, token: "stale-token" });
    expect(existsSync(handle.lockPath)).toBe(true);
    const holder = JSON.parse(readFileSync(handle.lockPath, "utf-8")) as { token: string };
    expect(holder.token).toBe(handle.token);
    await releaseDataDirLock(handle);
    expect(existsSync(handle.lockPath)).toBe(false);
  });

  it("is a no-op when the lockfile is already gone", async () => {
    const dir = tempDir("everything-dev-pglite-lock-gone-");
    const handle = await takeDataDirLock(dir);
    rmSync(handle.lockPath);
    await expect(releaseDataDirLock(handle)).resolves.toBeUndefined();
  });
});

describe("driver lockfile integration", () => {
  it("holds the lockfile for the driver's lifetime and releases it on close", async () => {
    const dir = tempDir("everything-dev-pglite-lock-driver-");
    const driver = await createDatabaseDriver(`pglite:file://${dir}`, {}, undefined);
    expect(existsSync(join(dir, LOCK_FILE_NAME))).toBe(true);
    await driver.close();
    expect(existsSync(join(dir, LOCK_FILE_NAME))).toBe(false);
  });
});
