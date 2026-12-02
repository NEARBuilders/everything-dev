import { localConfigEntryPath } from "../config";
import { ATTACHMENT_FIELDS, PLUGIN_ATTACHMENT_FIELDS } from "../descriptor/resolve";
import { parseBosRef } from "../utils/bos-ref";
import { fetchParentConfig } from "./resolution/init-source";
import type { ResolutionIo, WalkLink } from "./resolution/session";
import { walkExtendsChain } from "./resolution/session";
import { PIPELINE_FIELDS } from "./scaffold/json-config-migration";

export const APP_LEVEL_PLUGIN_KEYS: ReadonlySet<string> = new Set(["auth"]);

export const isAppLevelPluginKey = (key: string): boolean => APP_LEVEL_PLUGIN_KEYS.has(key);

const INTENT_SKILL_BY_KEY: Record<string, string> = {
  auth: "everything-dev#api-and-auth",
};

const DEFAULT_INTENT_SKILL = "everything-dev#ui-integration";

export const intentSkillFor = (key: string): string =>
  INTENT_SKILL_BY_KEY[key] ?? DEFAULT_INTENT_SKILL;

export type Scope = "app" | "plugins";

export interface PluginCompositionDelta {
  event: "added" | "removed" | "unchanged";
  key: string;
  scope: Scope;
  reason?: "already-composed" | "not-composed";
  mounts?: string[];
  secrets?: string[];
  ref?: string;
  skill?: string;
}

const formatValueList = (values: string[] | undefined): string =>
  values && values.length > 0 ? values.join(",") : "none";

export function formatCompositionDelta(delta: PluginCompositionDelta): string {
  const parts = [`plugin.${delta.event}`, `key=${delta.key}`, `scope=${delta.scope}`];
  if (delta.reason) parts.push(`reason=${delta.reason}`);
  if (delta.event !== "unchanged") {
    parts.push(`mounts=${formatValueList(delta.mounts)}`);
    parts.push(`secrets=${formatValueList(delta.secrets)}`);
    parts.push(`ref=${delta.ref ?? "none"}`);
  }
  if (delta.skill) parts.push(`skill=${delta.skill}`);
  return parts.join(" ");
}

export const ENTRY_FIELDS: ReadonlySet<string> = new Set([
  ...ATTACHMENT_FIELDS,
  ...PLUGIN_ATTACHMENT_FIELDS,
  "development",
  "extends",
  "ui",
]);

const UI_AUTHORED_FIELDS: ReadonlySet<string> = new Set(["name", "path", "development"]);

export const targetedRef = (ref: string, targetPath: string): string =>
  ref.includes("#") ? ref : `${ref}#${targetPath}`;

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export interface ExpressedChainEntry {
  entry?: Record<string, unknown>;
  unexpressible?: string;
}

export function expressChainEntry(
  targetPath: string,
  entry: unknown,
  declaringRef: string | null,
): ExpressedChainEntry {
  if (typeof entry === "string") {
    return { entry: { extends: entry } };
  }
  if (!isPlainObject(entry)) {
    return { unexpressible: `${targetPath} (not an object or string ref)` };
  }
  const unmapped = Object.keys(entry).filter(
    (field) => !ENTRY_FIELDS.has(field) && !(PIPELINE_FIELDS as readonly string[]).includes(field),
  );
  if (unmapped.length > 0) {
    return { unexpressible: `${targetPath}.${unmapped.join(", ")}` };
  }
  if (declaringRef) {
    const rest = { ...entry };
    delete rest.development;
    rest.ui = expressAuthoredUi(rest.ui);
    for (const field of PIPELINE_FIELDS) delete rest[field];
    return { entry: { ...rest, extends: targetedRef(declaringRef, targetPath) } };
  }
  const rest = { ...entry };
  rest.ui = expressAuthoredUi(rest.ui);
  let pipeline = false;
  for (const field of PIPELINE_FIELDS) {
    if (rest[field] !== undefined) pipeline = true;
    delete rest[field];
  }
  if (pipeline) {
    return {
      unexpressible: `${targetPath} (deployed pipeline state with no bos:// runtime in the chain to target)`,
    };
  }
  return { entry: rest };
}

export interface ChainEntryMatch {
  key: string;
  targetPath: string;
  entry: unknown;
  declaringRef: string | null;
}

export type ChainLookup =
  | { status: "found"; match: ChainEntryMatch; lookedIn: string[] }
  | { status: "not-found"; lookedIn: string[] };

interface ChainLink {
  ref: string;
  config: Record<string, unknown>;
}

const resolutionIo = (): ResolutionIo => ({
  fetchBosConfig: async (bosUrl: string) => {
    const parsed = parseBosRef(bosUrl);
    if (!parsed) throw new Error(`Invalid bos ref: ${bosUrl}`);
    return (await fetchParentConfig(parsed.account, parsed.gateway)) as Record<string, unknown>;
  },
});

async function chainLinks(projectDir: string): Promise<ChainLink[] | null> {
  const entryPath = localConfigEntryPath(projectDir);
  if (!entryPath) return null;
  const links: ChainLink[] = [];
  await walkExtendsChain(entryPath, {
    io: resolutionIo(),
    visit: async (link: WalkLink) => {
      if (isPlainObject(link.config)) {
        links.push({ ref: link.ref, config: link.config as Record<string, unknown> });
      }
    },
  });
  return links;
}

export async function resolvePluginEntryFromChain(
  projectDir: string,
  key: string,
): Promise<ChainLookup> {
  const links = await chainLinks(projectDir);
  if (!links) return { status: "not-found", lookedIn: [] };
  const lookedIn = links.map((link) => link.ref);
  const appLevel = isAppLevelPluginKey(key);
  for (const link of [...links].reverse()) {
    const entry = appLevel
      ? isPlainObject(link.config.app)
        ? link.config.app.auth
        : undefined
      : isPlainObject(link.config.plugins)
        ? link.config.plugins[key]
        : undefined;
    if (entry === null || entry === undefined) continue;
    return {
      status: "found",
      match: {
        key,
        targetPath: appLevel ? `app.${key}` : `plugins.${key}`,
        entry,
        declaringRef:
          typeof link.ref === "string" && link.ref.startsWith("bos://") ? link.ref : null,
      },
      lookedIn,
    };
  }
  return { status: "not-found", lookedIn };
}

export const looksLikePluginSource = (value: string | undefined): boolean =>
  typeof value === "string" && /^(local:|bos:|https?:\/\/)/.test(value);

function expressAuthoredUi(ui: unknown): unknown {
  if (!isPlainObject(ui)) return ui;
  const authored = Object.fromEntries(
    Object.entries(ui).filter(([field]) => UI_AUTHORED_FIELDS.has(field)),
  );
  return Object.keys(authored).length > 0 ? authored : undefined;
}

export function entryMountsAndSecrets(entry: unknown): { mounts: string[]; secrets: string[] } {
  if (!isPlainObject(entry)) return { mounts: [], secrets: [] };
  return {
    mounts: Array.isArray(entry.routes) ? entry.routes.filter((r) => typeof r === "string") : [],
    secrets: Array.isArray(entry.secrets) ? entry.secrets.filter((s) => typeof s === "string") : [],
  };
}
