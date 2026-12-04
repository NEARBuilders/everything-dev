import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  clearRemoteVersionCache,
  resolveRemoteVersion,
} from "../../src/services/deploy/version-manifest";

const sri = (content: string) => `sha384-${createHash("sha384").update(content).digest("base64")}`;

const versionManifest = {
  version: "8f3ac1d2feedbeef",
  builtAt: "2026-09-30T12:00:00.000Z",
  entry: "remoteEntry.cf712c39e56dc37f.js",
  entryIntegrity: "sha384-entry",
  ssr: { entry: "remoteEntry.server.153cffaa.js", integrity: "sha384-ssr" },
  browserManifest: { file: "mf-manifest.f28865c6f7d48917.json", integrity: "sha384-bm" },
};

const manifestUrl =
  "https://cdn.everything.dev/bundles/a.near/g.app/ui/versions/8f3ac1d2feedbeef.json";
const manifestBase = "https://cdn.everything.dev/bundles/a.near/g.app/ui/";
const manifestJson = JSON.stringify(versionManifest);

const okFetch = async (input: string | URL) => {
  if (String(input) === manifestUrl) return new Response(manifestJson, { status: 200 });
  return new Response("nope", { status: 404 });
};

const slot = {
  base: manifestBase,
  digest: {
    manifest: "versions/8f3ac1d2feedbeef.json",
    integrity: sri(manifestJson),
  },
};

describe("resolveRemoteVersion", () => {
  it("fetches + verifies the version manifest and derives the entry URLs", async () => {
    clearRemoteVersionCache();
    const fetchImpl = vi.fn(okFetch) as typeof fetch;
    const resolved = await resolveRemoteVersion({ ...slot, fetchImpl });
    expect(resolved.entryUrl).toBe(`${manifestBase}${versionManifest.entry}`);
    expect(resolved.entryIntegrity).toBe("sha384-entry");
    expect(resolved.browserManifestUrl).toBe(
      `${manifestBase}${versionManifest.browserManifest!.file}`,
    );
    expect(resolved.ssrEntryUrl).toBe(`${manifestBase}${versionManifest.ssr!.entry}`);
    expect(resolved.ssrIntegrity).toBe("sha384-ssr");
  });

  it("caches per digest: the same remote digest fetches the manifest exactly once", async () => {
    clearRemoteVersionCache();
    const fetchImpl = vi.fn(okFetch) as typeof fetch;
    await resolveRemoteVersion({ ...slot, fetchImpl });
    await resolveRemoteVersion({ ...slot, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("throws on SRI mismatch (nothing cached, nothing derived)", async () => {
    clearRemoteVersionCache();
    const fetchImpl = (async () => new Response(manifestJson, { status: 200 })) as typeof fetch;
    await expect(
      resolveRemoteVersion({
        ...slot,
        digest: { ...slot.digest, integrity: "sha384-wrong" },
        fetchImpl,
      }),
    ).rejects.toThrow(/Integrity/i);
  });

  it("never refetches a verified pin — the cache is the last-known-good", async () => {
    clearRemoteVersionCache();
    const fetchImpl = vi.fn(okFetch) as typeof fetch;
    const first = await resolveRemoteVersion({ ...slot, fetchImpl });
    const failing = (async () => {
      throw new Error("unreachable");
    }) as typeof fetch;
    const second = await resolveRemoteVersion({ ...slot, fetchImpl: failing });
    expect(second).toEqual(first);
  });
});
