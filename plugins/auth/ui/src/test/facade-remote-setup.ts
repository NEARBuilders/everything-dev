import { createElement } from "react";
import { vi } from "vitest";
import * as CoreExpose from "../../../../../ui/src/components/expose.ts";

vi.mock("@module-federation/enhanced/runtime", () => ({
  registerRemotes: () => {},
  loadRemote: async (id: string) => {
    if (id.replace(/^\.\//, "") === "ui/components") return CoreExpose;
    throw new Error(`facade-remote-setup: loadRemote("${id}") is not stubbed`);
  },
}));

vi.mock("everything-dev/ui/remote", () => ({
  remoteComponent: (_provider: string, _expose: string, namedExport: string) => {
    const FacadeStub = (props: Record<string, unknown>) => {
      const Real = (CoreExpose as Record<string, unknown>)[namedExport];
      if (typeof Real !== "function") {
        throw new Error(`facade-remote-setup: the core expose has no component "${namedExport}"`);
      }
      return createElement(Real as never, props);
    };
    FacadeStub.displayName = `Facade(${namedExport})`;
    return FacadeStub;
  },
  remoteModule: async () => CoreExpose,
  warmComponents: () => {},
}));

vi.stubGlobal("__RUNTIME_CONFIG__", {
  ui: {
    compose: {
      remotes: [{ key: "ui", name: "ui", entry: "http://ui.test/remoteEntry.js" }],
    },
  },
});
