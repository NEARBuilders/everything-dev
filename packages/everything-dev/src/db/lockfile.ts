import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync as readFileSyncSync } from "node:fs";
import { type FileHandle, link, open, readFile, rename, rm } from "node:fs/promises";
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
  bootId?: string;
}

// KEEP: liveness-by-pid false-negatives on pid reuse (dev-grade, ADR 0044). A
// holder from a previous boot reads as dead — its pid may be recycled.
let cachedBootId: string | undefined | null = null;

export function currentBootId(): string | undefined {
  if (cachedBootId !== null) return cachedBootId;
  cachedBootId = readBootId();
  return cachedBootId;
}

function pidIsAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readBootId(): string | undefined {
  if (process.platform === "linux") {
    try {
      const raw = readFileSyncSync("/proc/sys/kernel/random/boot_id", "utf-8").trim();
      return raw.length > 0 ? raw : undefined;
    } catch {
      return undefined;
    }
  }
  if (process.platform === "darwin") {
    try {
      const raw = execFileSync("sysctl", ["-n", "kern.boottime"], { encoding: "utf-8" }).trim();
      return raw.length > 0 ? raw : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function bootDiffersFromThisBoot(holder: LockHolder): boolean {
  const mine = currentBootId();
  return holder.bootId !== undefined && mine !== undefined && holder.bootId !== mine;
}

function isForeignLiveHolder(holder: LockHolder): boolean {
  if (bootDiffersFromThisBoot(holder)) return false;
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
    bootId: currentBootId(),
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
        ...(typeof parsed.bootId === "string" ? { bootId: parsed.bootId } : {}),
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

function warnStaleSteal(lockPath: string, holder: LockHolder): void {
  const held =
    holder.pid === process.pid
      ? `pid ${holder.pid} (this process — its registry owns same-process policy)`
      : `dead holder pid ${holder.pid} on host "${holder.host}" since ${holder.acquiredAt}`;
  console.warn(`[db] stealing stale PGlite lock ${lockPath} — ${held}`);
}

// KEEP: the steal is an atomic rename so only one contender can win it — two
// processes that rm + re-create a stale lock would delete each other's LIVE
// lock and both end up holding PGlite open on the same dir (PR 1088 review).
async function stealStaleLock(lockPath: string, expected: LockHolder): Promise<"stolen" | "lost"> {
  const stolenPath = `${lockPath}.${randomUUID()}.stale`;
  try {
    await rename(lockPath, stolenPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "lost";
    throw error;
  }
  const raw = await readFile(stolenPath, "utf-8").catch(() => "");
  const holder = parseHolder(raw);
  if (holder === undefined || holder.token !== expected.token || isForeignLiveHolder(holder)) {
    // The rename raced a live holder (pid reuse, or the holder replaced its
    // file between our read and the rename). Restore it when the slot is still
    // empty — link refuses to overwrite a new holder's lock — then refuse.
    await link(stolenPath, lockPath).catch(() => {});
    await rm(stolenPath, { force: true }).catch(() => {});
    return "lost";
  }
  await rm(stolenPath, { force: true }).catch(() => {});
  return "stolen";
}

export async function takeDataDirLock(dataDir: string): Promise<DataDirLockHandle> {
  const lockPath = join(dataDir, LOCK_FILE_NAME);
  const token = randomUUID();
  if (await createLockFileExclusive(lockPath, token)) return { dataDir, lockPath, token };

  const holder = await readHolder(lockPath);
  if (holder === undefined) {
    // KEEP: the file either vanished (a concurrent stealer renamed it away) or
    // is persistently unreadable (a holder died mid-write). The vanished case
    // wins the free slot atomically here; the torn-file case falls through to
    // the refusal below — stealing an unreadable file could race a live
    // creator's write window and leave two processes holding PGlite open on
    // the same dir (PR 1088 review).
    if (await createLockFileExclusive(lockPath, token)) return { dataDir, lockPath, token };
    throw pgliteLockedByOtherProcessError(dataDir, lockPath, await readHolder(lockPath));
  }
  if (isForeignLiveHolder(holder)) {
    throw pgliteLockedByOtherProcessError(dataDir, lockPath, holder);
  }

  warnStaleSteal(lockPath, holder);
  const stolen = await stealStaleLock(lockPath, holder);
  if (stolen === "stolen" && (await createLockFileExclusive(lockPath, token))) {
    return { dataDir, lockPath, token };
  }
  throw pgliteLockedByOtherProcessError(dataDir, lockPath, await readHolder(lockPath));
}

export async function releaseDataDirLock(handle: DataDirLockHandle): Promise<void> {
  try {
    let raw: string;
    try {
      raw = await readFile(handle.lockPath, "utf-8");
    } catch {
      return;
    }
    const holder = parseHolder(raw);
    if (holder === undefined) {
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
