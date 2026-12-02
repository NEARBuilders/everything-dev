# 0044 — Per-identity PGlite data dirs

Date: 2026-11-05 · Status: accepted

## Context

ADR 0038 made the zero-config local database a persistent, file-backed PGlite
data dir and claimed the api and its in-process plugins could *share* one dir
(`pglite:.bos/db`), schema-isolated under `plugin_<slug>`. That topology is
corrupt (issue #787): PGlite is a single-connection, single-instance engine —
every instance keeps a private buffer cache and there is no cross-instance
coordination. The dev host loads all plugins in-process, each plugin's
`databaseLayer` opens its own driver for the process lifetime, and every
driver resolved the same relative default against the same cwd — so a fresh
scaffold ran 3–4 independent embedded Postgres backends on one set of
database files. Concurrent instances checkpoint stale pages over each other's
committed data, producing heap/index divergence: a unique-index entry
survives while its heap tuple is gone, so `SELECT` sees an empty table while
`INSERT` fails with `duplicate key` — first SIWN sign-in broke on an *empty*
`user` table, after multi-second stalls.

Two adjacent sharp edges:

- The scaffolded `.env` pinned every workspace to the same dir (the
  "frozen at init" contract), so operator `.env`s carried the corrupting
  shape verbatim.
- The relative default resolved against the process cwd, so plugin
  subprocesses (cwd = temp dir) silently got throwaway copies while the
  in-host instance persisted — undocumented and surprising.

## Decision

- **Every workspace opens its own data dir.** The default is
  `pglite:.bos/db/<slug>` (`pgliteDefaultUrlForSlug(slug)`; the slug matches
  the `pluginMigrationSlug`/`normalizeDatabaseSlug` naming used for schemas,
  journals, and secret names). Collisions are impossible by package-name
  uniqueness. The shared-database topology is unchanged where it was always
  real: plugin `*_DATABASE_URL` secrets fall back to `API_DATABASE_URL` on
  `postgres://`, with `plugin_<slug>` schema isolation and pooled
  connections coordinating server-side.
- **The driver refuses double-opens.** `createDatabaseDriver`'s pglite
  branch keeps a process-level registry of open data dirs, keyed by the
  decoded absolute path (`pglite:.bos/db/x`, `pglite:file:///abs/x`, and
  relative spellings of one dir all collide). A second concurrent open
  throws with a remediation message instead of corrupting silently;
  sequential close→reopen stays legal; in-memory instances are exempt (they
  never share state). The guard also decodes `file://` URLs before
  `mkdirSync` — handing the raw URL to mkdir created a literal `file:`
  junk directory (pre-existing bug, fixed here).
- **`bos dev` repairs the broken pins once.** When two or more
  `*_DATABASE_URL` secrets in `.env` share the legacy `pglite:.bos/db`
  literal, each is rewritten to its per-identity subdir — the same one-time
  idempotent repair pass as the compose-era migration. Only the exact legacy
  literal is rewritten; operator-authored pglite URLs are left alone, and a
  rewrite is skipped when its target dir is occupied by a pin that stays
  (a safe partial repair beats a new collision).
- **Preflight tripwire.** After the repair, any remaining composition where
  two or more secrets resolve to the same pglite dir fails `bos dev`
  preflight loudly. In-memory dirs are exempt.
- **The regression-env dev-data guard widens.** Any `pglite:.bos/db` URL —
  the bare root or any `<slug>` subdir — is refused as developer data.

## Consequences

- The zero-config pglite default is per-identity islands; cross-workspace
  data sharing goes through pluginsClient (in-process RPC), never direct
  cross-schema SQL — the only coordination that ever actually worked on
  pglite.
- `PGLITE_DEFAULT_URL` is now the layout *base* (`pglite:.bos/db`), kept for
  legacy-pin matching and repair; drivers must use
  `pgliteDefaultUrlForSlug`. The per-identity default is runtime resolution,
  so an explicit `.env` pin still wins.
- Cross-process sharing of one dir is **refused by a lockfile**: the driver writes
  `<dataDir>/.pglite-lock` on open — pglite itself still takes no cross-process
  file lock on the Node filesystem (upstream electric-sql/pglite#1106). A live
  holder fails a second process's open loud (with holder pid, host, acquisition
  time); a holder whose pid is dead is stolen automatically on take, and release
  is token-guarded. The dev preflight, the driver's in-process registry, and the
  PID registry remain as same-process and composition guards.
- Tier-3 — one shared PGlite instance per dir with schema-qualified
  namespaces — remains the future direction if shared-dir topology on pglite
  is ever wanted: today's driver does session-level `SET search_path`, which
  would leak across plugins on a shared single connection. Sharing safely
  first needs transaction-scoped `search_path` or drizzle `pgSchema`.
- Surface changes: `PGLITE_DEV_DATABASE_URL` is gone (use
  `pgliteDefaultUrlForSlug(normalizeDatabaseSlug(secret))`); frozen plugin
  defaults, dev overlays, and scaffold templates pin per-identity dirs.

## Amendment (2026-12-01): the lockfile is a kernel flock

The lock protocol described above — pid-liveness check, boot-id identity,
rename-steal of dead holders, token-guarded release — is replaced by a kernel
`flock` on the lock file's open file description (via `fd-lock`). Contention
fails loud with the holder's record exactly as before, but a dead holder's
lock is released by the OS, so nothing is ever stolen and there is no steal
window: the formal model (issue #1180, which carries it) found the
rename-steal could double-hold a dir — a contender descheduled
between reading a stale record and renaming by path would move a **live**
holder's record away, and the vacated slot admitted a third process while the
holder still had PGlite open. Consequences: the lock file is a permanent
rendezvous inode and is no longer removed on release (removing it re-opens a
two-inodes race); same-process double-takes now refuse (two open file
descriptions contend — two PGlite instances in one process is the corruption
itself); `fd-lock` joins the dependencies, resolved lazily so the native
addon stays out of every bundler graph. The refusal message, the dev
preflight, the driver's in-process registry, and the PID registry are
unchanged.

## Amendment (2026-12-02): the preflight tripwire counts openers, not just secrets (#1259)

The secrets-per-dir tripwire models one corrupting shape: two secrets on one
dir. A dev session can corrupt without it — one secret, two live openers. The
zero-config auth seed (#1076) hands the auth workspace's absolute dir to every
spawned unit and the host alike, so the auth dev child and the host's
in-process auth slot load both opened `plugins/auth/.bos/db/auth`; the kernel
flock correctly refused the second, but the refusal surfaced as a runtime
plugin-load error after boot, the session marked the slot failure permanent,
and every composed page 500'd (#1259). Closures:

- **Dev topology rule:** in a `bos dev` session the host's in-process
  app-slot load is the sole opener of the seeded auth data dir. The auth dev
  child runs its full runtime against a throwaway in-memory database — its
  standalone port serves artifacts and nothing authoritative (the child is
  the artifact server, ADR 0051).
- **The preflight tripwire grows an opener check:** when a composition would
  put two or more live openers on one file-backed pglite dir (counted per
  process from each opener's effective URL, relative URLs resolved against
  the opener's cwd), `bos dev` fails preflight with the opener labels instead
  of discovering the flock refusal mid-boot. In-memory dirs are exempt, and
  postgres URLs never enter the check (a server coordinates its clients).

## References

- Issue #787 (repro, corruption signature, fix tiers).
- Issue #1180 (the steal's double-hold window, found by the model).
- Issue #1259 (one seed, two openers — the opener-counting tripwire).
- ADR 0038 (pglite-only local db — the data-dir topology is superseded
  here), ADR 0033 (db seam), ADR 0019 (migration journal locking).
