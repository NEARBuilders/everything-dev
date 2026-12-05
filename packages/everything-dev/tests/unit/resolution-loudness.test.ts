import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openResolution } from "../../src/services/resolution/session";

const PARENT_REF = "bos://base.near/base.dev";

const parentIoOf = (parentConfig: Record<string, unknown>) => ({
  fetchBosConfig: async (bosUrl: string) => {
    if (bosUrl !== PARENT_REF) throw new Error(`unexpected bos ref ${bosUrl}`);
    return structuredClone(parentConfig);
  },
});

const parentIoWith = (plugins: Record<string, unknown>) =>
  parentIoOf({
    account: "base.near",
    domain: "base.dev",
    app: {
      host: { production: "https://cdn.example.test/host/" },
      ui: { production: "https://cdn.example.test/ui/" },
      api: { production: "https://cdn.example.test/api/" },
    },
    plugins,
  });

const EMPTY_PARENT_IO = parentIoWith({});

const tempDirs: string[] = [];

const newChildDir = (overrides: Record<string, unknown> = {}): string => {
  const dir = mkdtempSync(join(tmpdir(), "resolution-loudness-"));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, "bos.app.ts"),
    `export default ${JSON.stringify(
      {
        name: "child",
        extends: PARENT_REF,
        account: "child.near",
        domain: "child.dev",
        plugins: {},
        ...overrides,
      },
      null,
      2,
    )};\n`,
  );
  return dir;
};

const writeDevOverlay = (dir: string, overlay: Record<string, unknown>): void => {
  writeFileSync(join(dir, "bos.dev.ts"), `export default ${JSON.stringify(overlay, null, 2)};\n`);
};

const makePluginDir = (dir: string, rel: string): void => {
  mkdirSync(join(dir, ...rel.split("/")), { recursive: true });
  writeFileSync(
    join(dir, ...rel.split("/"), "package.json"),
    JSON.stringify({ name: rel.split("/").pop(), version: "0.0.0" }),
  );
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("resolution loudness for unresolvable plugins", () => {
  it("warns loud naming the key when an authored local path is missing", async () => {
    const dir = newChildDir({
      plugins: { store: { development: "local:plugins/store" } },
    });

    const session = await openResolution({ cwd: dir }, EMPTY_PARENT_IO);

    expect(session).not.toBeNull();
    const named = (session?.warnings ?? []).find((warning) =>
      warning.includes("plugins.store is authored as a local plugin but resolves to nothing"),
    );
    expect(named).toContain("pin a production URL");
    expect(session?.runtime?.plugins?.store).toBeUndefined();
  });

  it("keeps the authored declaration in the resolved config while warning on a missing local path", async () => {
    const dir = newChildDir({
      plugins: { store: { development: "local:plugins/store" } },
    });

    const session = await openResolution({ cwd: dir }, EMPTY_PARENT_IO);

    expect(session?.config.plugins?.store).toEqual({
      development: "local:plugins/store",
    });
    expect(session?.runtime?.plugins?.store).toBeUndefined();
  });

  it("keeps an authored entry that resolves (a real local workspace)", async () => {
    const dir = newChildDir({
      plugins: { store: { development: "local:plugins/store" } },
    });
    makePluginDir(dir, "plugins/store");

    const session = await openResolution({ cwd: dir }, EMPTY_PARENT_IO);

    expect(session?.config.plugins?.store).toBeDefined();
    expect(session?.runtime?.plugins?.store).toBeDefined();
  });

  it("drops a ref-less authored declaration silently (the ADR 0057 declaring shape)", async () => {
    const dir = newChildDir({
      plugins: { apps: { variables: { namespace: "child.near" } } },
    });

    const session = await openResolution({ cwd: dir }, EMPTY_PARENT_IO);

    expect(session?.config.plugins?.apps).toEqual({
      variables: { namespace: "child.near" },
    });
    expect(session?.runtime?.plugins?.apps).toBeUndefined();
    expect(
      (session?.warnings ?? []).some((warning) => warning.includes("authored as a local plugin")),
    ).toBe(false);
  });

  it("drops an unresolvable dev-overlay entry with one aggregated warning", async () => {
    const dir = newChildDir();
    writeDevOverlay(dir, {
      plugins: {
        ghost: { development: "local:plugins/ghost" },
        shade: { development: "local:plugins/shade" },
      },
    });

    const session = await openResolution({ cwd: dir }, EMPTY_PARENT_IO);

    expect(session?.runtime?.plugins?.ghost).toBeUndefined();
    expect(session?.runtime?.plugins?.shade).toBeUndefined();
    const aggregate = (session?.warnings ?? []).find((warning) =>
      warning.includes("resolve to nothing"),
    );
    expect(aggregate).toBe("dropped 2 inherited plugins that resolve to nothing: ghost, shade");
  });

  it("emits no drop warning when every entry resolves", async () => {
    const dir = newChildDir();
    makePluginDir(dir, "plugins/real");
    writeDevOverlay(dir, {
      plugins: { real: { development: "local:plugins/real" } },
    });

    const session = await openResolution({ cwd: dir }, EMPTY_PARENT_IO);

    expect(session?.runtime?.plugins?.real).toBeDefined();
    expect(session?.warnings.some((warning) => warning.includes("resolve to nothing"))).toBe(false);
  });
});
