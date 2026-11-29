import { describe, expect, it, vi } from "vitest";
import {
  evaluateRotationSample,
  type RuntimeStateSample,
  sampleRuntimeState,
  waitForPromotion,
} from "../../src/services/deploy/promote-probe";

const EXPECTED = "ptr-digest-train";
const NOW = 1_000_000;

const sample = (overrides: Partial<RuntimeStateSample> = {}): RuntimeStateSample => ({
  reachable: true,
  status: "ready",
  pointerDigest: EXPECTED,
  processStartAt: NOW - 30_000,
  sampledAt: NOW,
  ...overrides,
});

const fetchJsonStub = (bodies: Record<string, unknown>) => {
  return vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    const body = bodies[path];
    if (body === undefined) return new Response("nope", { status: 404 });
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof fetch;
};

describe("evaluateRotationSample", () => {
  it("rejects an unreachable runtime", () => {
    const verdict = evaluateRotationSample({
      before: sample(),
      after: sample({ reachable: false, error: "version endpoint unreachable" }),
      expectedPointerDigest: EXPECTED,
    });
    expect(verdict.verified).toBe(false);
  });

  it("rejects a runtime that has not adopted the train's pointer", () => {
    const verdict = evaluateRotationSample({
      before: sample(),
      after: sample({ pointerDigest: "ptr-digest-old" }),
      expectedPointerDigest: EXPECTED,
    });
    expect(verdict.verified).toBe(false);
    expect(verdict.reason).toContain("has not adopted");
  });

  it("rejects a non-ready runtime", () => {
    const verdict = evaluateRotationSample({
      before: sample(),
      after: sample({ status: "degraded" }),
      expectedPointerDigest: EXPECTED,
    });
    expect(verdict.verified).toBe(false);
  });

  it("rejects the trap: the old process hot-adopting the same pointer", () => {
    const before = sample({ processStartAt: NOW - 5 * 24 * 3600_000 });
    const verdict = evaluateRotationSample({
      before,
      after: sample({ processStartAt: before.processStartAt }),
      expectedPointerDigest: EXPECTED,
    });
    expect(verdict.verified).toBe(false);
    expect(verdict.reason).toContain("rotation did not happen");
  });

  it("verifies a fresh process serving the train's pointer", () => {
    const before = sample({ processStartAt: NOW - 5 * 24 * 3600_000 });
    const verdict = evaluateRotationSample({
      before,
      after: sample(),
      expectedPointerDigest: EXPECTED,
    });
    expect(verdict.verified).toBe(true);
  });

  it("without a baseline (pre-probe unreachable), accepts a process started inside the window", () => {
    const before = sample({ reachable: false, sampledAt: NOW - 60_000, error: "down" });
    const verdict = evaluateRotationSample({
      before,
      after: sample({ processStartAt: NOW - 10_000 }),
      expectedPointerDigest: EXPECTED,
    });
    expect(verdict.verified).toBe(true);
  });

  it("without a baseline, rejects a process that predates the window", () => {
    const before = sample({ reachable: false, sampledAt: NOW - 60_000, error: "down" });
    const verdict = evaluateRotationSample({
      before,
      after: sample({ processStartAt: NOW - 24 * 3600_000 }),
      expectedPointerDigest: EXPECTED,
    });
    expect(verdict.verified).toBe(false);
  });

  it("rejects a runtime that reports no uptime (cannot confirm freshness)", () => {
    const verdict = evaluateRotationSample({
      before: sample(),
      after: sample({ processStartAt: undefined }),
      expectedPointerDigest: EXPECTED,
    });
    expect(verdict.verified).toBe(false);
  });
});

describe("sampleRuntimeState", () => {
  it("maps the version and health payloads onto one sample", async () => {
    const sampleAt = await sampleRuntimeState("https://a.test/", {
      fetchImpl: fetchJsonStub({
        "/.well-known/version": { pointerDigest: "p1", deploymentDigest: "d1" },
        "/health": { status: "ready", uptime: 42 },
      }),
      now: () => NOW,
    });
    expect(sampleAt.reachable).toBe(true);
    expect(sampleAt.pointerDigest).toBe("p1");
    expect(sampleAt.deploymentDigest).toBe("d1");
    expect(sampleAt.status).toBe("ready");
    expect(sampleAt.processStartAt).toBe(NOW - 42_000);
  });

  it("is unreachable when the version endpoint fails", async () => {
    const sampleAt = await sampleRuntimeState("https://a.test/", {
      fetchImpl: fetchJsonStub({}),
      now: () => NOW,
    });
    expect(sampleAt.reachable).toBe(false);
    expect(sampleAt.error).toBeDefined();
  });
});

describe("waitForPromotion", () => {
  it("verifies once `consecutive` same-process fresh samples agree", async () => {
    const before = sample({ processStartAt: NOW - 5 * 24 * 3600_000 });
    let index = 0;
    const observed = [
      sample({ sampledAt: NOW + 1000 }),
      sample({ sampledAt: NOW + 2000 }),
      sample({ sampledAt: NOW + 3000 }),
    ];
    const result = await waitForPromotion({
      baseUrl: "https://a.test/",
      expectedPointerDigest: EXPECTED,
      before,
      consecutive: 3,
      budgetMs: 60_000,
      intervalMs: 1,
      deps: {
        sleep: async () => {},
        now: () => NOW + index * 1000,
        sample: async () => observed[Math.min(index++, observed.length - 1)],
      },
    });
    expect(result.verified).toBe(true);
    expect(result.samples).toBe(3);
  });

  it("accepts uptime quantization: jitter within the tolerance is the same process", async () => {
    const before = sample({ processStartAt: NOW - 5 * 24 * 3600_000 });
    const verdict = evaluateRotationSample({
      before,
      after: sample({ processStartAt: (before.processStartAt ?? 0) + 900 }),
      expectedPointerDigest: EXPECTED,
    });
    expect(verdict.verified).toBe(false);
  });

  it("resets the streak when samples come from different processes (round-robin origins)", async () => {
    const before = sample({ processStartAt: NOW - 5 * 24 * 3600_000 });
    let index = 0;
    const starts = [NOW - 60_000, NOW - 120_000, NOW - 180_000, NOW - 240_000, NOW - 300_000];
    const result = await waitForPromotion({
      baseUrl: "https://a.test/",
      expectedPointerDigest: EXPECTED,
      before,
      consecutive: 3,
      budgetMs: 10_000,
      intervalMs: 1,
      deps: {
        sleep: async () => {},
        now: () => NOW + index * 1000,
        sample: async () => {
          index += 1;
          return sample({ processStartAt: starts[(index - 1) % starts.length] });
        },
      },
    });
    expect(result.verified).toBe(false);
    expect(result.reason).toContain("waiting for a stable rotation");
  });

  it("expires the budget naming the trap when an old process keeps serving", async () => {
    const before = sample({ processStartAt: NOW - 5 * 24 * 3600_000 });
    let index = 0;
    const result = await waitForPromotion({
      baseUrl: "https://a.test/",
      expectedPointerDigest: EXPECTED,
      before,
      budgetMs: 5_000,
      intervalMs: 1,
      deps: {
        sleep: async () => {},
        now: () => {
          index += 1000;
          return NOW + index;
        },
        sample: async () =>
          sample({
            processStartAt: before.processStartAt,
            sampledAt: NOW + index * 1000,
          }),
      },
    });
    expect(result.verified).toBe(false);
    expect(result.reason).toContain("rotation did not happen");
    expect(result.samples).toBeGreaterThan(0);
  });

  it("verifies through a transient unreachable window and recovers", async () => {
    const before = sample({ processStartAt: NOW - 5 * 24 * 3600_000 });
    let index = 0;
    const observed = [
      sample({ reachable: false, error: "version endpoint unreachable" }),
      sample(),
      sample(),
    ];
    const result = await waitForPromotion({
      baseUrl: "https://a.test/",
      expectedPointerDigest: EXPECTED,
      before,
      consecutive: 2,
      budgetMs: 60_000,
      intervalMs: 1,
      deps: {
        sleep: async () => {},
        now: () => NOW + index * 1000,
        sample: async () => observed[Math.min(index++, observed.length - 1)],
      },
    });
    expect(result.verified).toBe(true);
  });
});
