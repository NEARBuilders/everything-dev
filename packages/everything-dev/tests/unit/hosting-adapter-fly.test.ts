import { Effect, type Layer, ManagedRuntime } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HostingAdapter,
  type HostingAdapterService,
  type RuntimeDescriptor,
  SiloTeardown,
} from "../../src/services/hosting/adapter";
import { flyAppName, flyHostingLayers, flyPublicUrl } from "../../src/services/hosting/fly";
import type { FlyMachine } from "../../src/services/hosting/fly-client";

const ORG = "test-org";
const TOKEN = "test-token";
const IMAGE_A =
  "ghcr.io/example/everything-dev@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const IMAGE_B =
  "ghcr.io/example/everything-dev@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

interface FakeFlyState {
  apps: Map<string, { org: string }>;
  machines: Map<string, FlyMachine[]>;
  nextMachineId: number;
  healthResponses: Map<string, number[]>;
}

function makeFakeFly() {
  const state: FakeFlyState = {
    apps: new Map(),
    machines: new Map(),
    nextMachineId: 0,
    healthResponses: new Map(),
  };

  const machine = (app: string, image: string, env: Record<string, string>): FlyMachine => {
    state.nextMachineId += 1;
    return {
      id: `machine-${state.nextMachineId}`,
      name: `${app}-machine-${state.nextMachineId}`,
      state: "started",
      region: "iad",
      config: { image, env },
      createdAt: new Date().toISOString(),
    };
  };

  const route = (url: string, method: string, body: unknown): Response => {
    const parsed = new URL(url);

    if (parsed.pathname === "/health" || parsed.pathname === "/") {
      const queue = state.healthResponses.get(url) ?? [];
      const status = queue.length > 0 ? (queue.shift() as number) : 200;
      return new Response(null, { status });
    }

    if (parsed.hostname === "api.fly.io" && parsed.pathname === "/graphql") {
      const input = (body as { variables?: { input?: { name?: string; orgSlug?: string } } })
        ?.variables?.input;
      if (input?.name) {
        state.apps.set(input.name, { org: input.orgSlug ?? ORG });
      }
      return new Response(JSON.stringify({ data: { appCreate: { app: { name: "x" } } } }), {
        status: 200,
      });
    }

    const match = parsed.pathname.match(
      /^\/v1\/apps\/([^/]+)(\/machines(\/([^/]+))?(\/(start|stop))?)?$/,
    );
    if (!match) {
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    }
    const app = match[1];
    const machineId = match[4];

    if (!match[2]) {
      if (method === "GET") {
        if (!state.apps.has(app)) {
          return new Response(JSON.stringify({ error: "Could not find App" }), { status: 404 });
        }
        return new Response(JSON.stringify({ name: app, organization: { slug: ORG } }), {
          status: 200,
        });
      }
      if (method === "DELETE") {
        state.apps.delete(app);
        state.machines.delete(app);
        return new Response(null, { status: 204 });
      }
      if (method === "POST") {
        const input = body as { app_name: string; org_slug: string };
        state.apps.set(input.app_name, { org: input.org_slug });
        return new Response(JSON.stringify({ name: input.app_name }), { status: 201 });
      }
    }

    if (!machineId) {
      if (method === "GET") {
        return new Response(JSON.stringify(state.machines.get(app) ?? []), { status: 200 });
      }
      if (method === "POST") {
        const config = (body as { config: { image: string; env: Record<string, string> } }).config;
        if (!state.apps.has(app)) {
          return new Response(JSON.stringify({ error: "Could not find App" }), { status: 404 });
        }
        const created = machine(app, config.image, config.env);
        const machines = state.machines.get(app) ?? [];
        state.machines.set(app, [...machines, created]);
        return new Response(JSON.stringify(created), { status: 201 });
      }
    } else if (match[2]?.startsWith("/machines")) {
      const machines = state.machines.get(app) ?? [];
      const index = machines.findIndex((entry) => entry.id === machineId);
      if (method === "GET") {
        return index === -1
          ? new Response(JSON.stringify({ error: "not found" }), { status: 404 })
          : new Response(JSON.stringify(machines[index]), { status: 200 });
      }
      if (method === "DELETE") {
        if (index !== -1) machines.splice(index, 1);
        return new Response(null, { status: 204 });
      }
      if (method === "POST" && parsed.pathname.endsWith("/start")) {
        if (index !== -1) machines[index] = { ...machines[index], state: "started" };
        return new Response(null, { status: 200 });
      }
      if (method === "POST" && parsed.pathname.endsWith("/stop")) {
        if (index !== -1) machines[index] = { ...machines[index], state: "stopped" };
        return new Response(null, { status: 200 });
      }
    }

    return new Response(JSON.stringify({ error: "unrouted" }), { status: 500 });
  };

  return { state, route, machine };
}

describe("FlyHostingAdapter (fake API)", () => {
  let runtime: ManagedRuntime.ManagedRuntime<HostingAdapter | SiloTeardown, never>;
  let adapter: HostingAdapterService;
  let teardown: Awaited<ReturnType<typeof runtime.runPromise<SiloTeardown, never>>>;
  let fly: ReturnType<typeof makeFakeFly>;

  const mount = async (healthQueue: number[] = []) => {
    fly = makeFakeFly();
    fly.state.healthResponses.set(`${flyPublicUrl(flyAppName("test-silo"))}/health`, healthQueue);
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof Request
              ? input.url
              : input.toString();
        const bodyText =
          typeof init?.body === "string"
            ? init.body
            : init?.body
              ? Buffer.from(init.body as Uint8Array).toString("utf8")
              : "";
        const body = bodyText ? JSON.parse(bodyText) : undefined;
        return Promise.resolve(fly.route(url, init?.method ?? "GET", body));
      }),
    );
    runtime = ManagedRuntime.make(
      flyHostingLayers({ apiToken: TOKEN, orgSlug: ORG, region: "iad" }) as Layer.Layer<
        HostingAdapter | SiloTeardown
      >,
    );
    adapter = (await runtime.runPromise(HostingAdapter)) as HostingAdapterService;
    teardown = await runtime.runPromise(SiloTeardown);
  };

  afterEach(async () => {
    await runtime?.dispose();
    vi.unstubAllGlobals();
  });

  const descriptor: RuntimeDescriptor = {
    instance: "test-silo",
    image: IMAGE_A,
    identityEnv: { BOS_ACCOUNT: "silo.near", BOS_GATEWAY: "silo-zone.example" },
  };

  beforeEach(() => {});

  it("deploys by creating the app and one machine, then health-gates", async () => {
    await mount();
    const deployed = await runtime.runPromise(adapter.deploy(descriptor));
    expect(deployed.url).toBe(flyPublicUrl(flyAppName("test-silo")));
    expect(fly.state.apps.has(flyAppName("test-silo"))).toBe(true);
    expect(fly.state.machines.get(flyAppName("test-silo"))).toHaveLength(1);
    const created = fly.state.machines.get(flyAppName("test-silo"))?.[0];
    expect(created?.config.image).toBe(IMAGE_A);
    expect(created?.config.env?.BOS_ACCOUNT).toBe("silo.near");
  });

  it("is idempotent for an unchanged descriptor", async () => {
    await mount();
    await runtime.runPromise(adapter.deploy(descriptor));
    const machines = fly.state.machines.get(flyAppName("test-silo")) ?? [];
    await runtime.runPromise(adapter.deploy(descriptor));
    expect(fly.state.machines.get(flyAppName("test-silo"))).toHaveLength(machines.length);
  });

  it("replaces the machine blue/green when the image changes", async () => {
    await mount();
    await runtime.runPromise(adapter.deploy(descriptor));
    expect(fly.state.machines.get(flyAppName("test-silo"))).toHaveLength(1);
    await runtime.runPromise(adapter.deploy({ ...descriptor, image: IMAGE_B }));
    const machines = fly.state.machines.get(flyAppName("test-silo")) ?? [];
    expect(machines).toHaveLength(1);
    expect(machines[0]?.config.image).toBe(IMAGE_B);
  });

  it("reports stopped for an instance that was never deployed", async () => {
    await mount();
    const snapshot = await runtime.runPromise(adapter.current("never-deployed"));
    expect(snapshot.running).toBe(false);
    expect(snapshot.url).toBeUndefined();
  });

  it("restart fails with InstanceNotFound for an unknown instance", async () => {
    await mount();
    await expect(runtime.runPromise(adapter.restart("never-deployed"))).rejects.toMatchObject({
      _tag: "InstanceNotFound",
    });
  });

  it("stop parks the machine and restart brings it back", async () => {
    await mount();
    await runtime.runPromise(adapter.deploy(descriptor));
    await runtime.runPromise(adapter.stop("test-silo"));
    expect(fly.state.machines.get(flyAppName("test-silo"))?.[0]?.state).toBe("stopped");
    const snapshot = await runtime.runPromise(adapter.current("test-silo"));
    expect(snapshot.running).toBe(false);
    await runtime.runPromise(adapter.restart("test-silo"));
    expect(fly.state.machines.get(flyAppName("test-silo"))?.[0]?.state).toBe("started");
  });

  it("teardown deletes every machine and the app", async () => {
    await mount();
    await runtime.runPromise(adapter.deploy(descriptor));
    await runtime.runPromise(teardown.destroy("test-silo"));
    expect(fly.state.apps.has(flyAppName("test-silo"))).toBe(false);
    expect(fly.state.machines.get(flyAppName("test-silo")) ?? []).toHaveLength(0);
    await expect(runtime.runPromise(teardown.destroy("test-silo"))).rejects.toMatchObject({
      _tag: "InstanceNotFound",
    });
  });
});

describe("flyAppName", () => {
  it("sanitizes the instance into a stable fly-legal app name", () => {
    const name = flyAppName("hosted/alice.near@app.example.com");
    expect(name).toMatch(/^bos-silo-[a-z0-9-]+-[0-9a-f]{6}$/);
    expect(name).toBe(flyAppName("hosted/alice.near@app.example.com"));
    expect(flyAppName("hosted/alice.near@app.example.com")).not.toBe(
      flyAppName("hosted/bob.near@app.example.com"),
    );
  });
});
