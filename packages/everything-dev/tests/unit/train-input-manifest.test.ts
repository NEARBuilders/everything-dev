import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import {
  contentHashStalenessOracle,
  resolveMemberInputs,
  type StalenessVerdict,
  type WorkspaceMember,
} from "../../src/services/workspace/workspace";

const tmpDirs: string[] = [];

const tmp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
};

const write = (root: string, relPath: string, contents = "export {};\n"): void => {
  const path = join(root, relPath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
};

const writeTsconfig = (
  root: string,
  config: Record<string, unknown>,
  name = "tsconfig.json",
): void => {
  write(root, name, `${JSON.stringify(config)}\n`);
};

const memberIn = (dir: string): WorkspaceMember => ({ name: "a", dir, localDeps: [] });

function makePackageDir(): string {
  const dir = tmp("train-inputs-pkg-");
  write(dir, "package.json", `${JSON.stringify({ name: "a", module: "dist/index.mjs" })}\n`);
  write(dir, "src/index.ts", "export const a = 1;\n");
  return dir;
}

function makeInputFixture(): string {
  const dir = makePackageDir();
  writeTsconfig(dir, { include: ["src/**/*"], exclude: ["node_modules", "dist"] });
  write(dir, "README.md", "# fixture\n");
  write(dir, "CHANGELOG.md", "# changes\n");
  write(dir, "dist/index.mjs", "export const a = 1;\n");
  return dir;
}

async function judged(
  oracle: { judge?: (member: WorkspaceMember) => Promise<StalenessVerdict> },
  member: WorkspaceMember,
): Promise<StalenessVerdict> {
  const verdict = await oracle.judge?.(member);
  if (!verdict) throw new Error("oracle under test must implement judge");
  return verdict;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    chmodSync(dir, 0o755, { recursive: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("resolveMemberInputs", () => {
  it("resolves tsconfig include globs to the source set plus package.json and the tsconfig chain", () => {
    const dir = makePackageDir();
    writeTsconfig(dir, { include: ["src/**/*"] });
    write(dir, "src/nested/deep.ts");
    write(dir, "README.md", "# readme\n");

    expect(resolveMemberInputs(memberIn(dir))).toEqual([
      "package.json",
      "src/index.ts",
      "src/nested/deep.ts",
      "tsconfig.json",
    ]);
  });

  it("expands a bare-directory include to the files under it", () => {
    const dir = makePackageDir();
    writeTsconfig(dir, { include: ["src"] });
    write(dir, "src/nested/deep.ts");

    expect(resolveMemberInputs(memberIn(dir))).toEqual([
      "package.json",
      "src/index.ts",
      "src/nested/deep.ts",
      "tsconfig.json",
    ]);
  });

  it("lets exclude beat include", () => {
    const dir = makePackageDir();
    writeTsconfig(dir, { include: ["src/**/*"], exclude: ["src/nested"] });
    write(dir, "src/nested/deep.ts");

    expect(resolveMemberInputs(memberIn(dir))).toEqual([
      "package.json",
      "src/index.ts",
      "tsconfig.json",
    ]);
  });

  it("lists files-array entries verbatim and leaves unlisted files out", () => {
    const dir = makePackageDir();
    writeTsconfig(dir, { files: ["src/a.ts", "src/entry.ts"] });
    write(dir, "src/a.ts");
    write(dir, "src/entry.ts");
    write(dir, "src/stray.ts");

    expect(resolveMemberInputs(memberIn(dir))).toEqual([
      "package.json",
      "src/a.ts",
      "src/entry.ts",
      "tsconfig.json",
    ]);
  });

  it("inherits include from an extends parent when the child declares none", () => {
    const dir = makePackageDir();
    writeTsconfig(dir, { include: ["lib/**/*"] }, "tsconfig.base.json");
    writeTsconfig(dir, { extends: "./tsconfig.base.json" });
    write(dir, "lib/legacy.ts");

    expect(resolveMemberInputs(memberIn(dir))).toEqual([
      "lib/legacy.ts",
      "package.json",
      "tsconfig.base.json",
      "tsconfig.json",
    ]);
  });

  it("a child include overrides the parent include wholesale", () => {
    const dir = makePackageDir();
    writeTsconfig(dir, { include: ["lib/**/*"] }, "tsconfig.base.json");
    writeTsconfig(dir, { extends: "./tsconfig.base.json", include: ["src/**/*"] });
    write(dir, "lib/legacy.ts");

    expect(resolveMemberInputs(memberIn(dir))).toEqual([
      "package.json",
      "src/index.ts",
      "tsconfig.base.json",
      "tsconfig.json",
    ]);
  });

  it("resolves parent include globs relative to the parent config's own directory", () => {
    const root = tmp("train-inputs-root-");
    const pkg = join(root, "pkg");
    write(pkg, "package.json", `${JSON.stringify({ name: "a" })}\n`);
    write(pkg, "src/index.ts");
    writeTsconfig(root, { include: ["shared/**/*"] }, "tsconfig.base.json");
    writeTsconfig(pkg, { extends: "../tsconfig.base.json" });
    write(root, "shared/x.ts");

    const inputs = resolveMemberInputs(memberIn(pkg));

    expect(inputs).toContain("../shared/x.ts");
    expect(inputs).toContain("../tsconfig.base.json");
    expect(inputs).not.toContain("src/index.ts");
  });

  it("falls back to src when the tsconfig is missing", () => {
    const dir = makePackageDir();

    expect(resolveMemberInputs(memberIn(dir))).toEqual(["package.json", "src/index.ts"]);
  });

  it("falls back to src when the tsconfig is unreadable and still hashes its bytes", () => {
    const dir = makePackageDir();
    write(dir, "tsconfig.json", "{ not json");

    expect(resolveMemberInputs(memberIn(dir))).toEqual([
      "package.json",
      "src/index.ts",
      "tsconfig.json",
    ]);
  });

  it("falls back to src when the extends chain is broken and still hashes the tsconfig bytes", () => {
    const dir = makePackageDir();
    writeTsconfig(dir, { extends: "./does-not-exist.json" });

    expect(resolveMemberInputs(memberIn(dir))).toEqual([
      "package.json",
      "src/index.ts",
      "tsconfig.json",
    ]);
  });

  it("drops generated src declaration strays from the resolved set", () => {
    const dir = makePackageDir();
    writeTsconfig(dir, { include: ["src/**/*"] });
    write(dir, "src/api.d.ts");
    write(dir, "src/generated/types.d.ts");

    const inputs = resolveMemberInputs(memberIn(dir));

    expect(inputs).toEqual(["package.json", "src/index.ts", "tsconfig.json"]);
  });

  it("excludes dist, node_modules, and local state dirs regardless of the tsconfig globs", () => {
    const dir = makePackageDir();
    writeTsconfig(dir, { include: ["**/*"] });
    write(dir, "dist/out.mjs");
    write(dir, "node_modules/pkg/index.js");
    write(dir, ".bos/cache.json");
    write(dir, ".turbo/cache");
    write(dir, ".next/cache");
    write(dir, "tsconfig.tsbuildinfo");

    const inputs = resolveMemberInputs(memberIn(dir));

    expect(inputs).toContain("src/index.ts");
    expect(inputs.some((input) => input.startsWith("dist/"))).toBe(false);
    expect(inputs.some((input) => input.startsWith("node_modules/"))).toBe(false);
    expect(inputs.some((input) => input.startsWith(".bos/"))).toBe(false);
    expect(inputs.some((input) => input.startsWith(".turbo/"))).toBe(false);
    expect(inputs.some((input) => input.startsWith(".next/"))).toBe(false);
    expect(inputs).not.toContain("tsconfig.tsbuildinfo");
  });

  it("includes the build configs the member consumes when present", () => {
    const dir = makePackageDir();
    write(dir, "tsdown.config.ts");
    write(dir, "tsup.config.ts");
    write(dir, "rsbuild.config.ts");
    write(dir, "rspack.config.mjs");
    write(dir, ".every-plugin/rspack.config.generated.mjs");
    write(dir, "build.config.ts");
    write(dir, "drizzle.config.ts");
    write(dir, "velite.config.ts");

    const inputs = resolveMemberInputs(memberIn(dir));

    expect(inputs).toEqual(
      expect.arrayContaining([
        "tsdown.config.ts",
        "tsup.config.ts",
        "rsbuild.config.ts",
        "rspack.config.mjs",
        ".every-plugin/rspack.config.generated.mjs",
        "build.config.ts",
        "drizzle.config.ts",
        "velite.config.ts",
      ]),
    );
  });
});

describe("content-hash oracle over input manifests", () => {
  it("stays fresh when README, CHANGELOG, or tests change", async () => {
    const dir = makeInputFixture();
    const member = memberIn(dir);
    const oracle = contentHashStalenessOracle(tmp("train-inputs-cache-"), [member]);
    await oracle.recordBuilt?.(member);

    write(dir, "README.md", "# changed\n");
    write(dir, "CHANGELOG.md", "# changed\n");
    write(dir, "tests/a.test.ts", "it('x', () => {});\n");

    expect(await oracle.isStale(member)).toBe(false);
  });

  it("goes stale when a globs-matched source file changes", async () => {
    const dir = makeInputFixture();
    const member = memberIn(dir);
    const oracle = contentHashStalenessOracle(tmp("train-inputs-cache-"), [member]);
    await oracle.recordBuilt?.(member);

    write(dir, "src/index.ts", "export const a = 2;\n");

    const verdict = await judged(oracle, member);
    expect(verdict.stale).toBe(true);
    expect(verdict.reason).toBe("input-hash-mismatch");
  });

  it("goes stale when package.json changes", async () => {
    const dir = makeInputFixture();
    const member = memberIn(dir);
    const oracle = contentHashStalenessOracle(tmp("train-inputs-cache-"), [member]);
    await oracle.recordBuilt?.(member);

    write(
      dir,
      "package.json",
      `${JSON.stringify({ name: "a", module: "dist/index.mjs", version: "2.0.0" })}\n`,
    );

    expect(await oracle.isStale(member)).toBe(true);
  });

  it("goes stale when a build config the member consumes changes", async () => {
    const dir = makeInputFixture();
    const member = memberIn(dir);
    write(dir, "tsdown.config.ts", "export default {};\n");
    const oracle = contentHashStalenessOracle(tmp("train-inputs-cache-"), [member]);
    await oracle.recordBuilt?.(member);

    write(dir, "tsdown.config.ts", "export default { dts: true };\n");

    expect(await oracle.isStale(member)).toBe(true);
  });

  it("still lets the env key participate in the input hash", async () => {
    const dir = makeInputFixture();
    const member = memberIn(dir);
    const cacheRoot = tmp("train-inputs-cache-");
    await contentHashStalenessOracle(cacheRoot, [member]).recordBuilt?.(member);

    const previousDeploy = process.env.DEPLOY;
    process.env.DEPLOY = "true";
    try {
      const verdict = await judged(contentHashStalenessOracle(cacheRoot, [member]), member);
      expect(verdict.stale).toBe(true);
      expect(verdict.reason).toBe("input-hash-mismatch");
    } finally {
      if (previousDeploy === undefined) delete process.env.DEPLOY;
      else process.env.DEPLOY = previousDeploy;
    }
  });

  it("judges stale when the tsconfig is deleted mid-cycle", async () => {
    const dir = makeInputFixture();
    const member = memberIn(dir);
    const oracle = contentHashStalenessOracle(tmp("train-inputs-cache-"), [member]);
    await oracle.recordBuilt?.(member);

    rmSync(join(dir, "tsconfig.json"));

    const verdict = await judged(oracle, member);
    expect(verdict.stale).toBe(true);
    expect(verdict.reason).toBe("input-hash-mismatch");
  });

  it("judges stale when an input file cannot be read on the rehash path", async () => {
    const dir = makeInputFixture();
    const member = memberIn(dir);
    const oracle = contentHashStalenessOracle(tmp("train-inputs-cache-"), [member]);
    await oracle.recordBuilt?.(member);

    const target = join(dir, "src", "index.ts");
    const future = new Date(Date.now() + 60_000);
    utimesSync(target, future, future);
    chmodSync(target, 0o000);
    try {
      expect(await oracle.isStale(member)).toBe(true);
    } finally {
      chmodSync(target, 0o644);
    }
  });

  it("records only input files in the stats manifest", async () => {
    const dir = makeInputFixture();
    const member = memberIn(dir);
    const cacheRoot = tmp("train-inputs-cache-");
    await contentHashStalenessOracle(cacheRoot, [member]).recordBuilt?.(member);

    const cache = JSON.parse(readFileSync(join(cacheRoot, ".bos", "build-cache.json"), "utf8")) as {
      members: Record<string, { files?: Record<string, [number, number]> }>;
    };
    const files = cache.members.a?.files ?? {};

    expect(Object.keys(files).sort()).toEqual(["package.json", "src/index.ts", "tsconfig.json"]);
    expect(files["README.md"]).toBeUndefined();
    expect(files["dist/index.mjs"]).toBeUndefined();
  });

  it("stays fresh across a full rehash when only stats drifted on unchanged inputs", async () => {
    const dir = makeInputFixture();
    const member = memberIn(dir);
    const oracle = contentHashStalenessOracle(tmp("train-inputs-cache-"), [member]);
    await oracle.recordBuilt?.(member);

    const future = new Date(Date.now() + 60_000);
    utimesSync(join(dir, "src", "index.ts"), future, future);

    const verdict = await judged(oracle, member);
    expect(verdict).toEqual({ stale: false, reason: null, oracle: "content-hash" });
  });
});
