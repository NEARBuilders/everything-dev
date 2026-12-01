import { localConfigEntryPath } from "../../config";
import { ATTACHMENT_FIELDS, PLUGIN_ATTACHMENT_FIELDS } from "../../descriptor/resolve";
import type { BosConfigInput } from "../../types";
import { parseBosRef } from "../../utils/bos-ref";
import { saveBosConfig } from "../../utils/save-config";
import { fetchParentConfig } from "../resolution/init-source";
import type { ResolutionIo, WalkLink } from "../resolution/session";
import { walkExtendsChain } from "../resolution/session";
import { PIPELINE_FIELDS, readAuthoredOrLegacyJsonConfig } from "./json-config-migration";

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const ENTRY_FIELDS: ReadonlySet<string> = new Set([
  ...ATTACHMENT_FIELDS,
  ...PLUGIN_ATTACHMENT_FIELDS,
  "development",
  "extends",
]);

const targetedRef = (ref: string, key: string): string =>
  ref.includes("#") ? ref : `${ref}#plugins.${key}`;

function cleanDeclaredPlugins(plugins: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(plugins)) {
    if (value === null || value === undefined) continue;
    out[key] = value;
  }
  return out;
}

interface DeclaredComposition {
  map: Record<string, unknown>;
  declaringRef: string | undefined;
}

async function foldDeclaredComposition(projectDir: string): Promise<DeclaredComposition | null> {
  const entryPath = localConfigEntryPath(projectDir);
  if (!entryPath) return null;
  const io: ResolutionIo = {
    fetchBosConfig: async (bosUrl: string) => {
      const parsed = parseBosRef(bosUrl);
      if (!parsed) throw new Error(`Invalid bos ref: ${bosUrl}`);
      return (await fetchParentConfig(parsed.account, parsed.gateway)) as Record<string, unknown>;
    },
  };
  let composition: DeclaredComposition = { map: {}, declaringRef: undefined };
  await walkExtendsChain(entryPath, {
    io,
    visit: async (link: WalkLink) => {
      const plugins = (link.config as Record<string, unknown>).plugins;
      if (isPlainObject(plugins)) {
        composition = {
          map: cleanDeclaredPlugins(plugins),
          declaringRef:
            typeof link.ref === "string" && link.ref.startsWith("bos://") ? link.ref : undefined,
        };
      }
    },
  });
  return composition;
}

export interface PluginCompositionPlan {
  pending: boolean;
  keys: string[];
}

export async function planPluginComposition(
  projectDir: string,
): Promise<PluginCompositionPlan | null> {
  const authored = await readAuthoredOrLegacyJsonConfig(projectDir);
  if (!authored) return null;
  if (isPlainObject(authored.plugins)) return { pending: false, keys: [] };
  const composition = await foldDeclaredComposition(projectDir);
  if (!composition) return null;
  const keys = Object.keys(composition.map);
  return { pending: keys.length > 0, keys };
}

export type PluginCompositionMigration =
  | { status: "absent" }
  | { status: "explicit" }
  | { status: "unchanged" }
  | { status: "declared"; keys: string[] };

function expressInheritedEntry(
  key: string,
  entry: unknown,
  declaringRef: string | undefined,
): { expressed?: Record<string, unknown>; unexpressible?: string } {
  if (typeof entry === "string") {
    return { expressed: { extends: entry } };
  }
  if (!isPlainObject(entry)) {
    return { unexpressible: `plugins.${key} (not an object or string ref)` };
  }
  const unmapped = Object.keys(entry).filter(
    (field) => !ENTRY_FIELDS.has(field) && !(PIPELINE_FIELDS as readonly string[]).includes(field),
  );
  if (unmapped.length > 0) {
    return { unexpressible: `plugins.${key}.${unmapped.join(", ")}` };
  }
  const expressed = { ...entry };
  if (PIPELINE_FIELDS.some((field) => entry[field] !== undefined)) {
    if (!declaringRef) {
      return {
        unexpressible: `plugins.${key} (deployed pipeline state with no bos:// runtime in the chain to target)`,
      };
    }
    for (const field of PIPELINE_FIELDS) delete expressed[field];
    expressed.extends = targetedRef(declaringRef, key);
  }
  return { expressed };
}

export async function declareInheritedPlugins(
  projectDir: string,
  log: (message: string) => void = () => {},
): Promise<PluginCompositionMigration> {
  const authored = await readAuthoredOrLegacyJsonConfig(projectDir);
  if (!authored) return { status: "absent" };
  if (isPlainObject(authored.plugins)) return { status: "explicit" };
  const composition = await foldDeclaredComposition(projectDir);
  if (!composition) return { status: "absent" };
  const keys = Object.keys(composition.map);
  if (keys.length === 0) return { status: "unchanged" };

  const declared: Record<string, unknown> = {};
  const unexpressible: string[] = [];
  for (const [key, entry] of Object.entries(composition.map)) {
    const result = expressInheritedEntry(key, entry, composition.declaringRef);
    if (result.expressed) declared[key] = result.expressed;
    if (result.unexpressible) unexpressible.push(result.unexpressible);
  }
  if (unexpressible.length > 0) {
    throw new Error(
      `cannot declare the inherited plugin composition — these entries have no bos.app.ts descriptor equivalent:\n  ${unexpressible.join("\n  ")}\nDeclare them in bos.app.ts by hand; the composed set must not shift silently (ADR 0057).`,
    );
  }

  await saveBosConfig(projectDir, { ...authored, plugins: declared } as BosConfigInput);
  log(
    `declared ${keys.length} inherited plugin(s) in bos.app.ts (${keys.join(", ")}) — plugin maps never inherit across extends (ADR 0057); the declared map is the whole composition, delete lines to slim it down`,
  );
  return { status: "declared", keys };
}
