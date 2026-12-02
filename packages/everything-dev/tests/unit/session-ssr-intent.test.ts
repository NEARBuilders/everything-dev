import { describe, expect, it } from "vitest";
import { commandCatalog } from "../../src/cli/catalog";
import { parseCommandInput } from "../../src/cli/parse";
import { remoteUiCsrNotice, sessionSsrIntent } from "../../src/services/dev/boot";
import { buildServiceDescriptorMap } from "../../src/services/dev/service-descriptor";
import type { RuntimeConfig } from "../../src/types";

const ssrIntent = (uiSource: "local" | "remote", ssr: boolean | undefined) =>
  sessionSsrIntent(uiSource, ssr);

const devConfig = (uiSource: "local" | "remote"): RuntimeConfig =>
  ({
    env: "development",
    account: "test.near",
    networkId: "mainnet",
    host: { name: "host", url: "http://localhost:3000", entry: "", source: "local" },
    ui: { name: "ui", url: "http://localhost:3003", entry: "", source: uiSource },
    api: { name: "api", url: "http://localhost:3001", entry: "", source: "local" },
  }) as unknown as RuntimeConfig;

describe("sessionSsrIntent (plan 078 phase 2 — supervisor-owned SSR intent)", () => {
  it("ui-local sessions intend SSR by default — the container is local whenever ui is, any backend mix", () => {
    expect(ssrIntent("local", undefined)).toBe(true);
  });

  it("remote ui sessions intend CSR — production's own fallback for unpinned remotes", () => {
    expect(ssrIntent("remote", undefined)).toBe(false);
  });

  it("--no-ssr is the hard opt-out — a ui-local session goes web-only", () => {
    expect(ssrIntent("local", false)).toBe(false);
    expect(ssrIntent("remote", false)).toBe(false);
  });

  it("--ssr is a compat no-op — intent stays computed from the stack shape", () => {
    expect(ssrIntent("local", true)).toBe(true);
    expect(ssrIntent("remote", true)).toBe(false);
  });
});

describe("descriptor intent wiring", () => {
  it("an ssr-intent session stamps the build wire on every ui-building child and the intent wire on the host", () => {
    const map = buildServiceDescriptorMap(devConfig("local"), { ssr: true });

    expect(map.get("ui")?.ssr).toBe(true);
    expect(map.get("ui")?.env).toEqual({ BOS_DEV_SERVER: "1", BOS_UI_SSR_BUILD: "1" });
    expect(map.get("host")?.env).toEqual({
      NODE_OPTIONS: "--conditions=development",
      BOS_DEV_SSR_INTENT: "1",
    });
  });

  it("a web-only session clears the wires explicitly — no ambient inherit", () => {
    const map = buildServiceDescriptorMap(devConfig("local"), { ssr: false });

    expect(map.get("ui")?.ssr).toBe(false);
    expect(map.get("ui")?.env).toEqual({ BOS_DEV_SERVER: "1", BOS_UI_SSR_BUILD: "0" });
    expect(map.get("host")?.env).toEqual({
      NODE_OPTIONS: "--conditions=development",
      BOS_DEV_SSR_INTENT: "0",
    });
    expect(map.get("api")?.env).toBeUndefined();
  });

  it("standalone plugin-ui children carry the build wire in both directions", () => {
    const withPluginUi = {
      ...devConfig("local"),
      plugins: {
        votes: {
          name: "votes",
          url: "http://localhost:3010",
          entry: "",
          source: "local",
          localPath: "plugins/votes",
          ui: {
            name: "votes-ui",
            url: "http://localhost:3011",
            entry: "",
            source: "local",
            localPath: "plugins/votes/ui",
          },
        },
      },
    } as unknown as RuntimeConfig;

    const ssr = buildServiceDescriptorMap(withPluginUi, { ssr: true });
    expect(ssr.get("plugin-ui:votes")?.env).toEqual({ BOS_UI_SSR_BUILD: "1" });

    const csr = buildServiceDescriptorMap(withPluginUi, { ssr: false });
    expect(csr.get("plugin-ui:votes")?.env).toEqual({ BOS_UI_SSR_BUILD: "0" });
  });
});

describe("the ssr flag wiring (--ssr / --no-ssr)", () => {
  const devDescriptor = commandCatalog.find((command) => command.key === "dev");

  it("--no-ssr parses to an explicit false — distinguishable from an absent flag", () => {
    const input = parseCommandInput(devDescriptor!, ["--no-ssr"]) as { ssr?: boolean };
    expect(input.ssr).toBe(false);
  });

  it("--ssr parses to true — a compat no-op the intent computation ignores", () => {
    const input = parseCommandInput(devDescriptor!, ["--ssr"]) as { ssr?: boolean };
    expect(input.ssr).toBe(true);
  });

  it("no flag leaves ssr undefined — the default intent applies", () => {
    const input = parseCommandInput(devDescriptor!, ["--port", "3100"]) as { ssr?: boolean };
    expect(input.ssr).toBeUndefined();
  });
});

describe("remoteUiCsrNotice (plan 078 phase 3 — the remote-ui CSR startup notice)", () => {
  it("remote ui announces the CSR shell — production parity and the --no-ssr opt-out in one line", () => {
    const notice = remoteUiCsrNotice("remote");
    expect(notice).toContain("client-side");
    expect(notice).toContain("unpinned remotes");
    expect(notice).toContain("--no-ssr");
    expect(notice?.split("\n")).toHaveLength(1);
  });

  it("a ui-local session announces nothing — SSR is the default and needs no notice", () => {
    expect(remoteUiCsrNotice("local")).toBeNull();
  });
});
