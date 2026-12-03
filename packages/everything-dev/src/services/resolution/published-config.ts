import { Effect } from "effect";
import type { BosConfig } from "../../types";
import { fetchBosConfigFromFastKv } from "../registry/fastkv";

/**
 * Production fields of the runtime's own published config — the reading
 * counterpart of the release-composition plane (ADR 0034). Authored configs
 * declare no production URLs; those are pipeline state. A pinned child
 * inherits them frozen through its release manifest, but the root has no
 * parent to inherit from: its production fields live in its own published
 * config at `bos://<account>/<domain>` — the pointer the authored config
 * itself declares. Forced-remote consumption (`--ui remote`, `--api remote`,
 * `--remote-plugins`) resolves them here.
 */
export interface PublishedProduction {
  /** The registry ref the published config was read from. */
  ref: string;
  ui?: string;
  api?: string;
  auth?: string;
  host?: string;
  /** `plugins.<id>.production` of the published config. */
  plugins: Record<string, string>;
  pins: Record<string, PublishedSlotPin>;
}

export interface PublishedSlotPin {
  url?: string;
  digest?: { manifest: string; integrity: string };
}

const productionCache = new WeakMap<object, Promise<PublishedProduction | null>>();

/** The registry ref the published config lives at, null without a pointer. */
export function publishedConfigRef(config: BosConfig): string | null {
  if (typeof config.account !== "string" || !config.account) return null;
  if (typeof config.domain !== "string" || !config.domain) return null;
  return `bos://${config.account}/${config.domain}`;
}

const productionOf = (entry: unknown): string | undefined => {
  if (!entry || typeof entry !== "object") return undefined;
  const production = (entry as { production?: unknown }).production;
  return typeof production === "string" && production.length > 0 ? production : undefined;
};

const digestOf = (entry: unknown): { manifest: string; integrity: string } | undefined => {
  if (!entry || typeof entry !== "object") return undefined;
  const digest = (entry as { digest?: unknown }).digest;
  if (!digest || typeof digest !== "object") return undefined;
  const { manifest, integrity } = digest as { manifest?: unknown; integrity?: unknown };
  return typeof manifest === "string" &&
    manifest.length > 0 &&
    typeof integrity === "string" &&
    integrity.length > 0
    ? { manifest, integrity }
    : undefined;
};

const slotPin = (entry: unknown, key: string, pins: Record<string, PublishedSlotPin>): void => {
  const pin = { url: productionOf(entry), digest: digestOf(entry) };
  if (pin.url || pin.digest) pins[key] = pin;
};

const fetchProduction = async (config: BosConfig): Promise<PublishedProduction | null> => {
  const ref = publishedConfigRef(config);
  if (!ref) return null;
  try {
    const published = await fetchBosConfigFromFastKv<BosConfig>(ref);
    if (!published || typeof published !== "object") return null;
    const app = (published.app ?? {}) as Record<string, unknown>;
    const production: PublishedProduction = { ref, plugins: {}, pins: {} };
    production.ui = productionOf(app.ui);
    production.api = productionOf(app.api);
    production.auth = productionOf(app.auth);
    production.host = productionOf(app.host);
    for (const key of ["ui", "api", "auth", "host"] as const) {
      slotPin(app[key], key, production.pins);
    }
    const authUi = (app.auth as { ui?: unknown } | undefined)?.ui;
    if (authUi && typeof authUi === "object") slotPin(authUi, "auth.ui", production.pins);
    for (const [pluginId, entry] of Object.entries(published.plugins ?? {})) {
      const url = productionOf(entry);
      if (url) production.plugins[pluginId] = url;
      slotPin(entry, pluginId, production.pins);
      const pluginUi = (entry as { ui?: unknown } | undefined)?.ui;
      if (pluginUi && typeof pluginUi === "object")
        slotPin(pluginUi, `${pluginId}.ui`, production.pins);
    }
    return production;
  } catch {
    return null;
  }
};

/**
 * The published config's production fields, memoized per config object so a
 * boot's resolution paths share one registry read. Null when the runtime has
 * no registry pointer or nothing is published — forced-remote resolution
 * fails loud naming the ref; unforced boots keep their local-only behavior.
 */
export function publishedProduction(config: BosConfig): Promise<PublishedProduction | null> {
  let cached = productionCache.get(config);
  if (!cached) {
    cached = fetchProduction(config);
    productionCache.set(config, cached);
  }
  return cached;
}

export function publishedProductionEffect(
  config: BosConfig,
): Effect.Effect<PublishedProduction | null> {
  return Effect.promise(() => publishedProduction(config));
}

/**
 * The failure message for a forced-remote source with no production URL —
 * always naming the ref that was consulted, so the operator knows exactly
 * which seams were checked.
 */
export function unresolvableProductionMessage(
  subject: string,
  flag: string,
  config: BosConfig,
  published: PublishedProduction | null,
): string {
  const ref = published?.ref ?? publishedConfigRef(config);
  return (
    `${subject} was forced remote (${flag}) but no production URL resolves — ` +
    (ref
      ? `neither the authored config nor the published config at ${ref} serves one. `
      : "the authored config serves none and declares no registry pointer to consult. ") +
    "Publish the runtime or drop the flag."
  );
}
