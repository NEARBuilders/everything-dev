import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { pgliteDefaultUrlForSlug } from "./binding";
import { pluginMigrationSlug } from "./core";
import { type DataDirLockHandle, releaseDataDirLock, takeDataDirLock } from "./lockfile";

export interface DatabaseDriver<TSchema extends Record<string, unknown>> {
  readonly db: PgDatabase<PgQueryResultHKT, TSchema>;
  close(): Promise<void>;
}

/**
 * Resolve a plugin id to its data-schema name on a shared database.
 *
 * `plugin_<slug>` namespaces PLUGIN workspaces on the shared API database.
 * The api shell itself keeps the public-schema topology (what `bos db doctor`
 * checks, the drizzle-kit configs target, and every v1-upgraded database
 * already has) — callers resolving a data namespace must pass `undefined` for
 * it, never this function's `plugin_api`.
 */
export function pluginSchemaName(pluginId: string): string {
  return `plugin_${pluginMigrationSlug(pluginId)}`;
}

interface PoolLike {
  on(event: "error", listener: (err: Error) => void): unknown;
  connect(): Promise<{
    query: (sql: string, params?: unknown[]) => Promise<unknown>;
    release: () => void;
  }>;
  removeAllListeners(event?: string | symbol): unknown;
  end(): Promise<void>;
}

/**
 * Connection-level guardrails. `ALTER DATABASE ... SET` only reaches sessions
 * opened after it runs — pooled connections that already exist never inherit
 * it, so any bound must ride on every connection's startup options. Defaults:
 * a lock wait fails after 10s (unbounded waits wedge the whole pool silently),
 * a session idle inside a transaction is reaped after 30s, and statement
 * timeout stays off unless DB_STATEMENT_TIMEOUT_MS is set (long migrations and
 * analytical queries must not break).
 */
/**
 * Parses a millisecond env value for a Postgres `-c` timeout setting.
 * A explicit `0` disables the timeout (Postgres semantics); garbage throws —
 * a typo must fail the boot loudly, never silently become the default.
 */
function timeoutMsEnv(name: string, fallbackMs: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallbackMs;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(
      `[db] Invalid ${name}="${raw}" — must be a non-negative number of milliseconds (0 disables the timeout).`,
    );
  }
  return parsed;
}

function connectionOptions(namespace: string | undefined): string {
  const settings = [
    ...(namespace ? [`-c search_path="${namespace}",public`] : []),
    `-c lock_timeout=${timeoutMsEnv("DB_LOCK_TIMEOUT_MS", 10_000)}`,
    `-c idle_in_transaction_session_timeout=${timeoutMsEnv("DB_IDLE_TX_TIMEOUT_MS", 30_000)}`,
    ...(process.env.DB_STATEMENT_TIMEOUT_MS
      ? [`-c statement_timeout=${timeoutMsEnv("DB_STATEMENT_TIMEOUT_MS", 0)}`]
      : []),
  ];
  return settings.join(" ");
}

// host.docker.internal is docker-local development networking — the test
// databases a container reaches through the host gateway, which do not
// terminate TLS. `*.railway.internal` is Railway private-network traffic
// (VPC-scoped, no public egress) whose Postgres presents a self-signed
// certificate chain no client CA bundle can verify.
const isLocalDbUrl = (url: string): boolean =>
  url.includes("localhost") ||
  url.includes("127.0.0.1") ||
  url.includes("host.docker.internal") ||
  url.includes(".railway.internal");

/**
 * Railway's public proxy (`*.rlwy.net`) fronts the same Postgres as the
 * internal hostname and presents the same self-signed certificate chain no
 * client CA bundle can verify — but unlike `*.railway.internal` it crosses
 * the public internet, so TLS must stay on (encrypted, unverified) rather
 * than being dropped entirely.
 */
export function isRailwayPublicProxyUrl(url: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase().endsWith(".rlwy.net");
  } catch {
    return false;
  }
}

/**
 * TLS behavior for a non-local Postgres URL, following libpq `sslmode`
 * semantics from the connection string itself:
 *
 * - `disable`            → no TLS
 * - `prefer`/`allow`/`require` → TLS, but the server's certificate is NOT
 *   verified (libpq: `require` encrypts, it does not trust). Managed
 *   providers (Railway, Neon, Supabase poolers…) hand out `sslmode=require`
 *   URLs backed by certificates no client CA bundle can verify.
 * - `verify-ca`/`verify-full` → TLS + certificate verification.
 * - absent → verification ON (secure default for bare URLs), EXCEPT Railway's
 *   public proxy (`*.rlwy.net`), which fronts the same self-signed Postgres
 *   as `*.railway.internal` — those URLs default to encrypted-unverified
 *   TLS. `DB_SSL_REJECT_UNAUTHORIZED` still overrides.
 *
 * `DB_SSL_REJECT_UNAUTHORIZED` stays as an explicit operator override: it
 * wins over whatever the URL says (`"false"` disables verification, `"true"`
 * forces it).
 */
export function resolvePoolSsl(url: string): false | { rejectUnauthorized: boolean } {
  if (isLocalDbUrl(url)) return false;

  let mode: string | null = null;
  try {
    mode = new URL(url).searchParams.get("sslmode");
  } catch {
    mode = null;
  }

  if (process.env.DB_SSL_REJECT_UNAUTHORIZED === "false") return { rejectUnauthorized: false };
  if (process.env.DB_SSL_REJECT_UNAUTHORIZED === "true") return { rejectUnauthorized: true };

  switch (mode) {
    case "disable":
      return false;
    case "verify-ca":
    case "verify-full":
      return { rejectUnauthorized: true };
    case "prefer":
    case "allow":
    case "require":
      return { rejectUnauthorized: false };
    default:
      if (isRailwayPublicProxyUrl(url)) return { rejectUnauthorized: false };
      return { rejectUnauthorized: true };
  }
}

function buildPoolConfig(url: string, namespace: string | undefined) {
  return {
    connectionString: url,
    ssl: resolvePoolSsl(url),
    max: Number(process.env.DB_POOL_MAX) || 10,
    connectionTimeoutMillis: Number(process.env.DB_CONNECTION_TIMEOUT_MS) || 30_000,
    idleTimeoutMillis: Number(process.env.DB_IDLE_TIMEOUT_MS) || 30_000,
    options: connectionOptions(namespace),
  };
}

async function ensureNamespaceExists(
  pool: PoolLike,
  namespace: string,
  lockKey: string,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    try {
      // Same journal-scoped advisory lock the migration runner holds (the
      // workspace's own journal, ADR 0045), so this CREATE SCHEMA cannot race
      // a concurrent migration run (the runner also creates the schema inside
      // its locked transaction). Xact-scoped: the lock releases at
      // COMMIT/ROLLBACK or on connection death.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [lockKey]);
      await client.query(`CREATE SCHEMA IF NOT EXISTS "${namespace}"`);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    client.release();
  }
}

function createCloseHandler(pool: PoolLike): () => Promise<void> {
  let closed = false;
  return async () => {
    if (closed) return;
    closed = true;
    pool.removeAllListeners("error");
    pool.removeAllListeners("connect");
    await pool.end();
  };
}

/**
 * PGlite is a single-connection, single-instance engine: every instance keeps
 * a private buffer cache and there is no cross-instance coordination, so two
 * live instances on one data dir checkpoint stale pages over each other's
 * committed data — heap/index divergence, invisible rows, duplicate-key
 * violations on empty tables (ADR 0044). This process-level registry refuses
 * a second concurrent open instead of corrupting silently; sequential
 * close→reopen stays legal.
 */
const openPgliteDirs = new Set<string>();

/**
 * The guard key is the decoded, absolute filesystem path of the data dir —
 * `pglite:.bos/db/x` (cwd-relative), `pglite:file:///abs/x`, and any other
 * spelling of one dir must collide. `file://` URLs decode via `fileURLToPath`;
 * feeding the raw URL to `resolve`/`mkdirSync` would treat `file:` as a relative directory name and create junk.
 */
function pgliteGuardKey(rawDir: string): string | undefined {
  if (rawDir === ":memory:" || rawDir.endsWith("/:memory:")) return undefined;
  const withoutScheme = rawDir.startsWith("file://") ? fileURLToPath(rawDir) : rawDir;
  return resolve(withoutScheme);
}

/** The data dir a `pglite:` URL names, absolute — the cross-process lockfile's coordinate (ADR 0044); undefined for `:memory:` and non-pglite URLs. */
export function pgliteDataDirOf(url: string): string | undefined {
  if (!url.startsWith("pglite:")) return undefined;
  return pgliteGuardKey(url.slice("pglite:".length));
}

function pgliteDoubleOpenError(dataDir: string): Error {
  return new Error(
    `[db] PGlite data dir "${dataDir}" is already open in this process — refusing a second ` +
      "instance on the same dir (multiple live PGlite instances silently corrupt committed " +
      "data, ADR 0044). Give each workspace its own data dir: per-identity *_DATABASE_URL " +
      `values (${pgliteDefaultUrlForSlug("your-plugin")}) or a postgres:// URL.`,
  );
}

/** `PG_VERSION` is the first file initdb writes and names the Postgres major
 * that owns the data dir; another major cannot open it — the server refuses
 * at startup. Undefined for a dir this build has not initialized yet. */
function pgliteDataDirPostgresMajor(dataDir: string): string | undefined {
  try {
    const version = readFileSync(join(dataDir, "PG_VERSION"), "utf-8").trim();
    return /^\d+$/.test(version) ? version : undefined;
  } catch {
    return undefined;
  }
}

async function thisBuildsPostgresMajor(
  PGlite: typeof import("@electric-sql/pglite").PGlite,
): Promise<string | undefined> {
  const probe = new PGlite();
  try {
    await probe.waitReady;
    const row = (await probe.query("SHOW server_version")).rows[0] as
      | { server_version?: unknown }
      | undefined;
    return typeof row?.server_version === "string" ? row.server_version.split(".")[0] : undefined;
  } finally {
    await probe.close().catch(() => {});
  }
}

function pgliteIncompatibleDataDirError(
  dataDir: string,
  writtenBy: string,
  running: string,
  cause: unknown,
): Error {
  return new Error(
    `[db] PGlite data dir "${dataDir}" was initialized by PostgreSQL ${writtenBy}, and this build's ` +
      `PGlite runs PostgreSQL ${running} — a data dir opens only on its own Postgres major (ADR 0044 ` +
      "dirs are persistent). Back the directory up, then either restore a dump taken with the old " +
      "version into a fresh data dir, or remove it to re-initialize (its data is not recovered).",
    { cause },
  );
}

/**
 * Create a drizzle database driver for a plugin, choosing the engine by URL
 * scheme: `pglite:` / `:memory:` → embedded PGlite, anything else → postgres
 * (`pg.Pool`).
 *
 * Drivers stay externalized (never statically imported, never in the Module
 * Federation singleton share set) — they are loaded here via dynamic `import()`
 * only, and `drizzle-orm` appears as a runtime import for the `drizzle` entry
 * points. The `namespace` option expresses every topology the platform needs:
 * `plugin_<slug>` on a shared database, undefined for public-schema (api) or
 * dedicated-database (auth) workloads. `journalLockKey` is the advisory-lock
 * coordinate the migration runner holds (its own journal, ADR 0045) —
 * namespace creation serializes against it.
 */
export async function createDatabaseDriver<TSchema extends Record<string, unknown>>(
  url: string,
  schema: TSchema,
  namespace?: string,
  journalLockKey?: string,
): Promise<DatabaseDriver<TSchema>> {
  if (url.startsWith("pglite:") || url === ":memory:") {
    const { drizzle } = await import("drizzle-orm/pglite");
    const { PGlite } = await import("@electric-sql/pglite");
    const rawDir = url === ":memory:" ? ":memory:" : url.replace("pglite:", "");
    const dataDir = rawDir.endsWith("/:memory:") || rawDir === ":memory:" ? "memory://" : rawDir;
    const guardKey = pgliteGuardKey(rawDir);

    if (guardKey) {
      if (openPgliteDirs.has(guardKey)) throw pgliteDoubleOpenError(dataDir);
      openPgliteDirs.add(guardKey);
    }

    let lock: DataDirLockHandle | undefined;
    if (guardKey) {
      try {
        // PGlite mkdirs only the leaf component — the whole prefix must exist.
        mkdirSync(guardKey, { recursive: true });
        lock = await takeDataDirLock(guardKey);
      } catch (error) {
        openPgliteDirs.delete(guardKey);
        throw error;
      }
    }

    let pglite: InstanceType<typeof PGlite>;
    try {
      pglite = new PGlite(dataDir);
      // KEEP: the constructor returns before init finishes — without this the
      // first query (or migration) surfaces the wasm failure instead.
      await pglite.waitReady;
    } catch (error) {
      if (lock) await releaseDataDirLock(lock);
      if (guardKey) openPgliteDirs.delete(guardKey);
      const writtenBy = guardKey ? pgliteDataDirPostgresMajor(guardKey) : undefined;
      const running = writtenBy ? await thisBuildsPostgresMajor(PGlite) : undefined;
      if (!writtenBy || !running || running === writtenBy) throw error;
      throw pgliteIncompatibleDataDirError(dataDir, writtenBy, running, error);
    }

    try {
      if (namespace) {
        await pglite.exec(`CREATE SCHEMA IF NOT EXISTS "${namespace}"`);
        await pglite.exec(`SET search_path TO "${namespace}", public`);
      }
    } catch (error) {
      await pglite.close().catch(() => {});
      if (lock) await releaseDataDirLock(lock);
      if (guardKey) openPgliteDirs.delete(guardKey);
      throw error;
    }

    const db = drizzle(pglite, { schema: schema as never });
    return {
      db,
      close: async () => {
        await pglite.close();
        if (guardKey) openPgliteDirs.delete(guardKey);
        if (lock) await releaseDataDirLock(lock);
      },
    };
  }

  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const pool = new Pool(buildPoolConfig(url, namespace) as never);
  pool.on("error", (err: Error) => {
    console.error("[Database] Unexpected pool error:", err.message);
  });

  if (namespace) {
    await ensureNamespaceExists(pool, namespace, journalLockKey ?? "drizzle.__drizzle_migrations");
  }

  const db = drizzle(pool as never, { schema: schema as never });

  return {
    db,
    close: createCloseHandler(pool),
  };
}
