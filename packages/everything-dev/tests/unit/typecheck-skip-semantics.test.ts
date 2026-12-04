import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BosBuilder } from "../../src/handlers/shared";

vi.mock("../../src/services/codegen/api-contract", () => ({
  syncApiContractBridge: async () => ({ bridgePath: "ui/src/lib/api-types.gen.ts", status: [] }),
}));

const { registerUpgrade } = await import("../../src/handlers/upgrade");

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
  const effectHandler =
    (fn: (opts: unknown, input: unknown) => Generator) => (opts: unknown, input: unknown) =>
      Effect.runPromise(
        Effect.gen(() => fn(opts, input)) as Effect.Effect<unknown, unknown, never>,
      );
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

describe("bos typecheck workspace selection (#1336)", () => {
  it("currently reports success when every candidate workspace is skipped (bug pin)", async () => {
    writeAllRemoteConfig();
    const result = (await typecheckHandler()({ context: {} }, { packages: "all" })) as {
      status: string;
      checked: string[];
      skipped: string[];
      results: unknown[];
    };
    expect(result.status).toBe("success");
    expect(result.checked).toEqual([]);
    expect(result.skipped).toEqual(["host", "ui", "api"]);
    expect(result.results).toEqual([]);
  });
});
