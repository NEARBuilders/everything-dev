import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BosBuilder } from "../../src/handlers/shared";
import type { RuntimeConfig } from "../../src/types";

vi.mock("../../src/services/codegen/api-contract", () => ({
  syncApiContractBridge: async () => ({ bridgePath: "ui/src/lib/api-types.gen.ts", status: [] }),
}));

const { registerUpgrade, selectTypecheckWorkspaces, formatTypecheckSkip } = await import(
  "../../src/handlers/upgrade"
);

const fixtureSrc = join(import.meta.dirname, "../fixtures/ui/basic/src");

let dir: string;
let originalCwd: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "typecheck-skip-"));
  originalCwd = process.cwd();
  process.chdir(dir);
});

afterEach(() => {
  process.chdir(originalCwd);
  rmSync(dir, { recursive: true, force: true });
});

const builder = (): BosBuilder => {
  const effectHandler = (fn: (opts: unknown, input: unknown) => Generator) => (opts, input) =>
    Effect.runPromise(Effect.gen(() => fn(opts, input)) as Effect.Effect<unknown, unknown, never>);
  return {
    upgrade: { effect: effectHandler },
    typesGen: { effect: effectHandler },
    typecheck: { effect: effectHandler },
    mfCheck: { effect: effectHandler },
    manifest: { effect: effectHandler },
  } as unknown as BosBuilder;
};

const typecheckHandler = () => {
  const router = registerUpgrade(builder()) as unknown as {
    typecheck: (opts: unknown, input: unknown) => Promise<unknown>;
  };
  return router.typecheck;
};

const writeAllRemoteConfig = (): void => {
  writeFileSync(
    join(dir, "bos.app.ts"),
    `export default ${JSON.stringify({
      name: "solo",
      account: "solo.near",
      host: { development: "http://localhost:3000" },
      ui: { development: "http://localhost:3003" },
      api: { development: "http://localhost:3001" },
    })};\n`,
  );
};

const writeLocalUiConfig = (script: string): void => {
  const uiDir = join(dir, "ui");
  mkdirSync(join(uiDir, "src"), { recursive: true });
  cpSync(fixtureSrc, join(uiDir, "src"), { recursive: true });
  writeFileSync(join(uiDir, "tsconfig.json"), "{}\n");
  writeFileSync(
    join(uiDir, "package.json"),
    JSON.stringify({ name: "ui", type: "module", scripts: { typecheck: script } }),
  );
  writeFileSync(
    join(dir, "bos.app.ts"),
    `export default ${JSON.stringify({
      name: "solo",
      account: "solo.near",
      host: { development: "http://localhost:3000" },
      ui: { path: "ui" },
      api: { development: "http://localhost:3001" },
    })};\n`,
  );
};

describe("selectTypecheckWorkspaces (#1336)", () => {
  it("skips every slot without an authored local target, carrying the reason", () => {
    const runtime = {
      host: { source: "remote", url: "http://localhost:3000" },
      ui: { source: "remote", url: "http://localhost:3003" },
      api: { source: "remote", url: "http://localhost:3001" },
    } as unknown as RuntimeConfig;
    const { workspaces, skipped } = selectTypecheckWorkspaces(runtime);
    expect(workspaces).toEqual([]);
    expect(skipped.map(formatTypecheckSkip)).toEqual([
      "host (no authored local target)",
      "ui (no authored local target)",
      "api (no authored local target)",
    ]);
  });

  it("checks a local workspace with a tsconfig.json and skips the rest with reasons", () => {
    const uiDir = mkdtempSync(join(tmpdir(), "typecheck-ui-"));
    writeFileSync(join(uiDir, "tsconfig.json"), "{}\n");
    try {
      const runtime = {
        host: { source: "remote", url: "" },
        ui: { source: "local", localPath: uiDir },
        api: { source: "local" },
      } as unknown as RuntimeConfig;
      const { workspaces, skipped } = selectTypecheckWorkspaces(runtime);
      expect(workspaces).toEqual([{ key: "ui", label: "ui", dir: uiDir }]);
      expect(skipped.map(formatTypecheckSkip)).toEqual([
        "host (no authored local target)",
        "api (localPath missing on disk)",
      ]);
    } finally {
      rmSync(uiDir, { recursive: true, force: true });
    }
  });

  it("reports a local workspace without a tsconfig.json as skipped", () => {
    const uiDir = mkdtempSync(join(tmpdir(), "typecheck-ui-"));
    try {
      const runtime = {
        host: { source: "remote", url: "" },
        ui: { source: "local", localPath: uiDir },
        api: { source: "remote", url: "" },
      } as unknown as RuntimeConfig;
      const { skipped } = selectTypecheckWorkspaces(runtime);
      expect(skipped.map(formatTypecheckSkip)).toEqual([
        "host (no authored local target)",
        "ui (no tsconfig.json)",
        "api (no authored local target)",
      ]);
    } finally {
      rmSync(uiDir, { recursive: true, force: true });
    }
  });

  it("splits a local plugin into root and ui workspaces and skips remote plugins", () => {
    const pluginDir = mkdtempSync(join(tmpdir(), "typecheck-plugin-"));
    writeFileSync(join(pluginDir, "tsconfig.json"), "{}\n");
    mkdirSync(join(pluginDir, "ui"));
    writeFileSync(join(pluginDir, "ui", "tsconfig.json"), "{}\n");
    try {
      const runtime = {
        host: { source: "remote", url: "" },
        ui: { source: "remote", url: "" },
        api: { source: "remote", url: "" },
        plugins: {
          wiki: { source: "local", localPath: pluginDir },
          remote1: { source: "remote", url: "http://localhost:39991" },
        },
      } as unknown as RuntimeConfig;
      const { workspaces, skipped } = selectTypecheckWorkspaces(runtime);
      expect(workspaces).toEqual([
        { key: "wiki", label: "plugins/wiki", dir: pluginDir },
        { key: "wiki", label: "plugins/wiki/ui", dir: pluginDir, ui: true },
      ]);
      expect(skipped.map(formatTypecheckSkip)).toEqual([
        "host (no authored local target)",
        "ui (no authored local target)",
        "api (no authored local target)",
        "plugins/remote1 (no authored local target)",
      ]);
    } finally {
      rmSync(pluginDir, { recursive: true, force: true });
    }
  });
});

describe("bos typecheck zero-checked semantics (#1336)", () => {
  it("fails loud when every candidate workspace is skipped", async () => {
    writeAllRemoteConfig();
    const result = (await typecheckHandler()({ context: {} }, { packages: "all" })) as {
      status: string;
      checked: string[];
      skipped: string[];
      results: unknown[];
      error?: string;
    };
    expect(result.status).toBe("error");
    expect(result.checked).toEqual([]);
    expect(result.results).toEqual([]);
    expect(result.skipped).toEqual([
      "host (no authored local target)",
      "ui (no authored local target)",
      "api (no authored local target)",
    ]);
    expect(result.error).toContain("No workspace was typechecked");
    expect(result.error).toContain("ui (no authored local target)");
    expect(result.error).toContain("check the authored ui:/plugins.<id> entries");
  });

  it("succeeds with skip reasons carried on a mixed checked/skipped selection", async () => {
    writeLocalUiConfig('node -e "process.exit(0)"');
    const result = (await typecheckHandler()({ context: {} }, { packages: "all" })) as {
      status: string;
      checked: string[];
      skipped: string[];
      results: Array<{ workspace: string; passed: boolean; error?: string }>;
    };
    expect(result.status).toBe("success");
    expect(result.checked).toEqual(["ui"]);
    expect(result.skipped).toEqual([
      "host (no authored local target)",
      "api (no authored local target)",
    ]);
    expect(result.results).toEqual([{ workspace: "ui", passed: true, error: undefined }]);
  });

  it("keeps the failing-workspace path unchanged — passed false, still success status", async () => {
    writeLocalUiConfig('node -e "process.exit(1)"');
    const result = (await typecheckHandler()({ context: {} }, { packages: "all" })) as {
      status: string;
      checked: string[];
      results: Array<{ workspace: string; passed: boolean; error?: string }>;
    };
    expect(result.status).toBe("success");
    expect(result.checked).toEqual(["ui"]);
    expect(result.results[0]?.workspace).toBe("ui");
    expect(result.results[0]?.passed).toBe(false);
    expect(result.results[0]?.error).toContain("exit code");
  });
});
