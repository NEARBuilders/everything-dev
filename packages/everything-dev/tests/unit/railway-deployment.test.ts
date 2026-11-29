import { describe, expect, it, vi } from "vitest";
import {
  parseRailwayDeployments,
  selectTriggeredDeployment,
  verdictFor,
  waitForRailwayDeployment,
} from "../../src/services/deploy/railway-deployment";

const T0 = Date.parse("2026-11-29T16:25:00.000Z");
const at = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();
const deployment = (id: string, status: string, createdAt: string) => ({
  id,
  status,
  createdAt,
  createdMs: Date.parse(createdAt),
});
const listing = (...rows: Array<ReturnType<typeof deployment>>) => ({
  stdout: JSON.stringify(rows),
  stderr: "",
  exitCode: 0,
});

describe("parseRailwayDeployments", () => {
  it("reads the CLI's JSON shape: id, status, createdAt, meta", () => {
    const rows = parseRailwayDeployments(
      JSON.stringify([
        { id: "d2", status: "DEPLOYING", createdAt: at(2_000), meta: null },
        { id: "d1", status: "success", createdAt: at(-3_600_000), meta: { commit: "abc" } },
      ]),
    );
    expect(rows).toEqual([
      { id: "d2", status: "DEPLOYING", createdAt: at(2_000), createdMs: T0 + 2_000, meta: null },
      {
        id: "d1",
        status: "SUCCESS",
        createdAt: at(-3_600_000),
        createdMs: T0 - 3_600_000,
        meta: { commit: "abc" },
      },
    ]);
  });

  it("skips rows without a parseable id, status or createdAt", () => {
    const rows = parseRailwayDeployments(
      JSON.stringify([
        { id: "d2", status: "SUCCESS" },
        { id: 7, status: "SUCCESS", createdAt: at(0) },
        { id: "d3", status: "SUCCESS", createdAt: "yesterday" },
        "noise",
      ]),
    );
    expect(rows).toEqual([]);
  });

  it("accepts Railway's nanosecond timestamps", () => {
    const rows = parseRailwayDeployments(
      JSON.stringify([
        { id: "d9", status: "SUCCESS", createdAt: "2026-11-29T16:25:02.123456789Z" },
      ]),
    );
    expect(rows?.[0]?.createdMs).toBe(Date.parse("2026-11-29T16:25:02.123Z"));
  });

  it("returns undefined for output that is not a JSON array", () => {
    expect(
      parseRailwayDeployments("Unauthorized. Please login with `railway login`"),
    ).toBeUndefined();
    expect(parseRailwayDeployments(JSON.stringify({ id: "d1" }))).toBeUndefined();
  });
});

describe("selectTriggeredDeployment", () => {
  const previous = deployment("d1", "SUCCESS", at(-3_600_000));
  const triggered = deployment("d2", "DEPLOYING", at(2_000));

  it("picks the newest deployment created at or after the redeploy", () => {
    expect(selectTriggeredDeployment([previous, triggered], T0)).toEqual(triggered);
    expect(selectTriggeredDeployment([triggered, previous], T0)).toEqual(triggered);
  });

  it("tolerates clock skew between the runner and Railway", () => {
    expect(selectTriggeredDeployment([deployment("d0", "SUCCESS", at(-30_000))], T0)).toBeDefined();
  });

  it("ignores deployments older than the window — the redeploy has not registered yet", () => {
    expect(selectTriggeredDeployment([previous], T0)).toBeUndefined();
    expect(selectTriggeredDeployment([], T0)).toBeUndefined();
  });
});

describe("verdictFor", () => {
  it("maps Railway statuses to the probe's verdicts", () => {
    expect(verdictFor(deployment("a", "SUCCESS", at(0)))).toMatchObject({ status: "success" });
    expect(verdictFor(deployment("a", "FAILED", at(0)))).toMatchObject({ status: "failed" });
    expect(verdictFor(deployment("a", "CRASHED", at(0)))).toMatchObject({ status: "failed" });
    expect(verdictFor(deployment("a", "DEPLOYING", at(0)))).toEqual({ status: "pending" });
    expect(verdictFor(undefined)).toEqual({ status: "pending" });
  });
});

describe("waitForRailwayDeployment", () => {
  const previous = deployment("d1", "SUCCESS", at(-3_600_000));

  it("returns success once the triggered deployment succeeds", async () => {
    let now = T0;
    const runRailway = vi
      .fn()
      .mockResolvedValueOnce(listing(previous))
      .mockResolvedValueOnce(listing(deployment("d2", "DEPLOYING", at(2_000)), previous))
      .mockResolvedValueOnce(listing(deployment("d2", "SUCCESS", at(2_000)), previous));
    const result = await waitForRailwayDeployment({
      service: "app",
      configDir: "/tmp/site",
      notBefore: T0,
      budgetMs: 60_000,
      intervalMs: 5_000,
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
      runRailway: runRailway as unknown as typeof import("../../src/utils/run").run,
    });
    expect(result).toMatchObject({ status: "success", attempts: 3 });
    expect(result.deployment?.id).toBe("d2");
    expect(runRailway).toHaveBeenCalledWith(
      "railway",
      ["deployment", "list", "--service", "app", "--limit", "5", "--json"],
      { cwd: "/tmp/site", capture: true },
    );
  });

  it("returns failed the moment Railway reports a failed deployment", async () => {
    const runRailway = vi
      .fn()
      .mockResolvedValue(listing(deployment("d2", "CRASHED", at(2_000)), previous));
    const result = await waitForRailwayDeployment({
      service: "app",
      configDir: "/tmp/site",
      notBefore: T0,
      budgetMs: 60_000,
      intervalMs: 5_000,
      now: () => T0,
      sleep: async () => {},
      runRailway: runRailway as unknown as typeof import("../../src/utils/run").run,
    });
    expect(result).toMatchObject({ status: "failed", attempts: 1 });
    expect(result.deployment?.status).toBe("CRASHED");
  });

  it("gives up as unknown after repeated read failures instead of throwing", async () => {
    const runRailway = vi.fn().mockResolvedValue({ stdout: "", stderr: "401", exitCode: 1 });
    const result = await waitForRailwayDeployment({
      service: "app",
      configDir: "/tmp/site",
      notBefore: T0,
      budgetMs: 60_000,
      intervalMs: 5_000,
      now: () => T0,
      sleep: async () => {},
      runRailway: runRailway as unknown as typeof import("../../src/utils/run").run,
    });
    expect(result.status).toBe("unknown");
    expect(runRailway).toHaveBeenCalledTimes(3);
  });

  it("returns unknown when the deployment never reaches a terminal status within the budget", async () => {
    let now = T0;
    const runRailway = vi
      .fn()
      .mockResolvedValue(listing(deployment("d2", "DEPLOYING", at(2_000)), previous));
    const result = await waitForRailwayDeployment({
      service: "app",
      configDir: "/tmp/site",
      notBefore: T0,
      budgetMs: 20_000,
      intervalMs: 5_000,
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
      runRailway: runRailway as unknown as typeof import("../../src/utils/run").run,
    });
    expect(result.status).toBe("unknown");
  });
});
