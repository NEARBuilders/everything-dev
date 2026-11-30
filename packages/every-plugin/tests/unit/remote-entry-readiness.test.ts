import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadRemoteWithRetry,
  purgeRemoteEntryCache,
  waitForRemoteEntryReady,
} from "../../src/remote-entry";

const globalLoadingKey = (remoteUrl: string) => `everything-dev_demo:${remoteUrl}`;

const ENTRY_URL = "http://localhost:4110/remoteEntry.js";
const MARKER_URL = "http://localhost:4110/dev-generation.json";

const readyMarker = () => ({
  ok: true,
  text: async () =>
    JSON.stringify({
      status: "ready",
      fingerprint: "f".repeat(32),
      builtAt: "2026-01-01T00:00:00.000Z",
    }),
});
const buildingMarker = () => ({
  ok: true,
  text: async () => JSON.stringify({ status: "building", fingerprint: null, builtAt: null }),
});
const missingMarker = () => ({ ok: false, status: 404, text: async () => "Not Found" });
const servedEntry = () => ({ ok: true, text: async () => "var remoteEntry = 1;" });
const absentEntry = () => ({ ok: false, status: 404, text: async () => "Not Found" });

const fetchRouted = (routes: Record<string, () => unknown>) =>
  vi.fn(async (url: string | URL | Request) => {
    const href = typeof url === "string" ? url : url.toString();
    const route = routes[href];
    if (!route) throw new Error(`unexpected fetch: ${href}`);
    return route();
  });

afterEach(() => {
  delete (globalThis as Record<string, unknown>).__GLOBAL_LOADING_REMOTE_ENTRY__;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("purgeRemoteEntryCache", () => {
  it("deletes only the failed remote's keys", async () => {
    const url = "http://localhost:4112/remoteEntry.js";
    const other = "http://localhost:4114/remoteEntry.js";
    const poisoned = Promise.reject(new Error("poisoned"));
    poisoned.catch(() => {});
    const globalLoading = {
      [globalLoadingKey(url)]: poisoned,
      [globalLoadingKey(other)]: Promise.resolve({}),
    };
    (globalThis as Record<string, unknown>).__GLOBAL_LOADING_REMOTE_ENTRY__ = globalLoading;

    purgeRemoteEntryCache(url);

    expect(globalLoading[globalLoadingKey(url)]).toBeUndefined();
    expect(globalLoading[globalLoadingKey(other)]).toBeDefined();
  });

  it("no-ops when the global cache is absent", () => {
    expect(() => purgeRemoteEntryCache("http://localhost:4110/remoteEntry.js")).not.toThrow();
  });
});

describe("waitForRemoteEntryReady", () => {
  it("returns once the marker reports a completed build — no entry probing", async () => {
    const fetchMock = fetchRouted({
      [MARKER_URL]: readyMarker,
      [ENTRY_URL]: servedEntry,
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(waitForRemoteEntryReady("demo", ENTRY_URL)).resolves.toBeUndefined();
    const hrefs = fetchMock.mock.calls.map(([url]) => String(url));
    expect(hrefs).toEqual([MARKER_URL]);
  });

  it("keeps waiting while the marker reports building, then releases without entry polling", async () => {
    let markerPolls = 0;
    const fetchMock = fetchRouted({
      [MARKER_URL]: () => {
        markerPolls += 1;
        return markerPolls < 3 ? buildingMarker() : readyMarker();
      },
      [ENTRY_URL]: servedEntry,
    });
    vi.stubGlobal("fetch", fetchMock);

    await waitForRemoteEntryReady("demo", ENTRY_URL);
    expect(markerPolls).toBe(3);
    const entryFetches = fetchMock.mock.calls.filter(([url]) => String(url) === ENTRY_URL);
    expect(entryFetches).toHaveLength(0);
  });

  it("falls back to polling the entry when no marker is served", async () => {
    let entryPolls = 0;
    const fetchMock = fetchRouted({
      [MARKER_URL]: missingMarker,
      [ENTRY_URL]: () => {
        entryPolls += 1;
        return entryPolls < 2 ? absentEntry() : servedEntry();
      },
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(waitForRemoteEntryReady("demo", ENTRY_URL)).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[0]).toEqual([MARKER_URL]);
    expect(entryPolls).toBe(2);
  });

  it("falls back to polling the entry when the marker body is not a marker document", async () => {
    const fetchMock = fetchRouted({
      [MARKER_URL]: () => ({ ok: true, text: async () => "var remoteEntry = 1;" }),
      [ENTRY_URL]: servedEntry,
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(waitForRemoteEntryReady("demo", ENTRY_URL)).resolves.toBeUndefined();
    const hrefs = fetchMock.mock.calls.map(([url]) => String(url));
    expect(hrefs).toEqual([MARKER_URL, ENTRY_URL]);
  });

  it("never probes a marker for hashed production entries", async () => {
    const hashed = "https://cdn.test/remoteEntry.8f3a1b2c.js";
    const fetchMock = fetchRouted({ [hashed]: servedEntry });
    vi.stubGlobal("fetch", fetchMock);

    await expect(waitForRemoteEntryReady("demo", hashed)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(hashed);
  });

  it("throws when the marker never leaves building", async () => {
    const fetchMock = fetchRouted({
      [MARKER_URL]: buildingMarker,
      [ENTRY_URL]: absentEntry,
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(waitForRemoteEntryReady("demo", ENTRY_URL, 50)).rejects.toThrow(
      "never became ready",
    );
    expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
  });

  it("throws when the entry never serves without a marker", async () => {
    const fetchMock = fetchRouted({
      [MARKER_URL]: missingMarker,
      [ENTRY_URL]: absentEntry,
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(waitForRemoteEntryReady("demo", ENTRY_URL, 50)).rejects.toThrow(
      "never became ready",
    );
  });
});

describe("loadRemoteWithRetry (marker integration)", () => {
  it("waits for the marker, then loads exactly once — no blind entry polling", async () => {
    const fetchMock = fetchRouted({
      [MARKER_URL]: readyMarker,
      [ENTRY_URL]: servedEntry,
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    const load = vi.fn(() => Promise.resolve("loaded"));

    const result = await Effect.runPromise(
      loadRemoteWithRetry({ label: "demo", remoteUrl: ENTRY_URL, load }),
    );

    expect(result).toBe("loaded");
    expect(load).toHaveBeenCalledTimes(1);
    const entryFetches = fetchMock.mock.calls.filter(([url]) => String(url) === ENTRY_URL);
    expect(entryFetches).toHaveLength(0);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(MARKER_URL);
  });
});
