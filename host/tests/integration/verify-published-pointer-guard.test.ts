import { Effect } from "effect";
import { beforeAll, describe, expect, it, vi } from "vitest";

// Simulate the pre-fix derive: the coordinator called buildRuntimeConfigEffect
// without plugin resolution, so the derived config dropped every plugin ui.
// With the mocked resolver returning nothing, the derive pipeline must refuse
// the generation instead of adopting it green.
const { buildRuntimePluginsForConfigMock } = vi.hoisted(() => ({
  buildRuntimePluginsForConfigMock: vi.fn<() => Promise<Record<string, never> | undefined>>(),
}));

vi.mock("everything-dev/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("everything-dev/config")>();
  return {
    ...actual,
    buildRuntimePluginsForConfig: (...args: unknown[]) =>
      (buildRuntimePluginsForConfigMock as unknown as (...a: unknown[]) => Promise<unknown>)(
        ...args,
      ),
  };
});

import { verifyPublishedPointer } from "../../src/services/snapshot-coordinator";
import { fixtureFetch, publishedPointerFixture } from "../helpers/published-pointer-fixture";

describe("verifyPublishedPointer — the surface guard inside the derive pipeline", () => {
  beforeAll(() => {
    vi.stubGlobal("fetch", fixtureFetch());
  });

  it("refuses a derive that dropped a declared plugin ui instead of adopting it", async () => {
    buildRuntimePluginsForConfigMock.mockResolvedValue(undefined);

    const exit = await Effect.runPromiseExit(
      verifyPublishedPointer({ publishedConfig: publishedPointerFixture, baseDir: "/nonexistent" }),
    );

    expect(exit._tag).toBe("Failure");
    const rendered = JSON.stringify(exit);
    expect(rendered).toContain("drops composed ui surfaces");
    expect(rendered).toContain("plugins.docs.ui");
  });
});
