import { describe, expect, it } from "vitest";
// @ts-expect-error root CI script — types via scripts/train-invariant.d.mts
import {
  distTagFor,
  fastkvLatestUrl,
  imageLeg,
  npmLeg,
  pointerLeg,
  registryManifestUrl,
  slotLeg,
} from "../../../../scripts/train-invariant.mjs";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const fastkvFetch = (keys: Record<string, string>, status = 200) => {
  return (async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input.href);
    const segments = url.pathname.split("/").filter(Boolean);
    const key = decodeURIComponent(segments.slice(4).join("/"));
    const value = keys[key];
    if (status !== 200) return new Response("{}", { status });
    return json(
      { entries: value === undefined ? [] : [{ value }] },
      value === undefined ? 404 : 200,
    );
  }) as typeof fetch;
};

describe("train invariant — URL shape", () => {
  it("fastkvLatestUrl builds the exact fetchRegistryKey URL", () => {
    expect(fastkvLatestUrl("dev.everything.near", "everything.dev", "manifest.json")).toBe(
      "https://kv.main.fastnear.com/v0/latest/dev.everything.near/dev.everything.near/" +
        encodeURIComponent("apps/dev.everything.near/everything.dev/manifest.json"),
    );
  });

  it("registryManifestUrl splits host and repository path", () => {
    expect(registryManifestUrl("ghcr.io/everything-project/everything-dev", "v2.0.0")).toBe(
      "https://ghcr.io/v2/everything-project/everything-dev/manifests/v2.0.0",
    );
    expect(registryManifestUrl("no-slash", "v1")).toBeNull();
  });

  it("distTagFor tracks rc for prereleases, latest for stable", () => {
    expect(distTagFor("2.0.0-rc.21")).toBe("rc");
    expect(distTagFor("2.0.0")).toBe("latest");
  });
});

describe("train invariant — npm leg", () => {
  it("green when the release-channel dist-tag names the released version", async () => {
    const fetchImpl = (async () =>
      json({ "dist-tags": { rc: "2.0.0-rc.21", latest: "2.0.0-rc.14" } })) as typeof fetch;
    const result = await npmLeg(fetchImpl, "everything-dev", "2.0.0-rc.21");
    expect(result.ok).toBe(true);
    expect(result.detail).toContain("rc");
  });

  it("fails naming both versions when the dist-tag moved elsewhere", async () => {
    const fetchImpl = (async () => json({ "dist-tags": { latest: "2.0.0" } })) as typeof fetch;
    const result = await npmLeg(fetchImpl, "everything-dev", "2.0.0-rc.21", "latest");
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("2.0.0");
    expect(result.detail).toContain("2.0.0-rc.21");
  });

  it("fails when the dist-tag does not exist at all", async () => {
    const fetchImpl = (async () => json({ "dist-tags": {} })) as typeof fetch;
    expect((await npmLeg(fetchImpl, "everything-dev", "2.0.0")).ok).toBe(false);
    const failing = (async () => json({}, 503)) as typeof fetch;
    expect((await npmLeg(failing, "everything-dev", "2.0.0")).ok).toBe(false);
  });
});

describe("train invariant — pointer + slot legs", () => {
  const tag = JSON.stringify({ schemaVersion: 1, version: "2.0.0-rc.21", digest: "abc123" });

  it("pointer green when the thin tag names the released version, digest rides along", async () => {
    const result = await pointerLeg(
      fastkvFetch({ "apps/a/g/manifest.json": tag }),
      "a",
      "g",
      "2.0.0-rc.21",
    );
    expect(result.ok).toBe(true);
    expect(result.digest).toBe("abc123");
  });

  it("pointer fails loud when absent or trailing", async () => {
    const absent = await pointerLeg(fastkvFetch({}), "a", "g", "2.0.0-rc.21");
    expect(absent.ok).toBe(false);
    expect(absent.detail).toContain("unreadable");
    const trailing = await pointerLeg(
      fastkvFetch({ "apps/a/g/manifest.json": tag }),
      "a",
      "g",
      "2.0.0-rc.22",
    );
    expect(trailing.ok).toBe(false);
    expect(trailing.detail).toContain("2.0.0-rc.21");
  });

  it("slot green when the record bytes hash to the pointer digest", async () => {
    const record = JSON.stringify({ schemaVersion: 1, frameworkVersion: "2.0.0-rc.21" });
    const digest = (await import("node:crypto")).createHash("sha256").update(record).digest("hex");
    const result = await slotLeg(
      fastkvFetch({ "apps/a/g/versions/2.0.0-rc.21.json": record }),
      "a",
      "g",
      "2.0.0-rc.21",
      digest,
    );
    expect(result.ok).toBe(true);
  });

  it("slot fails when the slot and the pointer disagree (divergent rewrite)", async () => {
    const record = JSON.stringify({ frameworkVersion: "2.0.0-rc.21" });
    const result = await slotLeg(
      fastkvFetch({ "apps/a/g/versions/2.0.0-rc.21.json": record }),
      "a",
      "g",
      "2.0.0-rc.21",
      "deadbeef",
    );
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("disagree");
  });
});

describe("train invariant — image leg", () => {
  const digest64 = `sha256:${"a".repeat(64)}`;

  const registryFetch = (digest: string | null, status = 200) => {
    let headCalls = 0;
    return ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(typeof input === "string" ? input : input.href);
      if (url.pathname.startsWith("/v2/") && (init?.method ?? "GET") === "HEAD") {
        headCalls += 1;
        const headers = new Headers(
          digest && status === 200 ? { "docker-content-digest": digest } : {},
        );
        if (status === 200 && headCalls === 1) {
          return Promise.resolve(
            new Response(null, {
              status: 401,
              headers: {
                "www-authenticate": `Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:everything-project/everything-dev:pull"`,
              },
            }),
          );
        }
        return Promise.resolve(new Response(null, { status, headers }));
      }
      if (url.pathname === "/token") {
        return Promise.resolve(json({ token: "tok" }));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    }) as typeof fetch;
  };

  it("green when the version tag resolves to the pushed digest (after the token dance)", async () => {
    const result = await imageLeg(
      registryFetch(digest64),
      "ghcr.io/everything-project/everything-dev",
      "v2.0.0-rc.21",
      digest64,
    );
    expect(result.ok).toBe(true);
  });

  it("fails when the tag resolves elsewhere or is absent", async () => {
    const moved = await imageLeg(
      registryFetch(`sha256:${"b".repeat(64)}`),
      "ghcr.io/everything-project/everything-dev",
      "v2.0.0-rc.21",
      digest64,
    );
    expect(moved.ok).toBe(false);
    expect(moved.detail).toContain("!=");
    const absent = await imageLeg(
      registryFetch(null, 404),
      "ghcr.io/everything-project/everything-dev",
      "v2.0.0-rc.21",
      digest64,
    );
    expect(absent.ok).toBe(false);
    expect(absent.detail).toContain("no manifest");
  });
});
