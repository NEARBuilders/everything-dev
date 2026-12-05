import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  convertChildConfigToAppForm,
  personalizeConfig,
  scaffoldMinimalProject,
} from "../../src/cli/init";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const CATALOG = { "everything-dev": "1.0.0", "every-plugin": "1.0.0" };
const REPO_ROOT = join(import.meta.dirname, "../../../..");

const newChildDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "init-ui-stamping-"));
  tempDirs.push(dir);
  return dir;
};

describe("init stamps authoring intent for the copied ui workspace", () => {
  it('scaffoldMinimalProject stamps ui: { path: "ui" } for a published pathless parent ui', async () => {
    const dir = newChildDir();
    await scaffoldMinimalProject(
      dir,
      {
        account: "parent.near",
        domain: "parent.dev",
        app: {
          ui: { production: "https://cdn.example.test/ui/", integrity: "sha256-ui" },
          api: { production: "https://cdn.example.test/api/" },
        },
      },
      {
        extendsAccount: "parent.near",
        extendsGateway: "parent.dev",
        overrides: ["ui", "api"],
        catalog: CATALOG,
      },
    );

    await convertChildConfigToAppForm(dir);
    const authored = readFileSync(join(dir, "bos.app.ts"), "utf-8");
    expect(authored).toContain("ui:");
    expect(authored).toContain('path: "ui"');
    expect(authored).toContain("api:");
  });

  it("keeps a parent ui entry that already carries its own local ref", async () => {
    const dir = newChildDir();
    await scaffoldMinimalProject(
      dir,
      {
        account: "parent.near",
        domain: "parent.dev",
        app: {
          ui: { development: "local:custom-ui" },
        },
      },
      {
        extendsAccount: "parent.near",
        extendsGateway: "parent.dev",
        overrides: ["ui"],
        catalog: CATALOG,
      },
    );

    await convertChildConfigToAppForm(dir);
    const authored = readFileSync(join(dir, "bos.app.ts"), "utf-8");
    expect(authored).toContain('path: "custom-ui"');
    expect(authored).not.toContain('path: "ui"');
  });

  it("personalizeConfig stamps the ui entry when the ui workspace exists", async () => {
    const dir = newChildDir();
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(
      join(dir, "bos.config.json"),
      `${JSON.stringify(
        {
          extends: "bos://parent.near/parent.dev",
          account: "child.near",
          app: {
            ui: { production: "https://cdn.example.test/ui/", integrity: "sha256-ui" },
          },
        },
        null,
        2,
      )}\n`,
    );

    await personalizeConfig(dir, {
      extendsAccount: "parent.near",
      extendsGateway: "parent.dev",
      overrides: ["ui"],
      mode: "init",
      workspaceOpts: { sourceDir: REPO_ROOT },
    });

    const config = JSON.parse(readFileSync(join(dir, "bos.config.json"), "utf-8")) as {
      app?: { ui?: Record<string, unknown> };
    };
    expect(config.app?.ui?.development).toBe("local:ui");
    expect(config.app?.ui?.production).toBeUndefined();

    await convertChildConfigToAppForm(dir);
    expect(readFileSync(join(dir, "bos.app.ts"), "utf-8")).toContain('path: "ui"');
  });

  it("leaves no ui stamp when the ui workspace is absent", async () => {
    const dir = newChildDir();
    writeFileSync(
      join(dir, "bos.config.json"),
      `${JSON.stringify(
        {
          extends: "bos://parent.near/parent.dev",
          account: "child.near",
          app: {
            ui: { production: "https://cdn.example.test/ui/", integrity: "sha256-ui" },
          },
        },
        null,
        2,
      )}\n`,
    );

    await personalizeConfig(dir, {
      extendsAccount: "parent.near",
      extendsGateway: "parent.dev",
      overrides: ["ui"],
      mode: "init",
      workspaceOpts: { sourceDir: REPO_ROOT },
    });

    const config = JSON.parse(readFileSync(join(dir, "bos.config.json"), "utf-8")) as {
      app?: { ui?: Record<string, unknown> };
    };
    expect(config.app?.ui?.development).toBeUndefined();

    await convertChildConfigToAppForm(dir);
    expect(existsSync(join(dir, "bos.app.ts"))).toBe(true);
    expect(readFileSync(join(dir, "bos.app.ts"), "utf-8")).not.toContain("ui:");
  });
});
