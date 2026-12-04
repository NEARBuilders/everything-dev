import { describe, expect, it } from "vitest";
import { registryClientShape } from "../../src/services/registry/client";

const jsonResponse = (): Response =>
  new Response(JSON.stringify({ entries: [], page_token: null }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const fetchCapturingUrls = (urls: string[]): typeof fetch =>
  (async (url: URL | string) => {
    urls.push(String(url));
    return jsonResponse();
  }) as typeof fetch;

describe("registry client list addressing", () => {
  it("a ref-less list with an explicit network hits the one-segment namespace-wide URL on that network", async () => {
    const urls: string[] = [];
    await registryClientShape.list(
      { keyPrefix: "apps/", limit: 200, network: "testnet" },
      { fetchImpl: fetchCapturingUrls(urls) },
    );
    expect(urls).toEqual(["https://kv.test.fastnear.com/v0/latest/dev.allthethings.testnet"]);
  });

  it("a ref-less list without a network defaults to the mainnet namespace", async () => {
    const urls: string[] = [];
    await registryClientShape.list(
      { keyPrefix: "apps/", limit: 200 },
      { fetchImpl: fetchCapturingUrls(urls) },
    );
    expect(urls).toEqual(["https://kv.main.fastnear.com/v0/latest/dev.everything.near"]);
  });

  it("a ref'd list keeps the two-segment signer-filtered form", async () => {
    const urls: string[] = [];
    await registryClientShape.list(
      { ref: "bos://a.near/app.dev", keyPrefix: "apps/", limit: 200 },
      { fetchImpl: fetchCapturingUrls(urls) },
    );
    expect(urls).toEqual(["https://kv.main.fastnear.com/v0/latest/dev.everything.near/a.near"]);
  });
});
