import type { BosConfig } from "everything-dev/types";
import { computeSri } from "everything-dev/verify";

/**
 * A minimal published pointer shaped like the FastKV payload — every remote
 * slot carries a production URL, a version-manifest pin, and servable entry
 * bytes (the manifest's `entry` + `entryIntegrity` match what the companion
 * fetch stub serves). Used by the verify-published-pointer integration tests
 * (the adopt derive pipeline).
 */

const base = "https://cdn.example.test/bundles";

const slots = ["host", "ui", "api", "auth", "auth-ui", "docs", "docs-ui"] as const;
type Slot = (typeof slots)[number];

const shared = { react: "18.3.1" };

const entryText = new Map<Slot, string>();
const manifestText = new Map<Slot, string>();
for (const slot of slots) {
  const entry = `remoteEntry bytes for ${slot}`;
  entryText.set(slot, entry);
  manifestText.set(
    slot,
    JSON.stringify({
      version: "0123456789abcdef",
      entry: "remoteEntry.js",
      entryIntegrity: computeSri(entry),
      shared,
    }),
  );
}

const pin = (slot: Slot): { manifest: string; integrity: string } => ({
  manifest: `versions/${slot}-ver.json`,
  integrity: computeSri(manifestText.get(slot) ?? ""),
});

const ssri = (slot: Slot, label: string): string => `sha384-${slot}-${label}`;

const hostPin = pin("host");
const uiPin = pin("ui");
const apiPin = pin("api");
const authPin = pin("auth");
const authUiPin = pin("auth-ui");
const docsPin = pin("docs");
const docsUiPin = pin("docs-ui");

export const publishedPointerFixture = {
  account: "dev.everything.near",
  domain: "everything.dev",
  title: "everything.dev",
  repository: "https://github.com/nearbuilders/everything-dev",
  app: {
    host: { production: `${base}/host/`, digest: hostPin },
    ui: {
      production: `${base}/ui/`,
      ssr: `${base}/ui/ssr/`,
      ssrIntegrity: ssri("ui", "ssr"),
      digest: uiPin,
    },
    api: { production: `${base}/api/`, digest: apiPin },
    auth: {
      name: "@everything-dev/auth-plugin",
      production: `${base}/auth/`,
      digest: authPin,
      ui: {
        name: "_everything_dev_auth_plugin",
        production: `${base}/auth-ui/`,
        ssr: `${base}/auth-ui/ssr/`,
        ssrIntegrity: ssri("auth-ui", "ssr"),
        digest: authUiPin,
      },
    },
  },
  plugins: {
    docs: {
      name: "@everything-dev/docs-plugin",
      production: `${base}/docs/`,
      digest: docsPin,
      ui: {
        name: "_everything_dev_docs_plugin",
        production: `${base}/docs-ui/`,
        ssr: `${base}/docs-ui/ssr/`,
        ssrIntegrity: ssri("docs-ui", "ssr"),
        digest: docsUiPin,
      },
    },
  },
} as unknown as BosConfig;

export const fixtureSlotUrls = {
  base,
  ui: `${base}/ui/`,
  authUi: `${base}/auth-ui/`,
  docs: `${base}/docs/`,
  docsUi: `${base}/docs-ui/`,
  docsName: "_everything_dev_docs_plugin",
};

/** A global-fetch stub serving every pinned version document and every
 * version manifest's entry bytes at their URLs (404 otherwise). */
export const fixtureFetch = (): typeof fetch =>
  (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    for (const slot of slots) {
      if (url === `${base}/${slot}/versions/${slot}-ver.json`) {
        return new Response(manifestText.get(slot) ?? "", { status: 200 });
      }
      if (url === `${base}/${slot}/remoteEntry.js`) {
        return new Response(entryText.get(slot) ?? "", { status: 200 });
      }
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
