import { createElement } from "react";
import { vi } from "vitest";

const primitivesPromise = vi.hoisted(async () => {
  return (await import("../components/ui/primitives.ts")) as Record<string, unknown>;
});

vi.mock("everything-dev/ui/remote", async () => {
  const primitives = await primitivesPromise;
  return {
    remoteComponent: (_provider: string, _expose: string, namedExport: string) => {
      const FacadeStub = (props: Record<string, unknown>) => {
        const Real = (primitives as Record<string, unknown>)[namedExport];
        if (typeof Real !== "function") {
          throw new Error(`facade-remote-setup: no local primitive "${namedExport}"`);
        }
        return createElement(Real as never, props);
      };
      FacadeStub.displayName = `Facade(${namedExport})`;
      return FacadeStub;
    },
    remoteModule: async () => primitives,
    warmComponents: () => {},
  };
});

vi.stubGlobal("__RUNTIME_CONFIG__", {
  ui: {
    compose: {
      remotes: [{ key: "ui", name: "ui", entry: "http://ui.test/remoteEntry.js" }],
    },
  },
});
