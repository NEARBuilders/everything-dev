import { beforeEach, describe, expect, it, vi } from "vitest";

const loadRemote = vi.fn();
const registerRemotes = vi.fn();

vi.mock("@module-federation/enhanced/runtime", () => ({
  loadRemote: (...args: unknown[]) => loadRemote(...args),
  registerRemotes: (...args: unknown[]) => registerRemotes(...args),
}));

import { remoteComponentLoader, remoteModule } from "../../src/ui/remote";

type RemoteModule = { default: unknown };

const stubComposePayload = (
  remotes: Array<{ name: string; entry: string; manifestUrl?: string }>,
) => {
  vi.stubGlobal("window", { __RUNTIME_CONFIG__: { ui: { compose: { remotes } } } });
};

describe("remoteModule", () => {
  beforeEach(() => {
    loadRemote.mockReset();
    registerRemotes.mockReset();
    vi.unstubAllGlobals();
  });

  it("registers the provider from the compose payload, then loads the module", async () => {
    stubComposePayload([
      { name: "docs", entry: "http://docs.example/remoteEntry.js" },
      { name: "ui", entry: "http://ui.example/remoteEntry.js" },
    ]);
    loadRemote.mockResolvedValue({ Button: () => null });

    const mod = await remoteModule<{ Button: unknown }>("ui", "./components");

    expect(mod.Button).toBeDefined();
    expect(loadRemote).toHaveBeenCalledWith("ui/components", { from: "build" });
    expect(registerRemotes).toHaveBeenCalledWith([
      { name: "ui", alias: "ui", entry: "http://ui.example/mf-manifest.json" },
    ]);
  });

  it("prefers an absolute manifest URL over the derived one", async () => {
    stubComposePayload([
      {
        name: "ui-cdn",
        entry: "http://ui.example/remoteEntry.js",
        manifestUrl: "https://cdn.example/ui/mf-manifest.json",
      },
    ]);
    loadRemote.mockResolvedValue({});

    await remoteModule("ui-cdn", "./components");

    expect(registerRemotes).toHaveBeenCalledWith([
      { name: "ui-cdn", alias: "ui-cdn", entry: "https://cdn.example/ui/mf-manifest.json" },
    ]);
  });

  it("registers each provider once", async () => {
    stubComposePayload([{ name: "ui-once", entry: "http://ui.example/remoteEntry.js" }]);
    loadRemote.mockResolvedValue({});

    await remoteModule("ui-once", "./components");
    await remoteModule("ui-once", "./components");

    expect(registerRemotes).toHaveBeenCalledTimes(1);
  });

  it("fails loudly when the provider is absent from the compose payload", async () => {
    stubComposePayload([{ name: "docs", entry: "http://docs.example/remoteEntry.js" }]);

    await expect(remoteModule("missing-provider", "./components")).rejects.toThrow(
      'remote module "missing-provider" is not in the runtime compose payload',
    );
    expect(loadRemote).not.toHaveBeenCalled();
  });
});

describe("remoteComponentLoader", () => {
  beforeEach(() => {
    loadRemote.mockReset();
    registerRemotes.mockReset();
    vi.unstubAllGlobals();
  });

  it("resolves the named export", async () => {
    stubComposePayload([{ name: "ui", entry: "http://ui.example/remoteEntry.js" }]);
    loadRemote.mockResolvedValue({ Button: () => null });

    const loader = remoteComponentLoader("ui", "./components", "Button");
    const resolved = (await loader()) as RemoteModule;

    expect(typeof resolved.default).toBe("function");
    expect(loadRemote).toHaveBeenCalledWith("ui/components", { from: "build" });
  });

  it("fails loudly when the module lacks the named export", async () => {
    stubComposePayload([{ name: "ui", entry: "http://ui.example/remoteEntry.js" }]);
    loadRemote.mockResolvedValue({ Input: () => null });

    const loader = remoteComponentLoader("ui", "./components", "Button");

    await expect(loader()).rejects.toThrow('remote module "ui/components" has no export "Button"');
  });
});
