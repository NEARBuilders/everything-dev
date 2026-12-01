import type { RuntimeConfig } from "everything-dev/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isSsrAvailable, ssrEntryResolvable } from "../../src/services/ui-compose";

type RowName =
  | "devFullLocal"
  | "devUiLocalRemoteBackend"
  | "devRemoteUiPinned"
  | "devRemoteUiUnpinned"
  | "prodPinned"
  | "prodTenantPolicyDenied"
  | "containerMissing"
  | "digestMismatch";

interface GateRow {
  readonly env: "development" | "production";
  readonly ui: Partial<RuntimeConfig["ui"]> & Pick<RuntimeConfig["ui"], "source">;
  readonly backends?: "remote";
}

const ROWS: Record<RowName, GateRow> = {
  devFullLocal: {
    env: "development",
    ui: { source: "local", localPath: "ui" },
  },
  devUiLocalRemoteBackend: {
    env: "development",
    ui: { source: "local", localPath: "ui" },
    backends: "remote",
  },
  devRemoteUiPinned: {
    env: "development",
    ui: {
      source: "remote",
      ssrUrl: "https://cdn.example.test/ui/ssr",
      ssrIntegrity: "sha384-remote-pin",
    },
  },
  devRemoteUiUnpinned: {
    env: "development",
    ui: { source: "remote" },
  },
  prodPinned: {
    env: "production",
    ui: {
      source: "remote",
      ssrUrl: "https://cdn.example.test/ui/ssr",
      ssrIntegrity: "sha384-pinned",
    },
  },
  prodTenantPolicyDenied: {
    env: "production",
    ui: {
      source: "remote",
      ssrUrl: undefined,
      ssrIntegrity: undefined,
      ssrEntryUrl: undefined,
    },
  },
  containerMissing: {
    env: "development",
    ui: { source: "local", localPath: "ui" },
  },
  digestMismatch: {
    env: "production",
    ui: {
      source: "remote",
      ssrUrl: "https://cdn.example.test/ui/ssr",
      ssrIntegrity: "sha384-stale-bytes",
    },
  },
};

const LEGACY_GATE = (ui: { source: string; ssrUrl?: string }, devSsrIntent: string | undefined) =>
  Boolean(ui.ssrUrl) || (ui.source === "local" && devSsrIntent === "1");

function gateConfig(row: GateRow): RuntimeConfig {
  const uiLocal = row.ui.source === "local";
  const backendSource = row.backends === "remote" ? "remote" : row.ui.source;
  const backendUrl =
    backendSource === "local" ? "http://127.0.0.1:3001" : "https://cdn.example.test";
  return {
    env: row.env,
    account: "app.near",
    networkId: "mainnet",
    host: {
      name: "host",
      url: "http://127.0.0.1:0",
      entry: "http://127.0.0.1:0/mf-manifest.json",
      source: "remote",
    },
    ui: {
      name: "ui",
      url: uiLocal ? "http://127.0.0.1:5173" : "https://cdn.example.test/ui/",
      entry: "https://cdn.example.test/ui/mf-manifest.json",
      ...row.ui,
    },
    api: {
      name: "api",
      url: `${backendUrl}/api/`,
      entry: `${backendUrl}/api/mf-manifest.json`,
      source: backendSource,
    },
  } as unknown as RuntimeConfig;
}

function withEnv<T>(key: string, value: string | undefined, run: () => T): T {
  const previous = process.env[key];
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
  try {
    return run();
  } finally {
    if (previous === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = previous;
    }
  }
}

function gateAt(name: RowName, devSsrIntent: string | undefined): boolean {
  return withEnv("BOS_DEV_SSR_INTENT", devSsrIntent, () => isSsrAvailable(gateConfig(ROWS[name])));
}

function predicateAt(name: RowName, devSsrIntent: string | undefined): boolean {
  return withEnv("BOS_DEV_SSR_INTENT", devSsrIntent, () =>
    ssrEntryResolvable(gateConfig(ROWS[name])),
  );
}

describe("ssr gate table", () => {
  let savedIntent: string | undefined;
  let savedBosSsr: string | undefined;

  beforeEach(() => {
    savedIntent = process.env.BOS_DEV_SSR_INTENT;
    delete process.env.BOS_DEV_SSR_INTENT;
    savedBosSsr = process.env.BOS_SSR;
    delete process.env.BOS_SSR;
  });

  afterEach(() => {
    if (savedIntent === undefined) {
      delete process.env.BOS_DEV_SSR_INTENT;
    } else {
      process.env.BOS_DEV_SSR_INTENT = savedIntent;
    }
    if (savedBosSsr === undefined) {
      delete process.env.BOS_SSR;
    } else {
      process.env.BOS_SSR = savedBosSsr;
    }
  });

  it("dev full-local SSRs — the session materializes the dev loopback entry", () => {
    expect(gateAt("devFullLocal", "1")).toBe(true);
  });

  it("dev ui-local SSRs with a remote backend — the gate reads the core ui, not the backends", () => {
    expect(gateAt("devUiLocalRemoteBackend", "1")).toBe(true);
  });

  it("dev remote ui SSRs on a pinned container — the deployed pin answers without session intent", () => {
    expect(gateAt("devRemoteUiPinned", undefined)).toBe(true);
  });

  it("dev remote ui without a pin CSRs — production's own fallback for unpinned remotes", () => {
    expect(gateAt("devRemoteUiUnpinned", undefined)).toBe(false);
  });

  it("production SSRs on a pinned SSR entry", () => {
    expect(gateAt("prodPinned", undefined)).toBe(true);
  });

  it("a policy-denied tenant CSRs — the strip removed the pin, and pin absence is the CSR answer", () => {
    expect(gateAt("prodTenantPolicyDenied", undefined)).toBe(false);
  });

  it("a missing SSR container CSRs — no pin and no session intent materializes nothing", () => {
    expect(gateAt("containerMissing", undefined)).toBe(false);
  });

  it("a digest mismatch is not the gate's question — the pin answers the gate and the loader verifies at load", () => {
    expect(gateAt("digestMismatch", undefined)).toBe(gateAt("prodPinned", undefined));
  });

  it("answers identically to the legacy ternary with the intent wire set and unset — arm drift fails here", () => {
    for (const name of Object.keys(ROWS) as RowName[]) {
      for (const intent of [undefined, "1"]) {
        expect(gateAt(name, intent)).toBe(LEGACY_GATE(ROWS[name].ui, intent));
        expect(predicateAt(name, intent)).toBe(gateAt(name, intent));
      }
    }
  });

  it("ambient shell BOS_SSR no longer counts — the retired env var without the supervisor wire CSRs (plan 078 phase 2)", () => {
    withEnv("BOS_SSR", "1", () => {
      expect(gateAt("devFullLocal", undefined)).toBe(false);
      expect(gateAt("devUiLocalRemoteBackend", undefined)).toBe(false);
      expect(gateAt("containerMissing", undefined)).toBe(false);
    });
  });

  it('an intent wire value other than "1" is off — only the supervisor\'s explicit stamp opens the dev arm', () => {
    expect(gateAt("devFullLocal", "0")).toBe(false);
  });
});
