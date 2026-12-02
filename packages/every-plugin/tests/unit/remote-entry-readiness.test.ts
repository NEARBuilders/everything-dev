import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseDevGeneration } from "../../src/dev/generation";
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
      digest: "f".repeat(32),
      builtAt: "2026-01-01T00:00:00.000Z",
    }),
});
const buildingMarker = () => ({
  ok: true,
  text: async () => JSON.stringify({ status: "building", digest: null, builtAt: null }),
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

    await expect(waitForRemoteEntryReady("demo", ENTRY_URL)).resolves.toBe("f".repeat(32));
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

    await expect(waitForRemoteEntryReady("demo", ENTRY_URL)).resolves.toBeNull();
    expect(fetchMock.mock.calls[0]).toEqual([MARKER_URL]);
    expect(entryPolls).toBe(2);
  });

  it("falls back to polling the entry when the marker body is not a marker document", async () => {
    const fetchMock = fetchRouted({
      [MARKER_URL]: () => ({ ok: true, text: async () => "var remoteEntry = 1;" }),
      [ENTRY_URL]: servedEntry,
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(waitForRemoteEntryReady("demo", ENTRY_URL)).resolves.toBeNull();
    const hrefs = fetchMock.mock.calls.map(([url]) => String(url));
    expect(hrefs).toEqual([MARKER_URL, ENTRY_URL]);
  });

  it("keeps polling the marker through transient 5xx — no permanent degrade to entry polling", async () => {
    let markerPolls = 0;
    const fetchMock = fetchRouted({
      [MARKER_URL]: () => {
        markerPolls += 1;
        return markerPolls < 3
          ? { ok: false, status: 500, text: async () => "boom" }
          : readyMarker();
      },
      [ENTRY_URL]: servedEntry,
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(waitForRemoteEntryReady("demo", ENTRY_URL)).resolves.toBe("f".repeat(32));
    expect(markerPolls).toBe(3);
    const entryFetches = fetchMock.mock.calls.filter(([url]) => String(url) === ENTRY_URL);
    expect(entryFetches).toHaveLength(0);
  });

  it("keeps polling the marker through network failures — no permanent degrade to entry polling", async () => {
    let markerPolls = 0;
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const href = String(url);
      if (href === MARKER_URL) {
        markerPolls += 1;
        if (markerPolls < 2) throw new Error("ECONNRESET");
        return readyMarker();
      }
      throw new Error(`unexpected fetch: ${href}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(waitForRemoteEntryReady("demo", ENTRY_URL)).resolves.toBe("f".repeat(32));
    expect(markerPolls).toBe(2);
  });

  it("never probes a marker for hashed production entries", async () => {
    const hashed = "https://cdn.test/remoteEntry.8f3a1b2c.js";
    const fetchMock = fetchRouted({ [hashed]: servedEntry });
    vi.stubGlobal("fetch", fetchMock);

    await expect(waitForRemoteEntryReady("demo", hashed)).resolves.toBeNull();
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

  it("consumes the digest post-load and warns when the slot moved to a new generation", async () => {
    const markerDigest = "a".repeat(32);
    let loadInvoked = false;
    const fetchMock = fetchRouted({
      [MARKER_URL]: () => ({
        ok: true,
        text: async () =>
          JSON.stringify({
            status: "ready",
            digest: loadInvoked ? "b".repeat(32) : markerDigest,
            builtAt: "2026-01-01T00:00:00.000Z",
          }),
      }),
      [ENTRY_URL]: servedEntry,
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await Effect.runPromise(
      loadRemoteWithRetry({
        label: "demo",
        remoteUrl: ENTRY_URL,
        load: () => {
          loadInvoked = true;
          return Promise.resolve("loaded");
        },
      }),
    );

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain("raced a rebuild");
  });

  it("stays silent when the post-load generation matches the one readiness gated on", async () => {
    const fetchMock = fetchRouted({
      [MARKER_URL]: readyMarker,
      [ENTRY_URL]: servedEntry,
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await Effect.runPromise(
      loadRemoteWithRetry({
        label: "demo",
        remoteUrl: ENTRY_URL,
        load: () => Promise.resolve("loaded"),
      }),
    );

    expect(warn).not.toHaveBeenCalled();
  });
});

describe("the post-load drift race (#1213)", () => {
  const FIRST_DIGEST = "a".repeat(32);
  const SECOND_DIGEST = "b".repeat(32);

  const markerDoc = (status: "ready" | "building", digest: string | null) =>
    JSON.stringify({
      status,
      digest,
      builtAt: status === "ready" ? "2026-01-01T00:00:00.000Z" : null,
    });

  const gatedLoad = () => {
    let startLoad: () => void = () => {};
    let releaseLoad: () => void = () => {};
    const loadStarted = new Promise<void>((resolve) => {
      startLoad = resolve;
    });
    const loadGate = new Promise<string>((resolve) => {
      releaseLoad = () => resolve("loaded");
    });
    const load = vi.fn(() => {
      startLoad();
      return loadGate;
    });
    return {
      load,
      loadStarted,
      release: () => releaseLoad(),
    };
  };

  it("a rebuild completing while the load is in flight races the boot load — the warn fires and the done-signal reads ready", async () => {
    let servedMarkerBody = markerDoc("ready", FIRST_DIGEST);
    let lastServedMarkerBody = servedMarkerBody;
    const fetchMock = fetchRouted({
      [MARKER_URL]: () => {
        lastServedMarkerBody = servedMarkerBody;
        return { ok: true, text: async () => servedMarkerBody };
      },
      [ENTRY_URL]: servedEntry,
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const gated = gatedLoad();

    const resultPromise = Effect.runPromise(
      loadRemoteWithRetry({ label: "demo", remoteUrl: ENTRY_URL, load: gated.load }),
    );
    await gated.loadStarted;

    servedMarkerBody = markerDoc("building", FIRST_DIGEST);
    servedMarkerBody = markerDoc("ready", SECOND_DIGEST);
    gated.release();

    await resultPromise;

    expect(gated.load).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain("raced a rebuild");
    expect(warn.mock.calls[0]?.[0]).toContain(FIRST_DIGEST.slice(0, 8));
    expect(warn.mock.calls[0]?.[0]).toContain(SECOND_DIGEST.slice(0, 8));
    const postLoadProbe = parseDevGeneration(JSON.parse(lastServedMarkerBody));
    expect(postLoadProbe?.status).toBe("ready");
    expect(postLoadProbe?.digest).toBe(SECOND_DIGEST);
  });

  it("a rebuild still in flight (building, no done yet) at post-load stays silent — only a completed rebuild trips the warn", async () => {
    let servedMarkerBody = markerDoc("ready", FIRST_DIGEST);
    const fetchMock = fetchRouted({
      [MARKER_URL]: () => ({ ok: true, text: async () => servedMarkerBody }),
      [ENTRY_URL]: servedEntry,
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const gated = gatedLoad();

    const resultPromise = Effect.runPromise(
      loadRemoteWithRetry({ label: "demo", remoteUrl: ENTRY_URL, load: gated.load }),
    );
    await gated.loadStarted;

    servedMarkerBody = markerDoc("building", FIRST_DIGEST);
    gated.release();

    await resultPromise;

    expect(gated.load).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });
});
