import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeBootMetrics } from "../../src/boot-metrics";

describe("writeBootMetrics", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writes .bos/boot-metrics.json under the config dir", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bos-boot-metrics-"));
    tempDirs.push(dir);

    await writeBootMetrics(dir, {
      mode: "development",
      startedAt: "2026-11-30T00:00:00.000Z",
      ssr: true,
      totalToReadyMs: 1234,
      phases: [{ name: "services", durationMs: 900 }],
      services: [
        {
          name: "api",
          source: "local",
          startingMs: 10,
          readyMs: 500,
          status: "ready",
        },
        {
          name: "host",
          source: "remote",
          startingMs: 600,
          readyMs: null,
          status: "error",
        },
      ],
    });

    const path = join(dir, ".bos", "boot-metrics.json");
    expect(existsSync(path)).toBe(true);
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    expect(parsed).toMatchObject({
      mode: "development",
      startedAt: "2026-11-30T00:00:00.000Z",
      ssr: true,
      totalToReadyMs: 1234,
      phases: [{ name: "services", durationMs: 900 }],
      services: [
        { name: "api", source: "local", startingMs: 10, readyMs: 500, status: "ready" },
        { name: "host", source: "remote", startingMs: 600, readyMs: null, status: "error" },
      ],
    });
  });

  it("creates a missing .bos directory", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bos-boot-metrics-"));
    tempDirs.push(dir);

    await writeBootMetrics(dir, {
      mode: "production",
      startedAt: "2026-11-30T00:00:00.000Z",
      ssr: false,
      totalToReadyMs: 5,
      phases: [],
      services: [],
    });

    expect(existsSync(join(dir, ".bos", "boot-metrics.json"))).toBe(true);
  });
});
