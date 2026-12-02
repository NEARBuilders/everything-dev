import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  compileRepositoryCorpus,
  hasRepositoryContent,
} from "../../src/services/content/repository-corpus";

const canResolveVelite = (): boolean => {
  try {
    createRequire(pathToFileURL(join(process.cwd(), "package.json")).href).resolve("velite");
    return true;
  } catch {
    return false;
  }
};

const veliteResolvable = canResolveVelite();

const workdirs: string[] = [];

const makeFixtureRepo = (layout: {
  docs?: string[];
  glossary?: boolean;
  pluginDocs?: string[];
}): string => {
  const dir = mkdtempSync(join(tmpdir(), "bos-corpus-"));
  workdirs.push(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "fixture", private: true }));
  for (const [dirPath, content] of [
    ...(layout.docs ?? []).map((doc) => [`docs/${doc}.md`, `# ${doc}\n\nbody text here`]),
    ...(layout.pluginDocs ?? []).map((doc) => [
      `plugins/demo/docs/${doc}.md`,
      `# ${doc}\n\nplugin body`,
    ]),
  ] as Array<[string, string]>) {
    mkdirSync(join(dir, dirPath, ".."), { recursive: true });
    writeFileSync(join(dir, dirPath), content);
  }
  if (layout.glossary) {
    writeFileSync(join(dir, "GLOSSARY.md"), "# Glossary\n\n- term: definition\n");
  }
  const realVelite = createRequire(pathToFileURL(join(process.cwd(), "package.json")).href).resolve(
    "velite",
  );
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  symlinkSync(resolve(realVelite, "../.."), join(dir, "node_modules", "velite"), "dir");
  return dir;
};

afterEach(() => {
  while (workdirs.length > 0) {
    rmSync(workdirs.pop() as string, { recursive: true, force: true });
  }
});

describe("hasRepositoryContent", () => {
  it("detects a docs tree, the glossary, and plugin docs dirs", () => {
    const dir = mkdtempSync(join(tmpdir(), "bos-detect-"));
    workdirs.push(dir);
    expect(hasRepositoryContent(dir)).toBe(false);
    mkdirSync(join(dir, "docs"));
    expect(hasRepositoryContent(dir)).toBe(true);
  });

  it("detects GLOSSARY.md and plugins/*/docs", () => {
    const dir = mkdtempSync(join(tmpdir(), "bos-detect-"));
    workdirs.push(dir);
    writeFileSync(join(dir, "GLOSSARY.md"), "# Glossary");
    expect(hasRepositoryContent(dir)).toBe(true);
    rmSync(join(dir, "GLOSSARY.md"));
    mkdirSync(join(dir, "plugins", "demo", "docs"), { recursive: true });
    expect(hasRepositoryContent(dir)).toBe(true);
  });
});

describe("compileRepositoryCorpus", { skip: !veliteResolvable }, () => {
  it("compiles the repository markdown into a mount-qualified collection", async () => {
    const dir = makeFixtureRepo({
      docs: ["adr/0001-choice"],
      glossary: true,
      pluginDocs: ["install"],
    });
    const artifact = await compileRepositoryCorpus(dir);
    expect(artifact.path).toBe("content/docs.json");

    const records = JSON.parse(new TextDecoder().decode(artifact.bytes)) as Array<{
      slug: string;
      source: string;
      title: string;
      raw: string;
    }>;
    const bySlug = new Map(records.map((entry) => [entry.slug, entry]));
    expect(bySlug.get("adr/0001-choice")?.source).toBe("app");
    expect(bySlug.get("adr/0001-choice")?.title).toBe("adr/0001-choice");
    expect(bySlug.get("glossary")?.title).toBe("Glossary");
    expect(bySlug.get("plugins/demo/install")?.source).toBe("demo");
    expect(bySlug.get("plugins/demo/install")?.raw).toContain("plugin body");
  });

  it("emits the corpus under .bos/content and is rerun-safe", async () => {
    const dir = makeFixtureRepo({ docs: ["hello"] });
    await compileRepositoryCorpus(dir);
    const contentDir = join(dir, ".bos", "content");
    expect(readdirSync(contentDir)).toContain("velite.config.ts");
    expect(readdirSync(join(contentDir, "out"))).toContain("docs.json");
    await compileRepositoryCorpus(dir);
    expect(readdirSync(join(contentDir, "out"))).toContain("docs.json");
  });

  it("fails loud when velite cannot be resolved from the composing repository", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bos-novellite-"));
    workdirs.push(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "fixture", private: true }));
    mkdirSync(join(dir, "docs"), { recursive: true });
    writeFileSync(join(dir, "docs", "hello.md"), "# Hello\n");
    await expect(compileRepositoryCorpus(dir)).rejects.toThrow(
      /add velite to the repository's devDependencies/,
    );
  });
});
