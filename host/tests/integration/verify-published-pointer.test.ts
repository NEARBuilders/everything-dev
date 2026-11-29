import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyPublishedPointer } from "../../src/services/snapshot-coordinator";
import {
  fixtureFetch,
  fixtureSlotUrls,
  publishedPointerFixture,
} from "../helpers/published-pointer-fixture";

describe("verifyPublishedPointer (the adopt derive pipeline)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("derives plugin ui surfaces from the pointer — the gutted-adopt regression", async () => {
    vi.stubGlobal("fetch", fixtureFetch());

    const { config } = await Effect.runPromise(
      verifyPublishedPointer({ publishedConfig: publishedPointerFixture, baseDir: "/nonexistent" }),
    );

    expect(config.plugins?.docs?.url).toBe(fixtureSlotUrls.docs.replace(/\/$/, ""));
    expect(config.plugins?.docs?.ui?.url).toBe(fixtureSlotUrls.docsUi.replace(/\/$/, ""));
    expect(config.plugins?.docs?.ui?.name).toBe(fixtureSlotUrls.docsName);
    expect(config.auth?.ui?.url).toBe(fixtureSlotUrls.authUi.replace(/\/$/, ""));
    expect(config.ui.url).toBe(fixtureSlotUrls.ui.replace(/\/$/, ""));
  });
});
