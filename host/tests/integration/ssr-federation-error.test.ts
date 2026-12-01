import { Cause, Exit, ManagedRuntime } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RuntimeConfig } from "../../src/services/config";

const loadRemoteMock = vi.fn();
const createInstanceMock = vi.fn(() => ({
  loadRemote: loadRemoteMock,
  initializeSharing: vi.fn(() => []),
}));
const verifySriForUrlMock = vi.fn();

vi.mock("@module-federation/enhanced/runtime", () => ({
  createInstance: createInstanceMock,
}));

vi.mock("everything-dev/deploy/integrity", () => ({
  verifySriForUrl: verifySriForUrlMock,
}));

const { loadRouterModule, FederationLoader } = await import("../../src/services/federation/loader");
const { FederationLifecycle } = await import("../../src/services/federation/lifecycle");

const { FederationError } = await import("../../src/services/errors");

function createRemoteConfig(options?: {
  ssrUrl?: string;
  ssrIntegrity?: string;
  ssrEntryUrl?: string;
}): RuntimeConfig {
  return {
    env: "production",
    account: "linktree.near",
    networkId: "mainnet",
    host: {
      name: "host",
      url: "https://linktree.com",
      entry: "https://linktree.com/mf-manifest.json",
      source: "remote",
    },
    ui: {
      name: "ui",
      url: "https://cdn.example.com/ui",
      entry: "https://cdn.example.com/ui/mf-manifest.json",
      source: "remote",
      integrity: "sha384-ui",
      ssrUrl: options?.ssrUrl ?? "https://cdn.example.com/ui-ssr",
      ssrIntegrity: options?.ssrIntegrity ?? "sha384-ssr-a",
      ssrEntryUrl:
        options?.ssrEntryUrl ?? "https://cdn.example.com/ui-ssr/remoteEntry.server.aaa.js",
    },
    api: {
      name: "api",
      url: "https://api.example.com",
      entry: "https://api.example.com/mf-manifest.json",
      source: "remote",
    },
  } as RuntimeConfig;
}

const startFederationRuntime = () => ManagedRuntime.make(FederationLifecycle.layer);
let runtimeStored: ReturnType<typeof startFederationRuntime> | undefined;
let disposeLifecycle: (() => Promise<void>) | undefined;
let sessionStored: import("../../src/services/federation/instance").CompositionSession | undefined;

describe("loadRouterModule failure paths", () => {
  beforeEach(async () => {
    const runtime = startFederationRuntime();
    await runtime.runPromise(FederationLifecycle);
    runtimeStored = runtime;
    disposeLifecycle = () => runtime.dispose();
    vi.clearAllMocks();
    verifySriForUrlMock.mockResolvedValue(undefined);
    const loader = await runtimeStored!.runPromise(FederationLoader);
    sessionStored = loader.ensureSession([
      { name: "ui", entry: "https://cdn.example.com/ui-ssr/remoteEntry.server.aaa.js" },
    ]);
  });

  afterEach(async () => {
    await disposeLifecycle?.();
    disposeLifecycle = undefined;
  });

  describe("loadRemote returns null", () => {
    it("raises FederationError with Module not found message", async () => {
      loadRemoteMock.mockResolvedValue(null);

      const result = await runtimeStored!.runPromiseExit(
        loadRouterModule(createRemoteConfig(), undefined, sessionStored!),
      );

      expect(Exit.isFailure(result)).toBe(true);
      if (Exit.isSuccess(result)) throw new Error("Expected Left");
      const error = Cause.squash(result.cause) as InstanceType<typeof FederationError>;
      expect(error._tag).toBe("FederationError");
      expect(error.remoteName).toBe("ui");
      expect(String(error.cause)).toContain("Module not found: ui/Router");
    });
  });

  describe("loadRemote throws a Module Federation runtime error", () => {
    it("wraps the MF error in FederationError", async () => {
      const mfError = new Error("An error has occurred");
      mfError.name = "FederationError";
      loadRemoteMock.mockRejectedValue(mfError);

      const result = await runtimeStored!.runPromiseExit(
        loadRouterModule(createRemoteConfig(), undefined, sessionStored!),
      );

      expect(Exit.isFailure(result)).toBe(true);
      if (Exit.isSuccess(result)) throw new Error("Expected Left");
      const error = Cause.squash(result.cause) as InstanceType<typeof FederationError>;
      expect(error._tag).toBe("FederationError");
      expect(error.remoteName).toBe("ui");
      expect(error.cause).toBeDefined();
      expect(String(error.cause)).toContain("An error has occurred");
    });
  });

  describe("SRI verification fails", () => {
    it("raises FederationError wrapping the integrity error", async () => {
      const integrityError = new Error("SRI hash mismatch: expected sha384-abc, got sha384-xyz");
      verifySriForUrlMock.mockRejectedValue(integrityError);

      const result = await runtimeStored!.runPromiseExit(
        loadRouterModule(createRemoteConfig(), undefined, sessionStored!),
      );

      expect(Exit.isFailure(result)).toBe(true);
      if (Exit.isSuccess(result)) throw new Error("Expected Left");
      const error = Cause.squash(result.cause) as InstanceType<typeof FederationError>;
      expect(error._tag).toBe("FederationError");
      expect(error.remoteUrl).toBe("https://cdn.example.com/ui-ssr");
    });
  });

  describe("SSR URL missing in production", () => {
    it("raises error when ssrUrl is not configured", async () => {
      const config = createRemoteConfig({ ssrUrl: undefined });

      const result = await runtimeStored!.runPromiseExit(
        loadRouterModule(config, undefined, sessionStored!),
      );

      expect(Exit.isFailure(result)).toBe(true);
    });
  });

  describe("retry succeeds after initial failures", () => {
    it("retries up to 5 times and succeeds on the third attempt", async () => {
      const routerModule = {
        default: { renderToStream: vi.fn(), getRouteHead: vi.fn(), createRouter: vi.fn() },
      };

      loadRemoteMock
        .mockRejectedValueOnce(new Error("Network error"))
        .mockRejectedValueOnce(new Error("Timeout"))
        .mockResolvedValue(routerModule);

      const result = await runtimeStored!.runPromise(
        loadRouterModule(createRemoteConfig(), undefined, sessionStored!),
      );

      expect(result).toBe(routerModule.default);
      expect(loadRemoteMock).toHaveBeenCalledTimes(3);
    });
  });

  describe("retry exhausts all 5 attempts", () => {
    it("raises FederationError after all retries fail, reusing one MF instance", async () => {
      loadRemoteMock.mockRejectedValue(new Error("Persistent failure"));

      const result = await runtimeStored!.runPromiseExit(
        loadRouterModule(createRemoteConfig(), undefined, sessionStored!),
      );

      expect(Exit.isFailure(result)).toBe(true);
      if (Exit.isSuccess(result)) throw new Error("Expected Left");
      const error = Cause.squash(result.cause) as InstanceType<typeof FederationError>;
      expect(error._tag).toBe("FederationError");
      expect(loadRemoteMock).toHaveBeenCalledTimes(6);
      expect(createInstanceMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("negative failure cache", () => {
    it("shares one failing load across rapid requests to a downed remote", {
      timeout: 30000,
    }, async () => {
      const config = createRemoteConfig();

      loadRemoteMock.mockRejectedValue(new Error("Load failed"));

      const result = await runtimeStored!.runPromiseExit(
        loadRouterModule(config, undefined, sessionStored!),
      );
      expect(Exit.isFailure(result)).toBe(true);

      const attemptsAfterFirstFailure = loadRemoteMock.mock.calls.length;
      expect(attemptsAfterFirstFailure).toBeGreaterThan(0);

      loadRemoteMock.mockRejectedValue(new Error("Still failing"));
      const secondResult = await runtimeStored!.runPromiseExit(
        loadRouterModule(config, undefined, sessionStored!),
      );
      expect(Exit.isFailure(secondResult)).toBe(true);

      expect(loadRemoteMock.mock.calls.length).toBe(attemptsAfterFirstFailure);
      expect(createInstanceMock.mock.calls.length).toBe(1);
    });

    it("recovers once the negative window expires", { timeout: 30000 }, async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const config = createRemoteConfig();

        loadRemoteMock.mockRejectedValue(new Error("Load failed"));

        const firstResult = await runtimeStored!.runPromiseExit(
          loadRouterModule(config, undefined, sessionStored!),
        );
        expect(Exit.isFailure(firstResult)).toBe(true);

        vi.setSystemTime(Date.now() + 11_000);

        const routerModule = {
          default: { renderToStream: vi.fn(), getRouteHead: vi.fn(), createRouter: vi.fn() },
        };
        loadRemoteMock.mockResolvedValue(routerModule);

        const secondResult = await runtimeStored!.runPromise(
          loadRouterModule(config, undefined, sessionStored!),
        );
        expect(secondResult).toBe(routerModule.default);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("FederationError structure matches production error", () => {
    it("includes remoteName and remoteUrl in the error", async () => {
      loadRemoteMock.mockResolvedValue(null);

      const result = await runtimeStored!.runPromiseExit(
        loadRouterModule(createRemoteConfig(), undefined, sessionStored!),
      );

      expect(Exit.isFailure(result)).toBe(true);
      if (Exit.isSuccess(result)) throw new Error("Expected Left");
      const error = Cause.squash(result.cause) as InstanceType<typeof FederationError>;
      expect(error).toHaveProperty("remoteName", "ui");
      expect(error).toHaveProperty("remoteUrl", "https://cdn.example.com/ui-ssr");
    });

    it("cause contains the original MF error that matches the stack trace pattern", async () => {
      const mfError = new Error("An error has occurred");
      mfError.stack = [
        "Error: An error has occurred",
        "    at catch (file:///remoteEntry.js:286:77)",
        "    at effect_internal_function (/app/node_modules/effect/dist/esm/Utils.js:339:14)",
      ].join("\n");
      loadRemoteMock.mockRejectedValue(mfError);

      const result = await runtimeStored!.runPromiseExit(
        loadRouterModule(createRemoteConfig(), undefined, sessionStored!),
      );

      expect(Exit.isFailure(result)).toBe(true);
      if (Exit.isSuccess(result)) throw new Error("Expected Left");
      const error = Cause.squash(result.cause) as InstanceType<typeof FederationError>;
      expect(error.cause).toBeDefined();
      const rawCause = error.cause instanceof FederationError ? error.cause.cause : error.cause;
      const causeStr = String((rawCause as Error)?.stack ?? rawCause);
      expect(causeStr).toContain("remoteEntry.js");
    });
  });
});
