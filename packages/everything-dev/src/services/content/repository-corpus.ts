import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { run } from "../../utils/run";

export interface RepositoryContentFile {
  path: string;
  bytes: Uint8Array;
}

export interface RepositoryCorpusDeps {
  resolveVelite?: (configDir: string) => string;
  compile?: (input: { velitePath: string; configPath: string }) => Promise<void>;
}

const CONTENT_DIR = ".bos/content";
const COLLECTION = "docs";

export const hasRepositoryContent = (configDir: string): boolean => {
  if (existsSync(join(configDir, "docs"))) return true;
  if (existsSync(join(configDir, "GLOSSARY.md"))) return true;
  const pluginsDir = join(configDir, "plugins");
  if (!existsSync(pluginsDir)) return false;
  try {
    for (const entry of readdirSync(pluginsDir, { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(pluginsDir, entry.name, "docs"))) return true;
    }
  } catch {
    return false;
  }
  return false;
};

const corpusConfigSource = (): string => `import { relative } from "node:path";
import { context, defineCollection, s, z } from "velite";

const prettify = (filePath) =>
  filePath
    .replace(/\\.(md|mdx)$/i, "")
    .split("/")
    .at(-1)
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

const firstHeading = (raw) => {
  const match = /^#\\s+(.+)$/m.exec(raw);
  return match?.[1]?.trim();
};

const repoPath = () =>
  relative(context().config.root, context().file.path).replace(/\\\\/g, "/");

const isGlossary = (path) => path.endsWith("GLOSSARY");

const STATUS_LINE = /(?:^|\\s)Status:[ \\t]*(.+?)[ \\t]*$/im;

const statusMeta = (raw) => {
  const header = (raw ?? "").split(/\\n## /)[0] ?? "";
  const match = STATUS_LINE.exec(header);
  if (!match) return {};
  const value = (match[1] ?? "").trim();
  if (!value) return {};

  let depth = 0;
  let parenStart = -1;
  let cut = -1;
  let cutBy = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i] ?? "";
    if (ch === "(") {
      if (depth === 0 && parenStart === -1) parenStart = i;
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
    } else if (depth === 0 && cut === -1) {
      if ("—–;·".includes(ch)) {
        cut = i;
      } else if (ch === " " && /^by[\\s(]/i.test(value.slice(i + 1))) {
        cut = i;
        cutBy = true;
      }
    }
  }
  if (cut === -1) cut = value.length;

  const stopAt = Math.min(cut, parenStart === -1 ? value.length : parenStart);
  const status = value.slice(0, stopAt).replace(/\\s+/g, " ").trim().toLowerCase();
  if (!status) return {};
  const paren =
    parenStart === -1 ? undefined : /\\(([^)]*)\\)/.exec(value.slice(parenStart))?.[1]?.trim();
  const rest = (cut < value.length ? value.slice(cut) : "")
    .replace(/^\\s*[—–;·(]*\\s*/, "")
    .replace(/^by[\\s]+/i, "")
    .replace(/\\[([^\\]]*)\\]\\([^)]*\\)/g, "$1")
    .replace(/\\([^)]*\\)/g, " ")
    .replace(/\\s+/g, " ")
    .trim();
  const restNote = rest ? (cutBy ? \`by \${rest}\` : rest) : "";
  const statusNote = [restNote, paren].filter(Boolean).join(" — ");
  return { status, statusNote: statusNote || undefined };
};

export default {
  root: "../..",
  output: {
    data: "out",
    assets: "out/static",
    clean: true,
  },
  collections: {
    docs: defineCollection({
      name: "Doc",
      pattern: ["docs/**/*.md", "GLOSSARY.md", "plugins/*/docs/**/*.md", "!docs/plans/**"],
      schema: s.object({
        file: s.custom().transform(repoPath),
        source: s.custom().transform(() => {
          const pluginMatch = /^plugins\\/([^/]+)\\/docs\\//.exec(repoPath());
          return pluginMatch?.[1] ?? "app";
        }),
        path: s.custom().transform(() => {
          const within = repoPath()
            .replace(/^plugins\\/[^/]+\\/docs\\//, "")
            .replace(/^docs\\//, "");
          const withoutExtension = within.replace(/\\.(md|mdx)$/i, "");
          return isGlossary(withoutExtension) ? "glossary" : withoutExtension;
        }),
        slug: s.custom().transform(() => {
          const path = repoPath();
          const pluginMatch = /^plugins\\/([^/]+)\\/docs\\/(.+)\\.(md|mdx)$/i.exec(path);
          if (pluginMatch) return \`plugins/\${pluginMatch[1]}/\${pluginMatch[2]}\`;
          const withoutDocs = path.replace(/^docs\\//, "").replace(/\\.(md|mdx)$/i, "");
          return isGlossary(withoutDocs) ? "glossary" : withoutDocs;
        }),
        title: z
          .string()
          .optional()
          .transform((title) => {
            if (title) return title;
            if (isGlossary(repoPath().replace(/\\.(md|mdx)$/i, ""))) return "Glossary";
            return firstHeading(context().file.content ?? "") ?? prettify(context().file.path);
          }),
        description: z.string().optional(),
        tags: z.array(z.string()).default([]),
        order: z.number().default(100),
        status: z
          .string()
          .optional()
          .transform(() => statusMeta(context().file.content ?? "").status),
        statusNote: z
          .string()
          .optional()
          .transform(() => statusMeta(context().file.content ?? "").statusNote),
        raw: s.custom().transform(() => context().file.content),
        search: s.custom().transform(() =>
          (context().file.content ?? "")
            .replace(/\`\`\`[\\s\\S]*?\`\`\`/g, " ")
            .replace(/\`[^\`]*\`/g, " ")
            .replace(/!?\\[([^\\]]*)\\]\\([^)]*\\)/g, "$1")
            .replace(/^#{1,6}\\s+/gm, "")
            .replace(/[*_>|]/g, " ")
            .replace(/\\s+/g, " ")
            .trim(),
        ),
      }),
    }),
  },
};
`;

const writeConfigIfChanged = (configPath: string, source: string): void => {
  const existing = existsSync(configPath) ? readFileSync(configPath, "utf8") : undefined;
  if (existing === source) return;
  mkdirSync(join(configPath, ".."), { recursive: true });
  writeFileSync(configPath, source);
};

const resolveVeliteFrom = (configDir: string): string => {
  const workspaceRequire = createRequire(pathToFileURL(join(configDir, "package.json")).href);
  try {
    return workspaceRequire.resolve("velite");
  } catch (error) {
    throw new Error(
      `content "repository" compiles with velite, which is not resolvable from ${configDir} — ` +
        `add velite to the repository's devDependencies and reinstall ` +
        `(${error instanceof Error ? error.message : String(error)})`,
    );
  }
};

const compileScriptSource = (velitePath: string, configPath: string): string =>
  `const { build } = await import(${JSON.stringify(pathToFileURL(velitePath).href)});\n` +
  `await build({ config: ${JSON.stringify(configPath)}, clean: true });\n`;

const compileInChildProcess = async (input: {
  velitePath: string;
  configPath: string;
  scriptPath: string;
}): Promise<void> => {
  writeFileSync(input.scriptPath, compileScriptSource(input.velitePath, input.configPath));
  const result = await run(process.execPath, [input.scriptPath], { capture: true });
  if (result && result.exitCode !== 0) {
    const tail = [result.stdout, result.stderr].filter(Boolean).join("\n").trim().slice(-2000);
    throw new Error(`velite build failed:\n${tail || `exit code ${result.exitCode}`}`);
  }
};

export async function compileRepositoryCorpus(
  configDir: string,
  deps?: RepositoryCorpusDeps,
): Promise<RepositoryContentFile> {
  const contentDir = join(configDir, CONTENT_DIR);
  const configPath = join(contentDir, "velite.config.ts");
  writeConfigIfChanged(configPath, corpusConfigSource());

  const velitePath = deps?.resolveVelite
    ? deps.resolveVelite(configDir)
    : resolveVeliteFrom(configDir);
  if (deps?.compile) {
    await deps.compile({ velitePath, configPath });
  } else {
    await compileInChildProcess({
      velitePath,
      configPath,
      scriptPath: join(contentDir, "compile.mjs"),
    });
  }

  const artifactPath = join(contentDir, "out", `${COLLECTION}.json`);
  if (!existsSync(artifactPath)) {
    throw new Error(`velite did not emit the ${COLLECTION} collection at ${artifactPath}`);
  }
  return { path: `content/${COLLECTION}.json`, bytes: new Uint8Array(readFileSync(artifactPath)) };
}
