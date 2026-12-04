import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installWorkspace } from "../../src/services/workspace/install";

const writeTree = (
  dir: string,
  config: Record<string, unknown>,
  catalog: Record<string, string>,
): void => {
  writeFileSync(join(dir, "bos.app.ts"), `export default ${JSON.stringify(config, null, 2)};\n`);
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify(
      {
        name: "test-app",
        private: true,
        workspaces: {
          packages: ["ui", "api"],
          catalog,
        },
      },
      null,
      2,
    )}\n`,
  );
};

const BASE_CONFIG = {
  name: "test-app",
  account: "test.near",
  domain: "test.dev",
  host: { development: "http://localhost:3000" },
  ui: { development: "http://localhost:3003" },
  api: {
    development: "http://localhost:3001",
    shared: {
      "better-auth": {
        version: "1.6.9",
        requiredVersion: "^1.6.9",
        shareScope: "default",
        singleton: true,
      },
    },
  },
};

const CATALOG = { "better-auth": "1.6.9" };

describe("installWorkspace check mode", () => {
  let cleanDir: string;
  let driftDir: string;

  beforeAll(() => {
    cleanDir = mkdtempSync(join(tmpdir(), "bos-install-clean-"));
    writeTree(cleanDir, BASE_CONFIG, CATALOG);
    driftDir = mkdtempSync(join(tmpdir(), "bos-install-drift-"));
    writeTree(
      driftDir,
      {
        ...BASE_CONFIG,
        api: {
          development: "http://localhost:3001",
          shared: {
            "better-auth": {
              version: "9.9.9",
              requiredVersion: "^9.9.9",
              shareScope: "default",
              singleton: true,
            },
          },
        },
      },
      CATALOG,
    );
  });

  afterAll(() => {
    rmSync(cleanDir, { recursive: true, force: true });
    rmSync(driftDir, { recursive: true, force: true });
  });

  it("a tree matching the catalog renders clean with no drift", async () => {
    const result = await installWorkspace({ configDir: cleanDir, mode: "check" });

    expect(result.deps).toBe("clean");
    expect(result.drift).toEqual([]);
    expect(result.pnpmVersion).toBeUndefined();
    expect(result.prepare).toBeUndefined();
  });

  it("a hand-edited shared pin drifts the authored-config surface and touches no committed file", async () => {
    const before = readFileSync(join(driftDir, "package.json"), "utf8");
    const beforeBos = readFileSync(join(driftDir, "bos.app.ts"), "utf8");

    const result = await installWorkspace({ configDir: driftDir, mode: "check" });

    expect(result.deps).toBe("rendered");
    expect(result.drift).toEqual([
      {
        surface: "authored-config",
        detail: "shared dep versions re-stamped from the workspace catalog",
      },
    ]);
    expect(readFileSync(join(driftDir, "package.json"), "utf8")).toBe(before);
    expect(readFileSync(join(driftDir, "bos.app.ts"), "utf8")).toBe(beforeBos);
    expect(existsSync(join(driftDir, ".bos", "generated", "shared-deps.json"))).toBe(true);
  });
});
