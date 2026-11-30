import { randomUUID } from "node:crypto";
import { type FileHandle, open, readFile, rm } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";

export const LOCK_FILE_NAME = ".pglite-lock";

export interface DataDirLockHandle {
  readonly dataDir: string;
  readonly lockPath: string;
  readonly token: string;
}

interface LockHolder {
  pid: number;
  token: string;
  host: string;
  acquiredAt: string;
}

// KEEP: liveness-by-pid can false-negative when the holder died and its pid was
// reused before the steal — accepted for dev-grade tooling (ADR 0044).
function pidIsAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function isForeignLiveHolder(holder: LockHolder): boolean {
  return holder.pid !== process.pid && pidIsAlive(holder.pid);
}

function pgliteLockedByOtherProcessError(
  dataDir: string,
  lockPath: string,
  holder: LockHolder | undefined,
): Error {
  const held = holder
    ? `pid ${holder.pid} on host "${holder.host}" since ${holder.acquiredAt}`
    : "a holder that could not be read";
  return new Error(
    `[db] PGlite data dir "${dataDir}" is locked by another process — held by ${held}. ` +
      "PGlite does not coordinate across processes: opening the same data dir concurrently " +
      "corrupts committed data (ADR 0044). Stop the holding process (`bos ps` / `bos kill`), " +
      `or remove the stale lock (${lockPath}) if you are certain that process is dead.`,
  );
}

async function createLockFileExclusive(lockPath: string, token: string): Promise<boolean> {
  const holder: LockHolder = {
    pid: process.pid,
    token,
    host: hostname(),
    acquiredAt: new Date().toISOString(),
  };
  let handle: FileHandle;
  try {
    handle = await open(lockPath, "wx");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
  try {
    await handle.writeFile(`${JSON.stringify(holder)}\n`, "utf-8");
  } catch (error) {
    await rm(lockPath, { force: true }).catch(() => {});
    throw error;
  } finally {
    await handle.close();
  }
  return true;
}

function parseHolder(raw: string): LockHolder | undefined {
  try {
    const parsed = JSON.parse(raw) as Partial<LockHolder> | null;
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

async function readHolder(lockPath: string): Promise<LockHolder | undefined> {
  for (let attempt = 0; attempt < 5; attempt++) {
    let raw: string;
    try {
      raw = await readFile(lockPath, "utf-8");
    } catch {
      return undefined;
    }
    const holder = parseHolder(raw);
    if (holder) return holder;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  return undefined;
}

function warnStaleSteal(lockPath: string, holder: LockHolder | undefined): void {
  const held = holder
    ? holder.pid === process.pid
      ? `pid ${holder.pid} (this process — its registry owns same-process policy)`
      : `dead holder pid ${holder.pid} on host "${holder.host}" since ${holder.acquiredAt}`
    : "an unreadable holder";
  console.warn(`[db] stealing stale PGlite lock ${lockPath} — ${held}`);
}

export async function takeDataDirLock(dataDir: string): Promise<DataDirLockHandle> {
  const lockPath = join(dataDir, LOCK_FILE_NAME);
  const token = randomUUID();
  if (await createLockFileExclusive(lockPath, token)) return { dataDir, lockPath, token };

  const holder = await readHolder(lockPath);
  if (holder !== undefined && isForeignLiveHolder(holder)) {
    throw pgliteLockedByOtherProcessError(dataDir, lockPath, holder);
  }

  warnStaleSteal(lockPath, holder);
  await rm(lockPath, { force: true });
  if (await createLockFileExclusive(lockPath, token)) return { dataDir, lockPath, token };

  const winner = await readHolder(lockPath);
  throw pgliteLockedByOtherProcessError(dataDir, lockPath, winner);
}

export async function releaseDataDirLock(handle: DataDirLockHandle): Promise<void> {
  try {
    let raw: string;
    try {
      raw = await readFile(handle.lockPath, "utf-8");
    } catch {
      return;
    }
    let holder: LockHolder;
    try {
      holder = JSON.parse(raw) as LockHolder;
    } catch {
      console.warn(`[db] PGlite lock ${handle.lockPath} has an unreadable holder — leaving it`);
      return;
    }
    if (holder.token !== handle.token) {
      console.warn(
        `[db] PGlite lock ${handle.lockPath} was taken by a newer holder (pid ${holder.pid}) — leaving it`,
      );
      return;
    }
    await rm(handle.lockPath, { force: true });
  } catch (error) {
    console.warn(
      `[db] releasing PGlite lock ${handle.lockPath} failed (continuing):`,
      error instanceof Error ? error.message : error,
    );
  }
}
