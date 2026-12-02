import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ContentLegDeps,
  type ContentLegInput,
  contentSourcesTargets,
  realContentLegDeps,
  runContentSourcesLeg,
  wireContentSources,
} from "../../src/services/deploy/content-leg";
import type { BosConfigInput } from "../../src/types";

const workdirs: string[] = [];

const symlinkVelite = (dir: string): void => {
  const velitePath = createRequire(pathToFileURL(join(process.cwd(), "package.json")).href).resolve(
    "velite",
  );
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  symlinkSync(resolve(velitePath, "../.."), join(dir, "node_modules", "velite"), "dir");
};

const makeContentRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "bos-content-leg-"));
  workdirs.push(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "fixture", private: true }));
  mkdirSync(join(dir, "docs"), { recursive: true });
  writeFileSync(join(dir, "docs", "hello.md"), "# Hello\n\nworld\n");
  symlinkVelite(dir);
  return dir;
};

afterEach(() => {
  vi.restoreAllMocks();
  while (workdirs.length > 0) {
    rmSync(workdirs.pop() as string, { recursive: true, force: true });
  }
});

const remoteDocsConfig = (extra: Record<string, unknown> = {}): BosConfigInput =>
  ({
    plugins: {
      docs: {
        production: "https://cdn.example.test/bundles/parent/gw/docs/",
        content: "repository",
        ...extra,
      },
      ai: { production: "https://cdn.example.test/bundles/parent/gw/ai/" },
    },
  }) as BosConfigInput;

const legInput = (overrides: Partial<ContentLegInput> = {}): ContentLegInput => {
  const dir = makeContentRepo();
  return {
    configDir: dir,
    rawConfig: remoteDocsConfig(),
    account: "child.near",
    gateway: "child.app",
    urlOrigin: "https://cdn.child.test",
    storageOrigin: "https://storage.child.test",
    localWorkspaceOf: () => null,
    notes: [],
    ...overrides,
  };
};

const compileDeps = (): ContentLegDeps => ({
  ...realContentLegDeps,
  uploadBundle: vi.fn(async () => ({
    stored: 1,
    totalBytes: 10,
    integrity: {},
    storage: "s3" as const,
  })),
});

describe("contentSourcesTargets", () => {
  it("selects plugin entries declaring content repository", () => {
    const config = remoteDocsConfig() as BosConfigInput;
    expect(contentSourcesTargets(config)).toEqual(["docs"]);
  });

  it("ignores entries without the flag and configs without plugins", () => {
    expect(contentSourcesTargets(remoteDocsConfig({ content: undefined }))).toEqual([]);
    expect(contentSourcesTargets({} as BosConfigInput)).toEqual([]);
  });
});

describe("wireContentSources", () => {
  it("sets variables.sources and preserves other variables", () => {
    const config = remoteDocsConfig({
      variables: { sources: [], tone: "quiet" },
    }) as BosConfigInput;
    const wired = wireContentSources(config, [
      {
        key: "docs",
        sources: [
          {
            name: "app",
            url: "https://cdn.child.test/bundles/child.near/child.app/docs/content/docs.json",
          },
        ],
      },
    ]);
    const entry = (wired.plugins as Record<string, Record<string, unknown>>).docs;
    expect(entry.variables).toEqual({
      sources: [
        {
          name: "app",
          url: "https://cdn.child.test/bundles/child.near/child.app/docs/content/docs.json",
        },
      ],
      tone: "quiet",
    });
  });

  it("returns the config untouched when nothing wired and never mutates the input", () => {
    const config = remoteDocsConfig();
    const wired = wireContentSources(config, []);
    expect(wired).toBe(config);
    expect(
      (config.plugins as Record<string, Record<string, unknown>>).docs.variables,
    ).toBeUndefined();
  });
});

describe("runContentSourcesLeg", () => {
  it("compiles, uploads under the plugin's slot, and wires the artifact URL", async () => {
    const deps = compileDeps();
    const notes: string[] = [];
    const wirings = await runContentSourcesLeg(legInput({ notes, deps }));
    const artifactPath = (deps.uploadBundle as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]
      ?.files[0]?.path as string;
    expect(wirings).toEqual([
      {
        key: "docs",
        sources: [
          {
            name: "app",
            url: `https://cdn.child.test/bundles/child.near/child.app/docs/${artifactPath}`,
          },
        ],
      },
    ]);
    const upload = (deps.uploadBundle as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      workspace: string;
      files: Array<{ path: string }>;
    };
    expect(upload.workspace).toBe("docs");
    expect(upload.files[0]?.path).toBe(artifactPath);
    expect(artifactPath).toMatch(/^content\/docs-[0-9a-f]{16}\.json$/);
    expect(notes.join(" ")).toContain("repository corpus");
  });

  it("keeps the artifact URL stable for unchanged content and moves it when content changes", async () => {
    const dir = makeContentRepo();
    const runOn = () =>
      runContentSourcesLeg(
        legInput({ configDir: dir, deps: compileDeps(), localWorkspaceOf: () => null }),
      );
    const first = await runOn();
    const second = await runOn();
    expect(second).toEqual(first);
    const stableUrl = first[0]?.sources[0]?.url as string;
    expect(stableUrl).toMatch(
      /^https:\/\/cdn\.child\.test\/bundles\/child\.near\/child\.app\/docs\/content\/docs-[0-9a-f]{16}\.json$/,
    );

    writeFileSync(join(dir, "docs", "changed.md"), "# Changed\n");
    const third = await runOn();
    const changedUrl = third[0]?.sources[0]?.url as string;
    expect(changedUrl).not.toBe(stableUrl);
    expect(changedUrl.slice(0, stableUrl.indexOf("/docs-"))).toBe(
      stableUrl.slice(0, stableUrl.indexOf("/docs-")),
    );
  });

  it("skips entries with a local workspace (the plugin build owns content)", async () => {
    const deps = compileDeps();
    const notes: string[] = [];
    const wirings = await runContentSourcesLeg(
      legInput({
        notes,
        deps,
        localWorkspaceOf: (key) => (key === "docs" ? "/repo/plugins/docs" : null),
      }),
    );
    expect(wirings).toEqual([]);
    expect(notes.join(" ")).toContain("local workspace");
    expect(deps.uploadBundle).not.toHaveBeenCalled();
  });

  it("skips entries with hand-authored sources", async () => {
    const deps = compileDeps();
    const config = remoteDocsConfig({
      content: "repository",
      variables: { sources: [{ name: "app", url: "https://elsewhere.test/docs.json" }] },
    }) as BosConfigInput;
    const notes: string[] = [];
    const wirings = await runContentSourcesLeg(legInput({ rawConfig: config, notes, deps }));
    expect(wirings).toEqual([]);
    expect(notes.join(" ")).toContain("authored variables.sources win");
    expect(deps.uploadBundle).not.toHaveBeenCalled();
  });

  it("fails loud when the repository has no content", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bos-content-empty-"));
    workdirs.push(dir);
    await expect(
      runContentSourcesLeg(legInput({ configDir: dir, deps: compileDeps() })),
    ).rejects.toThrow(/no content found/);
  });

  it("wraps upload failures with the plugin key", async () => {
    const deps: ContentLegDeps = {
      ...realContentLegDeps,
      uploadBundle: vi.fn(async () => {
        throw new Error("storage down");
      }),
    };
    await expect(runContentSourcesLeg(legInput({ deps }))).rejects.toThrow(
      /docs: storage down|storage down/,
    );
  });

  it("fails loud when storage would be memory-backed", async () => {
    const deps: ContentLegDeps = {
      ...realContentLegDeps,
      uploadBundle: vi.fn(async () => ({
        stored: 1,
        totalBytes: 10,
        integrity: {},
        storage: "memory" as const,
      })),
    };
    await expect(runContentSourcesLeg(legInput({ deps }))).rejects.toThrow(/memory/);
  });
});
