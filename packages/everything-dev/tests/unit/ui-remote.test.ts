import { beforeEach, describe, expect, it, vi } from "vitest";

const loadRemote = vi.fn();
const registerRemotes = vi.fn();

vi.mock("@module-federation/enhanced/runtime", () => ({
  loadRemote: (...args: unknown[]) => loadRemote(...args),
  registerRemotes: (...args: unknown[]) => registerRemotes(...args),
}));

import { remoteComponentLoader, remoteModule } from "../../src/ui/remote";
import { registerSsrExposeResolver } from "../../src/ui/ssr-registry";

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
    registerSsrExposeResolver(undefined);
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

  it("matches the provider by composition key when the container name differs", async () => {
    stubComposePayload([
      {
        key: "ui-key-match",
        name: "tenant-ui-cdn",
        entry: "http://tenant.example/remoteEntry.js",
      },
    ]);
    loadRemote.mockResolvedValue({ Button: () => null });

    const mod = await remoteModule<{ Button: unknown }>("ui-key-match", "./components");

    expect(mod.Button).toBeDefined();
    expect(loadRemote).toHaveBeenCalledWith("tenant-ui-cdn/components", { from: "build" });
    expect(registerRemotes).toHaveBeenCalledWith([
      {
        name: "tenant-ui-cdn",
        alias: "tenant-ui-cdn",
        entry: "http://tenant.example/mf-manifest.json",
      },
    ]);
  });

  it("fails with a named error on the server when no SSR session is registered", async () => {
    vi.unstubAllGlobals();

    await expect(remoteModule("ui", "./components")).rejects.toThrow(
      "cannot load on the server — no SSR compose session is registered",
    );
    expect(loadRemote).not.toHaveBeenCalled();
  });

  it("resolves through the SSR session's resolver when one is registered", async () => {
    vi.unstubAllGlobals();
    const resolver = vi.fn(async (_key: string, expose: string) => {
      expect(expose).toBe("./components");
      return { Button: () => null };
    });
    registerSsrExposeResolver(resolver);

    const mod = await remoteModule<{ Button: unknown }>("ui", "./components");

    expect(mod.Button).toBeDefined();
    expect(resolver).toHaveBeenCalledWith("ui", "./components");
    expect(loadRemote).not.toHaveBeenCalled();
  });

  it("fails loud when the SSR session resolves an empty expose", async () => {
    vi.unstubAllGlobals();
    registerSsrExposeResolver(async () => null);

    await expect(remoteModule("ui", "./components")).rejects.toThrow(
      "resolved empty on the server",
    );
  });
});

describe("remoteComponent", () => {
  beforeEach(() => {
    loadRemote.mockReset();
    registerRemotes.mockReset();
    vi.unstubAllGlobals();
    registerSsrExposeResolver(undefined);
  });

  it("renders nothing on the server when no SSR session is registered", async () => {
    vi.unstubAllGlobals();
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    const { remoteComponent } = await import("../../src/ui/remote");

    const Button = remoteComponent<{ label: string }>("ui", "./components", "Button");
    const html = renderToStaticMarkup(createElement(Button, { label: "hi" }));

    expect(html).toBe("");
    expect(loadRemote).not.toHaveBeenCalled();
  });

  it("renders real markup on the server through the SSR session's resolver", async () => {
    vi.unstubAllGlobals();
    const { renderToReadableStream } = await import("react-dom/server");
    const { createElement } = await import("react");
    const { remoteComponent } = await import("../../src/ui/remote");

    registerSsrExposeResolver(async () => ({
      Button: ({ label }: { label: string }) =>
        createElement("button", { "data-testid": "facade-button" }, label),
    }));

    const Button = remoteComponent<{ label: string }>("ui", "./components", "Button");
    const stream = await renderToReadableStream(createElement(Button, { label: "hi" }));
    let html = "";
    for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
      html += new TextDecoder().decode(chunk);
    }

    expect(html).toContain('data-testid="facade-button"');
    expect(html).toContain("hi");
    expect(loadRemote).not.toHaveBeenCalled();
  });
});

describe("remoteComponentLoader", () => {
  beforeEach(() => {
    loadRemote.mockReset();
    registerRemotes.mockReset();
    vi.unstubAllGlobals();
    registerSsrExposeResolver(undefined);
  });

  it("resolves the named export", async () => {
    stubComposePayload([{ name: "ui", entry: "http://ui.example/remoteEntry.js" }]);
    loadRemote.mockResolvedValue({ Button: () => null });

    const loader = remoteComponentLoader("ui", "./components", "Button");
    const resolved = (await loader()) as RemoteModule;

    expect(typeof resolved.default).toBe("function");
    expect(loadRemote).toHaveBeenCalledWith("ui/components", { from: "build" });
  });

  it("resolves each primitive the expanded barrel ships", async () => {
    stubComposePayload([{ name: "ui", entry: "http://ui.example/remoteEntry.js" }]);
    const primitive = () => null;
    loadRemote.mockResolvedValue({
      Button: primitive,
      Checkbox: primitive,
      DropdownMenu: primitive,
      InputGroup: primitive,
      Item: primitive,
      Select: primitive,
      Separator: primitive,
      Sheet: primitive,
      Spinner: primitive,
      Table: primitive,
      Toggle: primitive,
      ToggleGroup: primitive,
      Tooltip: primitive,
    });

    for (const name of [
      "Button",
      "Checkbox",
      "DropdownMenu",
      "InputGroup",
      "Item",
      "Select",
      "Separator",
      "Sheet",
      "Spinner",
      "Table",
      "Toggle",
      "ToggleGroup",
      "Tooltip",
    ]) {
      const loader = remoteComponentLoader("ui", "./components", name);
      const resolved = (await loader()) as RemoteModule;
      expect(typeof resolved.default).toBe("function");
    }
    expect(loadRemote).toHaveBeenCalledTimes(13);
  });

  it("fails loudly when the module lacks the named export", async () => {
    stubComposePayload([{ name: "ui", entry: "http://ui.example/remoteEntry.js" }]);
    loadRemote.mockResolvedValue({ Input: () => null });

    const loader = remoteComponentLoader("ui", "./components", "Button");

    await expect(loader()).rejects.toThrow('remote module "ui/components" has no export "Button"');
  });

  it("suspends on the server instead of rejecting — the fallback is the SSR shape", async () => {
    vi.unstubAllGlobals();

    const loader = remoteComponentLoader("ui", "./components", "Button");

    let settled = false;
    void loader().then(() => {
      settled = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(loadRemote).not.toHaveBeenCalled();
  });
});
