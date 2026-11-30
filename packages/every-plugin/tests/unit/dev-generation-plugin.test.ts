import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DevGenerationPlugin } from "../../src/build/rspack/dev-generation-plugin";
import { DEV_GENERATION_FILENAME, parseDevGeneration } from "../../src/dev/generation";

type Tap = (arg: unknown) => void;

const makeHarness = () => {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), "dev-generation-"));
  let watchRun: Tap | undefined;
  let done: Tap | undefined;
  const compiler = {
    options: { output: { path: distDir }, context: distDir },
    hooks: {
      watchRun: {
        tap: (_name: string, cb: Tap) => {
          watchRun = cb;
        },
      },
      done: {
        tap: (_name: string, cb: Tap) => {
          done = cb;
        },
      },
    },
  };
  const plugin = new DevGenerationPlugin();
  plugin.apply(compiler as never);
  const marker = (): ReturnType<typeof parseDevGeneration> =>
    parseDevGeneration(
      JSON.parse(fs.readFileSync(path.join(distDir, DEV_GENERATION_FILENAME), "utf8")),
    );
  const finish = (errors: boolean, assets: string[]) =>
    done?.({
      hasErrors: () => errors,
      compilation: {
        getAssets: () =>
          assets.map((name) => ({ name, source: { source: () => `asset:${name}` } })),
      },
    });
  const cleanup = () => fs.rmSync(distDir, { recursive: true, force: true });
  return { plugin, marker, finish, rebuild: () => watchRun?.(undefined), cleanup };
};

describe("DevGenerationPlugin", () => {
  let harness: ReturnType<typeof makeHarness> | undefined;
  afterEach(() => {
    harness?.cleanup();
    harness = undefined;
  });

  it("marks building at apply time and ready after a successful build", () => {
    harness = makeHarness();
    expect(harness.marker()).toEqual({
      status: "building",
      fingerprint: null,
      builtAt: null,
    });

    harness.finish(false, ["remoteEntry.js"]);
    const ready = harness.marker();
    expect(ready?.status).toBe("ready");
    expect(ready?.fingerprint).toMatch(/^[a-f0-9]{32}$/);
    expect(ready?.builtAt).toBeTruthy();
  });

  it("flips back to building while a rebuild is in flight, carrying the served fingerprint", () => {
    harness = makeHarness();
    harness.finish(false, ["remoteEntry.js"]);
    const ready = harness.marker();
    expect(ready?.status).toBe("ready");

    harness.rebuild();
    expect(harness.marker()).toEqual({
      status: "building",
      fingerprint: ready?.fingerprint ?? null,
      builtAt: ready?.builtAt ?? null,
    });
  });

  it("keeps the served generation ready when a rebuild fails", () => {
    harness = makeHarness();
    harness.finish(false, ["remoteEntry.js"]);
    const ready = harness.marker();

    harness.rebuild();
    harness.finish(true, ["remoteEntry.js"]);
    expect(harness.marker()).toEqual(ready);
  });

  it("stays building when the first build fails — nothing is servable", () => {
    harness = makeHarness();
    harness.finish(true, []);
    expect(harness.marker()).toEqual({
      status: "building",
      fingerprint: null,
      builtAt: null,
    });
  });

  it("changes the fingerprint when the served content changes", () => {
    harness = makeHarness();
    harness.finish(false, ["remoteEntry.js"]);
    const first = harness.marker();

    harness.rebuild();
    harness.finish(false, ["remoteEntry.js", "chunk.extra.js"]);
    const second = harness.marker();

    expect(second?.status).toBe("ready");
    expect(second?.fingerprint).not.toEqual(first?.fingerprint);
  });
});
