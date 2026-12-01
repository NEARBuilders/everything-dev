import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServiceDescriptorMap } from "../../src/services/dev/service-descriptor";
import type { RuntimeConfig } from "../../src/types";

const runtimeConfig = {
  host: { source: "remote", url: "https://prod.example", remoteUrl: "https://prod.example" },
  api: {
    source: "local",
    url: "http://localhost:3001",
    localPath: "/repo/api",
    port: 3001,
  },
  auth: {
    source: "local",
    url: "http://localhost:3002",
    localPath: "/repo/plugins/auth",
    port: 3002,
  },
  ui: { source: "remote", url: "https://prod.example/ui" },
  plugins: {
    votes: {
      source: "local",
      url: "http://localhost:3010",
      localPath: "/repo/plugins/votes",
      port: 3010,
    },
    remoteWidget: { source: "remote", url: "https://prod.example/widgets" },
    callOnly: {
      source: "remote",
      url: "https://prod.example/call-only",
      contractUrl: "https://prod.example/contract",
    },
  },
} as unknown as RuntimeConfig;

const originalCwd = process.cwd();
let tmpRoot: string;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "shell-slot-test-"));
  const binDir = join(tmpRoot, "node_modules", "every-plugin", "bin");
  mkdirSync(binDir, { recursive: true });
  writeFileSync(join(binDir, "every-plugin-serve.mjs"), "export {};\n");
  process.chdir(tmpRoot);
});

afterEach(() => {
  process.chdir(originalCwd);
  rmSync(tmpRoot, { recursive: true, force: true });
  delete process.env.BOS_DEV_STATIC;
});

describe("BOS_DEV_STATIC slot gating (plan 069 phase 1)", () => {
  it("off by default — backend slots keep their pnpm/dev chain", () => {
    const map = buildServiceDescriptorMap(runtimeConfig);
    expect(map.get("api")!.command).toBe("pnpm");
    expect(map.get("plugin:votes")!.args).toEqual(["run", "dev"]);
    expect(map.get("api")!.env?.BOS_DEV_STATIC).toBeUndefined();
  });

  it('BOS_DEV_STATIC="*" reshapes local backend slots to the direct tsx serve spawn', () => {
    process.env.BOS_DEV_STATIC = "*";
    const map = buildServiceDescriptorMap(runtimeConfig);
    for (const key of ["api", "auth", "plugin:votes"]) {
      const descriptor = map.get(key)!;
      expect(descriptor.command).toBe(process.execPath);
      expect(descriptor.args![0]).toBe("--import");
      expect(descriptor.args![2]).toContain("every-plugin-serve.mjs");
      expect(descriptor.env?.BOS_DEV_STATIC).toBe("1");
      expect(descriptor.env?.PATH).toContain(join(descriptor.localPath!, "node_modules", ".bin"));
    }
  });

  it("the child serve handshake value is not an all-slots synonym", () => {
    process.env.BOS_DEV_STATIC = "1";
    const map = buildServiceDescriptorMap(runtimeConfig);
    for (const key of ["api", "auth", "plugin:votes"]) {
      expect(map.get(key)!.command).toBe("pnpm");
    }
  });

  it("a comma-separated key list flips only the listed slots", () => {
    process.env.BOS_DEV_STATIC = "votes";
    const map = buildServiceDescriptorMap(runtimeConfig);
    expect(map.get("plugin:votes")!.command).toBe(process.execPath);
    expect(map.get("api")!.command).toBe("pnpm");
    expect(map.get("auth")!.command).toBe("pnpm");
  });

  it("never statically serves remote slots or call-only attachments", () => {
    process.env.BOS_DEV_STATIC = "*";
    const map = buildServiceDescriptorMap(runtimeConfig);
    for (const key of ["plugin:remoteWidget", "plugin:callOnly"]) {
      const descriptor = map.get(key)!;
      expect(descriptor.command).not.toBe(process.execPath);
      expect(descriptor.env?.BOS_DEV_SHELL).toBeUndefined();
    }
    expect(map.get("ui")!.command).toBe("pnpm");
    expect(map.get("ui")!.env?.BOS_DEV_SHELL).toBeUndefined();
  });
});
