import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type AdoptObservation,
  type AdoptState,
  advanceAdopt,
  type BackendDistSample,
  createBackendDistSampler,
  distDigestOf,
  initialAdoptState,
  readDevBuildSignal,
} from "../../src/services/dev/adopt";

const sample = (digest: string, mtimeMs = 100): BackendDistSample => ({
  digest,
  newestMtimeMs: mtimeMs,
  files: new Map(),
});

const observation = (key: string, dist: BackendDistSample | null): AdoptObservation => ({
  key,
  sample: dist,
});

const advance = (
  state: AdoptState,
  observations: AdoptObservation[],
  now: number,
  settleMs = 1_000,
) => advanceAdopt(state, { now, settleMs, observations });

const step = (state: AdoptState, key: string, content: string, now: number) => {
  const next = advance(state, [observation(key, sample(content))], now);
  return { state: next.state, moves: next.moves };
};

describe("advanceAdopt (the file-watcher state machine)", () => {
  it("the first observation records the boot generation — no move", () => {
    const { state, moves } = step(initialAdoptState, "plugin:votes", "gen-a", 0);
    expect(moves).toEqual([]);
    expect(state.served.get("plugin:votes")?.content).toBe("gen-a");
    expect(state.served.get("plugin:votes")?.generation).toBe(0);
  });

  it("a new content settles into one move after the settle window", () => {
    let state = initialAdoptState;
    let result = step(state, "plugin:votes", "gen-a", 0);
    state = result.state;

    result = step(state, "plugin:votes", "gen-b", 100);
    expect(result.moves).toEqual([]);
    state = result.state;

    result = step(state, "plugin:votes", "gen-b", 900);
    expect(result.moves).toEqual([]);
    state = result.state;

    result = step(state, "plugin:votes", "gen-b", 1_100);
    expect(result.moves).toEqual([{ key: "plugin:votes", content: "gen-b", generation: 1 }]);
  });

  it("content changing mid-settle restarts the settle clock", () => {
    let state = step(initialAdoptState, "plugin:votes", "gen-a", 0).state;

    let result = step(state, "plugin:votes", "gen-b", 100);
    state = result.state;
    result = step(state, "plugin:votes", "gen-c", 1_100);
    expect(result.moves).toEqual([]);
    state = result.state;

    result = step(state, "plugin:votes", "gen-c", 1_200);
    expect(result.moves).toEqual([]);
  });

  it("a revert to the served content clears the pending move", () => {
    let state = step(initialAdoptState, "plugin:votes", "gen-a", 0).state;
    state = step(state, "plugin:votes", "gen-b", 100).state;
    const result = step(state, "plugin:votes", "gen-a", 1_200);
    expect(result.moves).toEqual([]);
  });

  it("the same generation observed again is idempotent — no move, no loop", () => {
    let state = step(initialAdoptState, "plugin:votes", "gen-a", 0).state;
    state = step(state, "plugin:votes", "gen-b", 0).state;
    const moved = step(state, "plugin:votes", "gen-b", 2_000);
    expect(moved.moves).toEqual([{ key: "plugin:votes", content: "gen-b", generation: 1 }]);

    const settled = step(moved.state, "plugin:votes", "gen-b", 3_000);
    expect(settled.moves).toEqual([]);
    const again = step(settled.state, "plugin:votes", "gen-b", 9_000);
    expect(again.moves).toEqual([]);
  });

  it("a missing dist clears pending — nothing adopts a half-written build", () => {
    let state = step(initialAdoptState, "plugin:votes", "gen-a", 0).state;
    state = step(state, "plugin:votes", "gen-b", 100).state;

    const wiped = advance(state, [observation("plugin:votes", null)], 2_000);
    expect(wiped.moves).toEqual([]);
    expect(wiped.state.pending.has("plugin:votes")).toBe(false);
    expect(wiped.state.served.get("plugin:votes")?.content).toBe("gen-a");

    const back = advance(wiped.state, [observation("plugin:votes", sample("gen-b"))], 2_100);
    expect(back.moves).toEqual([]);
  });

  it("a failed adopt re-owes the move — the served entry stays until the adopter commits", () => {
    let state = step(initialAdoptState, "plugin:votes", "gen-a", 0).state;
    state = step(state, "plugin:votes", "gen-b", 100).state;
    const moved = step(state, "plugin:votes", "gen-b", 2_000);
    state = moved.state;
    expect(moved.moves.length).toBe(1);

    // The adopter rolled the served entry back after a failed reload: the
    // settle window re-arms before the same move re-owes.
    const rolledBack: AdoptState = {
      ...state,
      served: new Map([
        ["plugin:votes", { content: "gen-a", sample: sample("gen-a"), generation: 0 }],
      ]),
    };
    let retry = step(rolledBack, "plugin:votes", "gen-b", 4_000);
    expect(retry.moves).toEqual([]);
    retry = step(retry.state, "plugin:votes", "gen-b", 5_100);
    expect(retry.moves).toEqual([{ key: "plugin:votes", content: "gen-b", generation: 1 }]);
  });

  it("units adopt independently", () => {
    let state = initialAdoptState;
    let result = advance(
      state,
      [observation("plugin:votes", sample("a")), observation("plugin:registry", sample("x"))],
      0,
    );
    state = result.state;

    result = advance(
      state,
      [observation("plugin:votes", sample("b")), observation("plugin:registry", sample("x"))],
      100,
    );
    state = result.state;

    result = advance(
      state,
      [observation("plugin:votes", sample("b")), observation("plugin:registry", sample("y"))],
      2_000,
    );
    state = result.state;
    expect(result.moves).toEqual([{ key: "plugin:votes", content: "b", generation: 1 }]);

    result = advance(
      state,
      [observation("plugin:votes", sample("b")), observation("plugin:registry", sample("y"))],
      3_000,
    );
    expect(result.moves).toEqual([{ key: "plugin:registry", content: "y", generation: 1 }]);
  });

  it("only content counts — mtime-only changes are the same generation", () => {
    const state = step(initialAdoptState, "plugin:votes", "gen-a", 0).state;
    const restamped = advance(state, [observation("plugin:votes", sample("gen-a", 9_999))], 2_000);
    expect(restamped.moves).toEqual([]);
    expect(restamped.state.served.get("plugin:votes")?.sample.newestMtimeMs).toBe(9_999);
  });

  it("distDigestOf distinguishes container and manifest content", () => {
    expect(distDigestOf(sample("digest-a"))).toBe("digest-a");
    expect(distDigestOf(sample("digest-b"))).not.toBe(distDigestOf(sample("digest-a")));
    expect(distDigestOf(null)).toBe("missing");
  });

  it("a ready marker adopts immediately — no settle window (#1103)", () => {
    let state = step(initialAdoptState, "plugin:votes", "gen-a", 0).state;
    const ready = (digest: string): AdoptObservation => ({
      key: "plugin:votes",
      sample: sample(digest),
      buildReady: true,
    });

    const result = advance(state, [ready("gen-b")], 100);
    expect(result.moves).toEqual([{ key: "plugin:votes", content: "gen-b", generation: 1 }]);
    state = result.state;

    const again = advance(state, [ready("gen-b")], 200);
    expect(again.moves).toEqual([]);
  });

  it("a building marker never adopts and clears pending — the ready flip re-arms (#1103)", () => {
    let state = step(initialAdoptState, "plugin:votes", "gen-a", 0).state;
    const building = (digest: string): AdoptObservation => ({
      key: "plugin:votes",
      sample: sample(digest),
      buildReady: false,
    });
    const ready = (digest: string): AdoptObservation => ({
      key: "plugin:votes",
      sample: sample(digest),
      buildReady: true,
    });

    let result = advance(state, [building("mid-rebuild")], 100);
    expect(result.moves).toEqual([]);
    state = result.state;

    result = advance(state, [building("mid-rebuild")], 5_000);
    expect(result.moves).toEqual([]);
    state = result.state;

    result = advance(state, [ready("gen-b")], 5_100);
    expect(result.moves).toEqual([{ key: "plugin:votes", content: "gen-b", generation: 1 }]);
  });

  it("slots without a marker keep the settle heuristic — mixed sets stay independent (#1103)", () => {
    let state = advance(
      initialAdoptState,
      [
        { key: "plugin:votes", sample: sample("gen-a") },
        { key: "api", sample: sample("api-a") },
      ],
      0,
    ).state;

    const result = advance(
      state,
      [
        { key: "plugin:votes", sample: sample("gen-b"), buildReady: true },
        { key: "api", sample: sample("api-b") },
      ],
      100,
      1_000,
    );
    expect(result.moves).toEqual([{ key: "plugin:votes", content: "gen-b", generation: 1 }]);
    state = result.state;

    const settled = advance(state, [{ key: "api", sample: sample("api-b") }], 1_200, 1_000);
    expect(settled.moves).toEqual([{ key: "api", content: "api-b", generation: 1 }]);
  });
});

describe("createBackendDistSampler", () => {
  const workspace = mkdtempSync(join(tmpdir(), "dev-adopt-sampler-"));
  const distDir = join(workspace, "dist");

  beforeAll(() => {
    // The sampler reads a BUILT dist — materialize the minimal fake one at
    // runtime; dist/ is gitignored so a fixture dist would never survive a
    // cold checkout.
    mkdirSync(distDir, { recursive: true });
    writeFileSync(join(distDir, "remoteEntry.js"), 'console.log("sampler fixture");');
    writeFileSync(
      join(distDir, "mf-manifest.json"),
      JSON.stringify({ metaData: { name: "sampler-fixture" } }),
    );
  });

  afterAll(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  it("reads the built container and manifest of a workspace dist", async () => {
    const sampler = createBackendDistSampler(workspace);
    const first = await sampler();
    expect(first).not.toBeNull();
    const second = await sampler();
    expect(second).toEqual(first);
  });

  it("a changed container moves the digest", async () => {
    const sampler = createBackendDistSampler(workspace);
    const before = await sampler();
    writeFileSync(join(distDir, "remoteEntry.js"), 'console.log("sampler churned");');
    const after = await sampler();
    expect(after).not.toBeNull();
    expect(after!.digest).not.toBe(before!.digest);
  });

  it("returns null for a workspace with no built container", async () => {
    const empty = mkdtempSync(join(tmpdir(), "dev-adopt-sampler-empty-"));
    try {
      const sampler = createBackendDistSampler(empty);
      expect(await sampler()).toBeNull();
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe("readDevBuildSignal (#1103)", () => {
  const workspace = mkdtempSync(join(tmpdir(), "dev-adopt-marker-"));
  const distDir = join(workspace, "dist");

  afterAll(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  it("reads the marker status the watch builder writes", async () => {
    mkdirSync(distDir, { recursive: true });
    writeFileSync(
      join(distDir, "dev-generation.json"),
      JSON.stringify({ status: "ready", digest: "f1", builtAt: "2026-11-30T00:00:00Z" }),
    );
    expect(await readDevBuildSignal(workspace)).toBe("ready");
    writeFileSync(
      join(distDir, "dev-generation.json"),
      JSON.stringify({ status: "building", digest: "f1", builtAt: null }),
    );
    expect(await readDevBuildSignal(workspace)).toBe("building");
  });

  it("reads null when the builder publishes no marker or a malformed one", async () => {
    const bare = mkdtempSync(join(tmpdir(), "dev-adopt-marker-bare-"));
    const malformed = mkdtempSync(join(tmpdir(), "dev-adopt-marker-bad-"));
    try {
      expect(await readDevBuildSignal(bare)).toBeNull();
      mkdirSync(join(malformed, "dist"), { recursive: true });
      writeFileSync(join(malformed, "dist", "dev-generation.json"), "not json");
      expect(await readDevBuildSignal(malformed)).toBeNull();
    } finally {
      rmSync(bare, { recursive: true, force: true });
      rmSync(malformed, { recursive: true, force: true });
    }
  });
});
