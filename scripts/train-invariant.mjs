#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const FASTKV_MAINNET_URL = "https://kv.main.fastnear.com";
const REGISTRY_NAMESPACE_MAINNET = "dev.everything.near";
const NPM_REGISTRY = "https://registry.npmjs.org";
const MANIFEST_ACCEPT =
  "application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json";

const args = process.argv.slice(2);
function flag(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

export function fastkvLatestUrl(account, gateway, keyPath) {
  const key = `apps/${account}/${gateway}/${keyPath}`;
  return `${FASTKV_MAINNET_URL}/v0/latest/${encodeURIComponent(REGISTRY_NAMESPACE_MAINNET)}/${encodeURIComponent(account)}/${encodeURIComponent(key)}`;
}

async function readFastkvKey(fetchImpl, account, gateway, keyPath) {
  const url = fastkvLatestUrl(account, gateway, keyPath);
  const response = await fetchImpl(url, {
    headers: { accept: "application/json", "content-type": "application/json" },
  });
  if (!response.ok) {
    throw new Error(`FastKV read ${keyPath} → HTTP ${response.status}`);
  }
  const payload = await response.json();
  const value = payload?.entries?.find(Boolean)?.value;
  if (value === undefined || value === null || value === "") {
    throw new Error(`FastKV key ${keyPath} is absent — the pointer publish did not land`);
  }
  return typeof value === "string" ? JSON.parse(value) : value;
}

export function distTagFor(version) {
  return /-/.test(version) ? "rc" : "latest";
}

export async function npmLeg(fetchImpl, npmPackage, version, distTag) {
  const expected = distTag ?? distTagFor(version);
  let doc;
  try {
    const response = await fetchImpl(`${NPM_REGISTRY}/${npmPackage}`, {
      headers: { accept: "application/json" },
    });
    if (!response.ok) {
      return { ok: false, detail: `npm packument ${npmPackage} → HTTP ${response.status}` };
    }
    doc = await response.json();
  } catch (error) {
    return { ok: false, detail: `npm packument ${npmPackage} unreadable: ${String(error)}` };
  }
  const tagged = doc?.["dist-tags"]?.[expected];
  if (tagged === undefined) {
    return { ok: false, detail: `npm dist-tag ${npmPackage}@${expected} does not exist` };
  }
  return {
    ok: tagged === version,
    detail:
      tagged === version
        ? `npm dist-tag ${npmPackage}@${expected} = ${tagged}`
        : `npm dist-tag ${npmPackage}@${expected} = ${tagged}, expected ${version}`,
  };
}

export async function pointerLeg(fetchImpl, account, gateway, version) {
  let tag;
  try {
    tag = await readFastkvKey(fetchImpl, account, gateway, "manifest.json");
  } catch (error) {
    return { ok: false, detail: `pointer manifest.json unreadable: ${String(error)}` };
  }
  return {
    ok: tag?.version === version,
    detail:
      tag?.version === version
        ? `pointer manifest.json version = ${tag.version}`
        : `pointer manifest.json version = ${tag?.version ?? "unreadable"}, expected ${version}`,
    ...(tag?.digest !== undefined ? { digest: tag.digest } : {}),
  };
}

export async function slotLeg(fetchImpl, account, gateway, version, expectedDigest) {
  let record;
  try {
    record = await readFastkvKey(fetchImpl, account, gateway, `versions/${version}.json`);
  } catch (error) {
    return {
      ok: false,
      detail: `version record versions/${version}.json unreadable: ${String(error)}`,
    };
  }
  const bytes = typeof record === "string" ? record : JSON.stringify(record);
  const digest = createHash("sha256").update(bytes).digest("hex");
  return {
    ok: digest === expectedDigest,
    detail:
      digest === expectedDigest
        ? `version record versions/${version}.json digest matches the pointer (${digest.slice(0, 12)}…)`
        : `version record digest ${digest.slice(0, 12)}… != pointer digest ${String(expectedDigest).slice(0, 12)}… — the slot and the pointer disagree`,
  };
}

export function registryManifestUrl(image, tag) {
  const slash = image.indexOf("/");
  if (slash <= 0 || slash === image.length - 1) return null;
  const host = image.slice(0, slash);
  const repository = image.slice(slash + 1);
  return `https://${host}/v2/${repository}/manifests/${tag}`;
}

export async function imageLeg(fetchImpl, image, tag, expectedDigest) {
  const manifestUrl = registryManifestUrl(image, tag);
  if (!manifestUrl) {
    return { ok: false, detail: `unparsable image ref ${image}` };
  }
  const head = async (headers) => {
    try {
      return await fetchImpl(manifestUrl, {
        method: "HEAD",
        headers: { Accept: MANIFEST_ACCEPT, ...headers },
      });
    } catch (error) {
      throw new Error(`registry ${image} unreachable while resolving ${tag}: ${String(error)}`);
    }
  };
  let response = await head({});
  if (response.status === 401) {
    const challenge = response.headers?.get?.("www-authenticate") ?? "";
    const realm = /realm="([^"]+)"/.exec(challenge)?.[1];
    if (realm) {
      const tokenUrl = new URL(realm);
      const service = /service="([^"]+)"/.exec(challenge)?.[1];
      const scope = /scope="([^"]+)"/.exec(challenge)?.[1];
      if (service) tokenUrl.searchParams.set("service", service);
      if (scope) tokenUrl.searchParams.set("scope", scope);
      const tokenRes = await fetchImpl(tokenUrl.href, { headers: { Accept: "application/json" } });
      if (!tokenRes.ok) {
        return {
          ok: false,
          detail: `registry token realm → HTTP ${tokenRes.status} for ${image}:${tag}`,
        };
      }
      const body = await tokenRes.json();
      if (body?.token) {
        response = await head({ Authorization: `Bearer ${body.token}` });
      }
    }
  }
  const digest = response.headers?.get?.("docker-content-digest") ?? null;
  if (!response.ok || !digest) {
    return {
      ok: false,
      detail: `registry has no manifest for ${image}:${tag} (HTTP ${response.status})`,
    };
  }
  return {
    ok: digest === expectedDigest,
    detail:
      digest === expectedDigest
        ? `image ${image}:${tag} digest matches the pushed digest (${digest.slice(0, 19)}…)`
        : `image ${image}:${tag} digest ${digest} != pushed digest ${expectedDigest}`,
  };
}

async function main() {
  const dryRun = args.includes("--dry-run");
  const rootDir = join(import.meta.dirname, "..");
  let version = flag("--version");
  if (!version) {
    version = JSON.parse(
      readFileSync(join(rootDir, "packages", "everything-dev", "package.json"), "utf8"),
    ).version;
  }
  const repository = process.env.GITHUB_REPOSITORY ?? "everything-project/everything-dev";
  const image = flag("--image") ?? process.env.BOS_IMAGE ?? `ghcr.io/${repository.toLowerCase()}`;
  const expectDigest = flag("--expect-digest");
  const account = flag("--account") ?? process.env.BOS_ACCOUNT ?? "dev.everything.near";
  const gateway = flag("--gateway") ?? process.env.BOS_GATEWAY ?? "everything.dev";
  const npmPackage = flag("--package") ?? "everything-dev";
  const distTag = flag("--dist-tag") ?? distTagFor(version);

  const plan = [
    `npm dist-tag ${npmPackage}@${distTag} == ${version}`,
    `pointer apps/${account}/${gateway}/manifest.json version == ${version}`,
    `version record apps/${account}/${gateway}/versions/${version}.json digest == pointer digest`,
    `image ${image}:v${version} digest == ${expectDigest ?? "<--expect-digest>"}`,
  ];
  if (dryRun) {
    console.log(
      `train invariant (${version}) — would compare:\n` +
        plan.map((line) => `  ${line}`).join("\n"),
    );
    return;
  }
  if (!expectDigest) {
    console.error(
      "::error::--expect-digest is required (the image job's digest output). " +
        "usage: node scripts/train-invariant.mjs --version <v> --image <host/owner/repo> " +
        "--expect-digest sha256:... [--account A] [--gateway G] [--package everything-dev] [--dry-run]",
    );
    process.exit(1);
  }
  if (!/^sha256:[a-f0-9]{64}$/.test(expectDigest)) {
    console.error(`::error::--expect-digest is not a docker digest: ${expectDigest}`);
    process.exit(1);
  }

  console.log(
    `train invariant (${version}) — comparing:\n${plan.map((line) => `  ${line}`).join("\n")}`,
  );

  const failures = [];

  const npm = await npmLeg(fetch, npmPackage, version, distTag);
  console.log(`  ${npm.ok ? "✓" : "✗"} npm: ${npm.detail}`);
  if (!npm.ok) failures.push(`npm: ${npm.detail}`);

  const pointer = await pointerLeg(fetch, account, gateway, version);
  console.log(`  ${pointer.ok ? "✓" : "✗"} pointer: ${pointer.detail}`);
  if (!pointer.ok) failures.push(`pointer: ${pointer.detail}`);

  const slot =
    pointer.digest === undefined
      ? {
          ok: false,
          detail: "pointer carries no digest — cannot verify the slot readback",
        }
      : await slotLeg(fetch, account, gateway, version, pointer.digest);
  console.log(`  ${slot.ok ? "✓" : "✗"} slot: ${slot.detail}`);
  if (!slot.ok) failures.push(`slot: ${slot.detail}`);

  let imageResult;
  try {
    imageResult = await imageLeg(fetch, image, `v${version}`, expectDigest);
  } catch (error) {
    imageResult = { ok: false, detail: String(error) };
  }
  console.log(`  ${imageResult.ok ? "✓" : "✗"} image: ${imageResult.detail}`);
  if (!imageResult.ok) failures.push(`image: ${imageResult.detail}`);

  if (failures.length > 0) {
    for (const failure of failures) {
      console.error(`::error::train invariant: ${failure}`);
    }
    console.error(
      "::error::the release surfaces disagree — npm, pointer, versioned slot, and image digest " +
        "must name the same release. Recovery is re-dispatch from HEAD (every leg is idempotent); " +
        "never hand-pin the drifting surface.",
    );
    process.exit(1);
  }
  console.log(
    "✓ train invariant green — npm, pointer, versioned slot, and image digest name the same release",
  );
}

const isMain =
  process.argv[1] !== undefined &&
  (await import("node:url")).pathToFileURL(process.argv[1]).href === import.meta.url;

if (isMain) {
  main().catch((error) => {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
