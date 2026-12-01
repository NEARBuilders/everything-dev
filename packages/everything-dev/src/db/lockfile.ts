import { randomUUID } from "node:crypto";
import { ftruncateSync, openSync, writeSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";

// fd-lock ships no type declarations (holepunchto package, CJS)
// @ts-expect-error untyped dependency
import FDLock from "fd-lock";

export const LOCK_FILE_NAME = ".pglite-lock";

interface FileLock {
  ready(): Promise<void>;
  close(): Promise<void>;
}

export interface DataDirLockHandle {
  readonly dataDir: string;
  readonly lockPath: string;
  readonly token: string;
  readonly fdLock: FileLock;
}

interface LockHolder {
  pid: number;
  token: string;
  host: string;
  acquiredAt: string;
}

// KEEP: the lock is the kernel's exclusive flock on the lock file's open
// file description, not a hand-rolled protocol. A second exclusive flock
// fails loudly while any holder lives, and the kernel releases the lock
// when the holder dies — there is no pid liveness check, no boot id, and
// no steal step, because those were exactly what admitted a double-hold
// (the rename-steal's vacate-and-verify window; the model at
// docs/plans/formal-verification finds it, issue #1180). The lock file is
// a stable rendezvous inode and is never removed while locks may exist —
// removing it re-opens the two-inodes-both-believe-they-hold-the-dir
// race; the JSON record on it is diagnostics for the refusal message
// only. Replaces the previous create/pid-check/rename-steal design.

function pgliteLockedByOtherProcessError(
  dataDir: string,
  lockPath: string,
  holder: LockHolder | undefined,
): Error {
  const held = holder
    ? `pid ${holder.pid} on host "${holder.host}" since ${holder.acquiredAt}`
    : "a holder that could not be read";
  return new Error(
    `[db] PGlite data dir "${dataDir}" is locked by another process (${lockPath}) — held by ${held}. ` +
      "PGlite does not coordinate across processes: opening the same data dir concurrently " +
      "corrupts committed data (ADR 0044). Stop the holding process (`bos ps` / `bos kill`) — " +
      "a dead holder's lock is released automatically, so a live process holds this dir.",
  );
}

async function readHolderRecord(lockPath: string): Promise<LockHolder | undefined> {
  try {
    const parsed = JSON.parse(await readFile(lockPath, "utf-8")) as Partial<LockHolder> | null;
    if (typeof parsed?.pid === "number" && typeof parsed?.token === "string") {
      return {
        pid: parsed.pid,
        token: parsed.token,
        host: typeof parsed.host === "string" ? parsed.host : "",
        acquiredAt: typeof parsed.acquiredAt === "string" ? parsed.acquiredAt : "",
      };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export async function takeDataDirLock(dataDir: string): Promise<DataDirLockHandle> {
  const lockPath = join(dataDir, LOCK_FILE_NAME);
  const token = randomUUID();
  const fd = openSync(lockPath, "a+");
  const fdLock = new FDLock(fd) as FileLock;
  try {
    await fdLock.ready();
  } catch {
    throw pgliteLockedByOtherProcessError(dataDir, lockPath, await readHolderRecord(lockPath));
  }
  ftruncateSync(fd);
  writeSync(
    fd,
    `${JSON.stringify({
      pid: process.pid,
      token,
      host: hostname(),
      acquiredAt: new Date().toISOString(),
    })}\n`,
  );
  return { dataDir, lockPath, token, fdLock };
}

export async function releaseDataDirLock(handle: DataDirLockHandle): Promise<void> {
  try {
    await handle.fdLock.close();
  } catch (error) {
    console.warn(
      `[db] releasing PGlite lock ${handle.lockPath} failed (continuing):`,
      error instanceof Error ? error.message : error,
    );
  }
}
