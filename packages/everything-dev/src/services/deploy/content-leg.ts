import { createHash } from "node:crypto";
import type { BosConfigInput } from "../../types";
import {
  compileRepositoryCorpus,
  hasRepositoryContent,
  type RepositoryContentFile,
  type RepositoryCorpusDeps,
} from "../content/repository-corpus";
import { uploadBundle } from "./storage";

export interface ContentSourceEntry {
  name: string;
  url: string;
}

export interface ContentWiring {
  key: string;
  sources: ContentSourceEntry[];
}

export interface ContentLegDeps extends RepositoryCorpusDeps {
  uploadBundle: typeof uploadBundle;
}

export const realContentLegDeps: ContentLegDeps = {
  uploadBundle,
};

export interface ContentLegInput {
  configDir: string;
  rawConfig: BosConfigInput;
  account: string;
  gateway: string;
  urlOrigin: string;
  storageOrigin: string;
  storageApiKey?: string;
  /** Local workspace path for a plugin key, or null when the entry is remote-only. */
  localWorkspaceOf: (key: string) => string | null;
  notes: string[];
  deps?: ContentLegDeps;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Content-addressed artifact name — unchanged corpus keeps its URL (an
 * idempotent republish is a no-op), changed corpus changes the published
 * config so the runtime redeploys and the boot-fetched sources go fresh. */
const hashedArtifactPath = (artifact: RepositoryContentFile): string => {
  const hash = createHash("sha256").update(artifact.bytes).digest("hex").slice(0, 16);
  const dot = artifact.path.lastIndexOf(".");
  return `${artifact.path.slice(0, dot)}-${hash}.${artifact.path.slice(dot + 1)}`;
};

const authoredSourcesOf = (entry: Record<string, unknown>): ContentSourceEntry[] => {
  const variables = entry.variables;
  if (!isPlainObject(variables) || !Array.isArray(variables.sources)) return [];
  return variables.sources.filter(
    (source): source is ContentSourceEntry =>
      isPlainObject(source) && typeof source.name === "string" && typeof source.url === "string",
  );
};

/** Plugin keys whose authored entry opts into repository-scoped content
 * (`content: "repository"`, ADR 0054 §4). */
export function contentSourcesTargets(rawConfig: BosConfigInput): string[] {
  const plugins = rawConfig.plugins as Record<string, unknown> | undefined;
  if (!plugins) return [];
  return Object.entries(plugins)
    .filter(
      ([, entry]) =>
        isPlainObject(entry) && (entry as Record<string, unknown>).content === "repository",
    )
    .map(([key]) => key);
}

export async function runContentSourcesLeg(input: ContentLegInput): Promise<ContentWiring[]> {
  const deps = input.deps ?? realContentLegDeps;
  const targets = contentSourcesTargets(input.rawConfig);
  const wirings: ContentWiring[] = [];
  for (const key of targets) {
    const entry = (input.rawConfig.plugins as Record<string, unknown>)[key];
    if (!isPlainObject(entry)) continue;
    if (input.localWorkspaceOf(key)) {
      input.notes.push(
        `${key}: local workspace — the plugin build owns content, sources leg skipped`,
      );
      continue;
    }
    const authored = authoredSourcesOf(entry);
    if (authored.length > 0) {
      input.notes.push(`${key}: authored variables.sources win — sources leg skipped`);
      continue;
    }
    if (!hasRepositoryContent(input.configDir)) {
      throw new Error(
        `${key}: content "repository" declared, but no content found in ${input.configDir} — ` +
          `expected a docs/ tree, GLOSSARY.md, or plugins/*/docs directories (ADR 0053)`,
      );
    }
    const artifact = await compileRepositoryCorpus(input.configDir, deps);
    const artifactPath = hashedArtifactPath(artifact);
    const upload = await deps.uploadBundle({
      origin: input.storageOrigin,
      ...(input.storageApiKey ? { apiKey: input.storageApiKey } : {}),
      account: input.account,
      gateway: input.gateway,
      workspace: key,
      files: [{ path: artifactPath, bytes: artifact.bytes }],
    });
    if (upload.storage === "memory") {
      throw new Error(
        `${key}: the receiving instance serves bundle storage from memory — content artifacts would be lost`,
      );
    }
    const url = `${input.urlOrigin}/bundles/${input.account}/${input.gateway}/${key}/${artifactPath}`;
    input.notes.push(
      `${key}: repository corpus ${artifactPath} (${artifact.bytes.byteLength} bytes) → ${url}`,
    );
    wirings.push({ key, sources: [{ name: "app", url }] });
  }
  return wirings;
}

/** Merge the leg's wirings into the config's plugin variables — other
 * variables on the entry are preserved; the entry is cloned, never mutated
 * in place. */
export function wireContentSources(
  config: BosConfigInput,
  wirings: ContentWiring[],
): BosConfigInput {
  if (wirings.length === 0) return config;
  const plugins = {
    ...((config.plugins ?? {}) as Record<string, Record<string, unknown>>),
  };
  for (const wiring of wirings) {
    const entry = plugins[wiring.key];
    if (!entry) continue;
    const variables = {
      ...((entry.variables ?? {}) as Record<string, unknown>),
      sources: wiring.sources,
    };
    plugins[wiring.key] = { ...entry, variables };
  }
  return { ...config, plugins } as BosConfigInput;
}
