import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execa } from "execa";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO_ROOT = join(import.meta.dirname, "../../../..");
const CLI = join(REPO_ROOT, "packages/everything-dev/dist/cli.mjs");
const STUB_KEY = "ed25519:0000000000000000000000000000000000000000000000000000000000000000";

describe.skipIf(process.env.CI !== "true" && !process.env.BOS_SMOKE)(
  "dist CLI smoke (built dist/cli.mjs; TEST-04: boots the BUILT dist so the stale-dist crash class has a tripwire; needs the workspace link, so CI/BOS_SMOKE only)",
  () => {
    let projectDir: string;

    beforeAll(() => {
      mkdirSync(join(REPO_ROOT, ".bos"), { recursive: true });
      projectDir = mkdtempSync(join(REPO_ROOT, ".bos", "dist-cli-smoke-"));
      writeFileSync(
        join(projectDir, "bos.app.ts"),
        [
          'import { API, App, UI } from "everything-dev/descriptor";',
          "",
          "export default App({",
          '  name: "smoke-probe.test",',
          '  account: "smoke-probe.testnet",',
          '  domain: "smoke-probe.test",',
          '  host: { path: "host" },',
          '  ui: UI({ path: "ui" }),',
          '  api: API({ path: "api" }),',
          "});",
          "",
        ].join("\n"),
      );
    });

    afterAll(() => {
      rmSync(projectDir, { recursive: true, force: true });
    });

    it("--help exits 0 and names the publish command", async () => {
      const result = await execa("node", [CLI, "--help"], { cwd: tmpdir() });
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("publish");
    }, 60_000);

    it("config exits 0 and prints the loaded account", async () => {
      const result = await execa("node", [CLI, "config"], { cwd: projectDir });
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("smoke-probe.testnet");
    }, 60_000);

    it("publish --dry-run with a stub key exits 0 without broadcasting", async () => {
      const result = await execa("node", [CLI, "publish", "--dry-run"], {
        cwd: projectDir,
        env: { ...process.env, NEAR_PRIVATE_KEY: STUB_KEY },
      });
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("Dry run complete");
      expect(result.stdout).toContain("smoke-probe.testnet");
    }, 120_000);
  },
);
