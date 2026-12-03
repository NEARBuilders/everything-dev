#!/usr/bin/env node
// The backcompat leg's precondition: the source tip's shared singletons must
// match the published chain's build versions. Between releases the workspace
// runs ahead (plan 068 row 18's documented window) and the Module Federation
// share scope refuses the published bundles — guaranteed red, unrelated to
// any change under review. The gate reports the window state so the nightly
// runs the published-chain contract only when it can actually pass.
//
//   exit 0 — aligned: the leg runs
//   exit 2 — skewed: the leg is a no-op this window
//   exit 1 — the window state could not be determined (registry/CDN read
//            failed): treat as aligned so a registry outage never masks a
//            real regression — the leg runs and shows the truth.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");

const require = createRequire(join(repoRoot, "package.json"));
const workspaceVersion = require("every-plugin/package.json").version;

const registry = process.env.BOS_REGISTRY ?? "https://kv.main.fastnear.com/v0";
const account = process.env.BOS_ACCOUNT ?? "dev.everything.near";
const gateway = process.env.BOS_GATEWAY ?? "everything.dev";

const configUrl =
  `${registry}/latest/${account}/${account}/` +
  encodeURIComponent(`apps/${account}/${gateway}/bos.config.json`);

const fetchJson = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} — HTTP ${res.status}`);
  return res.json();
};

const publishedConfigValue = async () => {
  const payload = await fetchJson(configUrl);
  const raw = payload?.entries?.[0]?.value ?? payload?.value;
  return typeof raw === "string" ? JSON.parse(raw) : raw;
};

const slotPin = (entry) =>
  entry && typeof entry === "object" && entry.production && entry.digest?.manifest
    ? { base: entry.production.replace(/\/$/, ""), manifest: entry.digest.manifest }
    : null;

const chainEveryPluginVersion = async () => {
  const config = await publishedConfigValue();
  const slots = ["app.api", "plugins.template", "plugins.registry"];
  for (const slot of slots) {
    const [section, key] = slot.split(".");
    const entry = section === "app" ? config.app?.[key] : config.plugins?.[key];
    const pin = slotPin(entry);
    if (!pin) continue;
    const manifest = await fetchJson(`${pin.base}/${pin.manifest}`);
    const shared = manifest?.shared;
    if (shared && typeof shared["every-plugin"] === "string") {
      return shared["every-plugin"];
    }
  }
  throw new Error("no published slot declares a shared every-plugin version");
};

const json = process.argv.includes("--json");
try {
  const chainVersion = await chainEveryPluginVersion();
  if (json) {
    console.log(JSON.stringify({ workspace: workspaceVersion, chain: chainVersion }, null, 2));
  }
  if (chainVersion === workspaceVersion) {
    if (!json) console.log(`backcompat window: aligned (every-plugin ${workspaceVersion})`);
    process.exit(0);
  }
  if (!json) {
    console.log(
      `backcompat window: skewed — workspace every-plugin ${workspaceVersion} ` +
        `vs published chain ${chainVersion}. The MF share scope refuses ` +
        `cross-version consumption (plan 068 row 18); the published-chain ` +
        `contract runs when the train closes the window.`,
    );
  }
  process.exit(2);
} catch (error) {
  if (json) console.log(JSON.stringify({ error: String(error?.message ?? error) }));
  console.log(
    `backcompat window: undetermined (${error?.message ?? error}) — running the leg anyway; ` +
      "a registry/CDN outage must not mask a real regression",
  );
  process.exit(0);
}
