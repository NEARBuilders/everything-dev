import { describe, expect, it } from "vitest";
import { authPgliteSeedUrl } from "../../src/services/dev/boot";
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

describe("authPgliteSeedUrl (#1076 — zero-config auth in the host)", () => {
  it("seeds the auth workspace's own pglite dir as an absolute path", () => {
    const url = authPgliteSeedUrl(authEntry(), {});
    expect(url).toBe("pglite:/repo/plugins/auth/.bos/db/auth");
  });

  it("does not seed when the auth slot is remote (no local workspace to bind)", () => {
    expect(authPgliteSeedUrl(authEntry({ source: "remote", localPath: undefined }), {})).toBeNull();
  });

  it("an explicit AUTH_DATABASE_URL anywhere ambient wins", () => {
    expect(
      authPgliteSeedUrl(authEntry(), { AUTH_DATABASE_URL: "postgres://u:p@db/auth" }),
    ).toBeNull();
    expect(authPgliteSeedUrl(authEntry(), { AUTH_ALLOW_PGLITE_DEFAULT: "1" })).toBeNull();
  });

  it("an empty-string value counts as unset (the operator expressed nothing)", () => {
    expect(
      authPgliteSeedUrl(authEntry(), { AUTH_DATABASE_URL: "", AUTH_ALLOW_PGLITE_DEFAULT: "" }),
    ).toBe("pglite:/repo/plugins/auth/.bos/db/auth");
  });
});
