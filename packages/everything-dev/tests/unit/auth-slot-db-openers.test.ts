import { describe, expect, it } from "vitest";
import { type PgliteOpener, pgliteOpenerCollisions } from "../../src/infra/preflight";
import {
  AUTH_DEV_CHILD_DATABASE_URL,
  authPgliteSeedUrl,
  authSlotDbOpeners,
} from "../../src/services/dev/boot";
import type { RuntimeConfig } from "../../src/types";

const authEntry = (
  overrides: Partial<NonNullable<RuntimeConfig["auth"]>> = {},
): NonNullable<RuntimeConfig["auth"]> => ({
  name: "auth",
  url: "http://localhost:3102",
  entry: "auth",
  source: "local",
  localPath: "/repo/plugins/auth",
  ...overrides,
});

const seeded = () => authPgliteSeedUrl(authEntry(), {});

describe("authSlotDbOpeners (#1259 — one dir, one opener per dev session)", () => {
  it("no seed — no openers to police (operator URLs are the operator's topology)", () => {
    expect(authSlotDbOpeners(null, undefined)).toEqual([]);
  });

  it("the child opener reads its effective URL — the override when applied, the seed otherwise", () => {
    const seed = seeded();
    const overridden = authSlotDbOpeners(seed, {
      localPath: "/repo/plugins/auth",
      env: { AUTH_DATABASE_URL: AUTH_DEV_CHILD_DATABASE_URL },
    });
    expect(overridden[0]).toEqual({
      label: "the auth dev child (every-plugin dev)",
      url: "pglite::memory:",
      cwd: "/repo/plugins/auth",
    });
    expect(overridden[1]).toEqual({
      label: "the host's in-process auth slot",
      url: seed,
    });

    const bare = authSlotDbOpeners(seed, { localPath: "/repo/plugins/auth" });
    expect(bare[0]?.url).toBe(seed);
  });
});

describe("pgliteOpenerCollisions (#1259 — the one-secret-two-processes shape)", () => {
  it("a fixed session passes: the child is in-memory, only the host opens the real dir", () => {
    const openers = authSlotDbOpeners(seeded(), {
      localPath: "/repo/plugins/auth",
      env: { AUTH_DATABASE_URL: AUTH_DEV_CHILD_DATABASE_URL },
    });
    expect(pgliteOpenerCollisions(openers)).toEqual([]);
  });

  it("a child without the override collides with the host on the seeded dir", () => {
    const failures = pgliteOpenerCollisions(authSlotDbOpeners(seeded(), { localPath: "/x" }));
    expect(failures).toHaveLength(1);
    expect(failures[0]?.host).toBe("/repo/plugins/auth/.bos/db/auth");
    expect(failures[0]?.error).toContain("the auth dev child (every-plugin dev) and");
    expect(failures[0]?.error).toContain("the host's in-process auth slot");
    expect(failures[0]?.error).toContain("ADR 0044");
  });

  it("in-memory URLs are exempt; a single real opener is fine", () => {
    expect(
      pgliteOpenerCollisions([
        { label: "a", url: "pglite::memory:" },
        { label: "b", url: "pglite:/repo/x/:memory:" },
        { label: "c", url: "pglite:/repo/x/.bos/db/api" },
      ]),
    ).toEqual([]);
  });

  it("relative URLs resolve against each opener's cwd", () => {
    const same: PgliteOpener[] = [
      { label: "child", url: "pglite:.bos/db/auth", cwd: "/repo/plugins/auth" },
      { label: "host", url: "pglite:/repo/plugins/auth/.bos/db/auth" },
    ];
    expect(pgliteOpenerCollisions(same)).toHaveLength(1);

    const distinct: PgliteOpener[] = [
      { label: "child", url: "pglite:.bos/db/auth", cwd: "/repo/plugins/auth" },
      { label: "host", url: "pglite:.bos/db/auth", cwd: "/repo/host" },
    ];
    expect(pgliteOpenerCollisions(distinct)).toEqual([]);
  });

  it("non-pglite URLs never enter the check (postgres coordinates its clients)", () => {
    expect(
      pgliteOpenerCollisions([
        { label: "a", url: "postgres://u:p@db/x" },
        { label: "b", url: "postgres://u:p@db/x" },
        { label: "c", url: undefined },
      ]),
    ).toEqual([]);
  });
});
