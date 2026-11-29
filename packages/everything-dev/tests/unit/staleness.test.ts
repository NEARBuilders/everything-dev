import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import type { StalenessFinding } from "../../src/contract";
import {
  checkEnvironmentStaleness,
  checkSiblingSessions,
  formatStalenessFinding,
  isBlockingStaleness,
} from "../../src/infra/staleness";

const tmpDirs: string[] = [];

const tmp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
};

const writeJson = (path: string, value: unknown): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value)}\n`);
};

const SINGLETON_CATALOG = {
  effect: "4.1.4",
  react: "19.3.1",
  "@orpc/client": "2.0.0-beta.45",
  zod: "4.0.0",
};

function makeWorkspace(catalog: Record<string, string> = SINGLETON_CATALOG): string {
  const root = tmp("staleness-root-");
  const catalogLines = Object.entries(catalog)
    .map(([name, version]) => `  "${name}": ${version}`)
    .join("\n");
  writeFileSync(
    join(root, "pnpm-workspace.yaml"),
    `packages:\n  - projects/*\ncatalog:\n${catalogLines}\n`,
  );
  writeJson(join(root, "projects", "app", "package.json"), { name: "app" });
  return root;
}

function makeFrameworkPackage(root: string, pkg: string, withCli: boolean): string {
  const dir = join(root, "packages", pkg);
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeJson(join(dir, "package.json"), { name: pkg, main: "./dist/index.mjs" });
  writeFileSync(join(dir, "src", "index.ts"), "export {};\n");
  writeFileSync(join(dir, "dist", "index.mjs"), "export {};\n");
  if (withCli) writeFileSync(join(dir, "dist", "cli.mjs"), "export {};\n");
  return dir;
}

function installCopy(base: string, pkg: string, version: string): void {
  writeJson(join(base, "node_modules", ...pkg.split("/"), "package.json"), {
    name: pkg,
    version,
  });
}

function installTsgoTree(root: string, patched: boolean): void {
  writeJson(join(root, "node_modules", "@typescript", "typescript-7.0.2", "package.json"), {
    name: "typescript",
    version: "7.0.2",
  });
  mkdirSync(join(root, "node_modules", "@typescript", "typescript-7.0.2", "lib"), {
    recursive: true,
  });
  writeFileSync(
    join(root, "node_modules", "@typescript", "typescript-7.0.2", "lib", "tsc"),
    "binary",
  );
  mkdirSync(join(root, "node_modules", "@oxlint", "binding-darwin-arm64"), { recursive: true });
  writeFileSync(
    join(root, "node_modules", "@oxlint", "binding-darwin-arm64", "index.node"),
    "binary",
  );
  mkdirSync(join(root, "node_modules", "@oxlint-tsgolint", "tsgolint-7.0.2001"), {
    recursive: true,
  });
  writeFileSync(
    join(root, "node_modules", "@oxlint-tsgolint", "tsgolint-7.0.2001", "tsgolint"),
    "binary",
  );
  if (patched) {
    writeFileSync(
      join(root, "node_modules", "@typescript", "typescript-7.0.2", "lib", "tsc.original"),
      "binary",
    );
    writeFileSync(
      join(root, "node_modules", "@oxlint", "binding-darwin-arm64", "index.node.original"),
      "binary",
    );
    writeFileSync(
      join(root, "node_modules", "@oxlint-tsgolint", "tsgolint-7.0.2001", "tsgolint.original"),
      "binary",
    );
  }
}

const withoutRegistry = (root: string) => ({ registryPath: join(root, "missing-registry.json") });

function expectKind<T extends StalenessFinding["kind"]>(
  findings: StalenessFinding[],
  kind: T,
): Extract<StalenessFinding, { kind: T }> {
  const finding = findings.find(
    (candidate): candidate is Extract<StalenessFinding, { kind: T }> => candidate.kind === kind,
  );
  if (!finding) throw new Error(`expected a ${kind} finding, got: ${JSON.stringify(findings)}`);
  return finding;
}

function makeFutureFile(root: string, segments: string[], offsetMs: number): void {
  const at = new Date(Date.now() + offsetMs);
  utimesSync(join(root, ...segments), at, at);
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("checkEnvironmentStaleness — nested singletons", () => {
  it("flags a workspace node_modules copy that shadows the hoisted singleton, with versions", async () => {
    const root = makeWorkspace();
    installCopy(root, "effect", "2.0.0");
    installCopy(join(root, "projects", "app"), "effect", "1.0.0");

    const report = await checkEnvironmentStaleness(root, withoutRegistry(root));
    const finding = expectKind(report.findings, "nested-singleton");
    expect(finding.pkg).toBe("effect");
    expect(finding.nestedVersion).toBe("1.0.0");
    expect(finding.rootVersion).toBe("2.0.0");
    expect(finding.workspace.endsWith(join("projects", "app"))).toBe(true);
    expect(finding.remediation).toContain("rm -rf");
    expect(finding.remediation).toContain(join("node_modules", "effect"));
    expect(finding.remediation).toContain("pnpm install");
    expect(isBlockingStaleness(finding)).toBe(true);
  });

  it("does not flag a workspace copy that resolves to the same real package (pnpm store link)", async () => {
    const root = makeWorkspace();
    installCopy(root, "effect", "2.0.0");
    installCopy(join(root, "projects", "app"), "effect", "2.0.0");
    rmSync(join(root, "projects", "app", "node_modules", "effect"), {
      recursive: true,
      force: true,
    });
    symlinkSync(
      join(root, "node_modules", "effect"),
      join(root, "projects", "app", "node_modules", "effect"),
      "dir",
    );

    const report = await checkEnvironmentStaleness(root, withoutRegistry(root));
    expect(report.findings).toEqual([]);
  });

  it("only inspects catalog singleton categories (non-singleton nested copies are ignored)", async () => {
    const root = makeWorkspace({ zod: "4.0.0" });
    installCopy(root, "zod", "4.0.0");
    installCopy(join(root, "projects", "app"), "zod", "3.0.0");

    const report = await checkEnvironmentStaleness(root, withoutRegistry(root));
    expect(report.findings).toEqual([]);
  });

  it("stays quiet when only one side of the comparison exists", async () => {
    const root = makeWorkspace();
    installCopy(join(root, "projects", "app"), "effect", "1.0.0");

    const report = await checkEnvironmentStaleness(root, withoutRegistry(root));
    expect(report.findings).toEqual([]);
  });
});

describe("checkEnvironmentStaleness — stale dist", () => {
  it("flags stale framework dists for both packages with the build remediation", async () => {
    const root = makeWorkspace();
    makeFrameworkPackage(root, "everything-dev", true);
    makeFrameworkPackage(root, "every-plugin", false);
    makeFutureFile(root, ["packages", "everything-dev", "src", "index.ts"], 60_000);
    makeFutureFile(root, ["packages", "every-plugin", "src", "index.ts"], 60_000);

    const report = await checkEnvironmentStaleness(root, withoutRegistry(root));
    const blocking = report.findings.filter(isBlockingStaleness);
    expect(blocking).toHaveLength(2);
    const kinds = blocking.map((finding) =>
      finding.kind === "stale-dist" ? finding.pkg : finding.kind,
    );
    expect(kinds).toContain("everything-dev");
    expect(kinds).toContain("every-plugin");
    for (const finding of blocking) {
      expect(finding.remediation).toContain("pnpm run build");
    }
  });

  it("stays quiet when both framework dists are fresh", async () => {
    const root = makeWorkspace();
    makeFrameworkPackage(root, "everything-dev", true);
    makeFrameworkPackage(root, "every-plugin", false);

    const report = await checkEnvironmentStaleness(root, withoutRegistry(root));
    expect(report.findings.filter(isBlockingStaleness)).toEqual([]);
  });
});

describe("checkEnvironmentStaleness — stale CLI binary", () => {
  it("warns (non-blocking) when the bos binary predates the newest source", async () => {
    const root = makeWorkspace();
    makeFrameworkPackage(root, "everything-dev", true);
    makeFutureFile(root, ["packages", "everything-dev", "src", "index.ts"], 120_000);

    const report = await checkEnvironmentStaleness(root, withoutRegistry(root));
    const finding = expectKind(report.findings, "stale-cli-binary");
    expect(finding.note).toContain("bos binary");
    expect(finding.note).toContain("predates the newest source");
    expect(finding.remediation).toContain("pnpm run build");
    expect(isBlockingStaleness(finding)).toBe(false);
  });

  it("warns when the bos binary is missing entirely", async () => {
    const root = makeWorkspace();
    makeFrameworkPackage(root, "everything-dev", true);
    rmSync(join(root, "packages", "everything-dev", "dist", "cli.mjs"));

    const report = await checkEnvironmentStaleness(root, withoutRegistry(root));
    const finding = expectKind(report.findings, "stale-cli-binary");
    expect(finding.note).toContain("is missing");
    expect(report.findings.filter(isBlockingStaleness)).toEqual([]);
  });
});

describe("checkEnvironmentStaleness — tsgo patch drift", () => {
  it("flags drift when the prepare-managed patch markers are absent from installed binaries", async () => {
    const root = makeWorkspace();
    installTsgoTree(root, false);

    const report = await checkEnvironmentStaleness(root, withoutRegistry(root));
    const finding = expectKind(report.findings, "tsgo-patch-drift");
    expect(finding.note).toContain("effect-tsgo patch");
    expect(finding.remediation).toBe("pnpm run prepare");
    expect(isBlockingStaleness(finding)).toBe(false);
  });

  it("stays quiet when the patch markers are present", async () => {
    const root = makeWorkspace();
    installTsgoTree(root, true);

    const report = await checkEnvironmentStaleness(root, withoutRegistry(root));
    expect(report.findings).toEqual([]);
  });

  it("stays quiet when the toolchain is not installed at all", async () => {
    const root = makeWorkspace();

    const report = await checkEnvironmentStaleness(root, withoutRegistry(root));
    expect(report.findings).toEqual([]);
  });
});

describe("checkSiblingSessions — sibling-session typegen race", () => {
  it("warns on a live registry session inside the workspace and skips dead or outside ones", async () => {
    const root = makeWorkspace();
    const outside = tmp("staleness-outside-");
    const inside = join(root, "projects", "app");
    const liveEntry = {
      pid: process.ppid,
      configDir: inside,
      role: "standalone",
      ports: {},
      startedAt: 1,
      description: "bos dev",
    };
    const registryPath = join(root, "registry.json");
    writeJson(registryPath, [
      liveEntry,
      { ...liveEntry, configDir: outside },
      { ...liveEntry, processStart: "proc:999999" },
    ]);

    const findings = checkSiblingSessions(root, { registryPath });
    expect(findings).toHaveLength(1);
    const finding = expectKind(findings, "sibling-session");
    expect(finding.pid).toBe(process.ppid);
    expect(finding.configDir).toBe(inside);
    expect(finding.remediation).toContain("bos kill");

    const report = await checkEnvironmentStaleness(root, { registryPath });
    expect(expectKind(report.findings, "sibling-session").configDir).toBe(inside);
  });

  it("returns nothing for a missing or malformed registry file", () => {
    const root = makeWorkspace();
    expect(checkSiblingSessions(root, withoutRegistry(root))).toEqual([]);

    const registryPath = join(root, "registry.json");
    writeFileSync(registryPath, "not json");
    expect(checkSiblingSessions(root, { registryPath })).toEqual([]);
  });
});

describe("staleness classification and formatting", () => {
  it("classifies nested-singleton and stale-dist as blocking, the rest as warnings, and always prints the remediation", () => {
    const findings: StalenessFinding[] = [
      {
        kind: "nested-singleton",
        workspace: "/w/projects/app",
        pkg: "effect",
        nestedVersion: "1.0.0",
        rootVersion: "2.0.0",
        remediation: "rm -rf /w/projects/app/node_modules/effect && pnpm install",
      },
      { kind: "stale-dist", pkg: "every-plugin", remediation: "pnpm run build" },
      { kind: "stale-cli-binary", note: "old binary", remediation: "pnpm run build" },
      { kind: "tsgo-patch-drift", note: "unpatched toolchain", remediation: "pnpm run prepare" },
      {
        kind: "sibling-session",
        pid: 42,
        configDir: "/w/projects/app",
        note: "session 42",
        remediation: "bos kill",
      },
    ];

    expect(findings.filter(isBlockingStaleness).map((finding) => finding.kind)).toEqual([
      "nested-singleton",
      "stale-dist",
    ]);
    for (const finding of findings) {
      expect(formatStalenessFinding(finding)).toContain(finding.remediation);
    }
    expect(formatStalenessFinding(findings[0])).toContain("1.0.0");
    expect(formatStalenessFinding(findings[0])).toContain("2.0.0");
  });
});
