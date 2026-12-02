import process from "node:process";
import { Effect, type ManagedRuntime, ManagedRuntime as ManagedRuntimeNS } from "effect";
import { afterAll, describe, expect, it } from "vitest";
import {
  HostingAdapter,
  type HostingAdapterService,
  type RuntimeDescriptor,
  StageTeardown,
} from "../../src/services/hosting/adapter";
import { flyAppName, flyHostingLayers } from "../../src/services/hosting/fly";

describe("flyAppName", () => {
  it("sanitizes the stage into a stable fly-legal app name", () => {
    const name = flyAppName("hosted/alice.near@app.example.com");
    expect(name).toMatch(/^bos-[a-z0-9-]+-[0-9a-f]{6}$/);
    expect(name.length).toBeLessThanOrEqual(30);
    expect(name).toBe(flyAppName("hosted/alice.near@app.example.com"));
    expect(flyAppName("hosted/alice.near@app.example.com")).not.toBe(
      flyAppName("hosted/bob.near@app.example.com"),
    );
  });
});

const flyReady = (): boolean =>
  Boolean(process.env.FLY_API_TOKEN) && Boolean(process.env.FLY_TEST_IMAGE);

describe.skipIf(!flyReady())("FlyHostingAdapter (live)", () => {
  const layer = flyHostingLayers({ region: process.env.FLY_REGION });
  let runtime: ManagedRuntime.ManagedRuntime<HostingAdapter | StageTeardown, never>;
  let adapter: HostingAdapterService;
  let teardown: StageTeardown["Service"];

  const TEST_STAGE = `fly-adapter-test-${process.pid}`;
  const descriptor: RuntimeDescriptor = {
    stage: TEST_STAGE,
    image: process.env.FLY_TEST_IMAGE ?? "",
    identityEnv: { BOS_ACCOUNT: "silo-test.near", BOS_GATEWAY: "silo-zone.example" },
  };

  const setup = async () => {
    runtime = ManagedRuntimeNS.make(layer);
    adapter = (await runtime.runPromise(HostingAdapter)) as HostingAdapterService;
    teardown = (await runtime.runPromise(StageTeardown)) as StageTeardown["Service"];
  };

  afterAll(async () => {
    await runtime?.dispose();
  });

  it("deploys blue/green, converges, stops, restarts, and destroys", async () => {
    await setup();
    const deployed = await runtime.runPromise(adapter.deploy(descriptor));
    expect(deployed.url).toBe(`https://${flyAppName(TEST_STAGE)}.fly.dev`);

    const second = await runtime.runPromise(adapter.deploy(descriptor));
    expect(second.url).toBe(deployed.url);

    const snapshot = await runtime.runPromise(adapter.current(TEST_STAGE));
    expect(snapshot.running).toBe(true);

    await runtime.runPromise(adapter.stop(TEST_STAGE));
    const stopped = await runtime.runPromise(adapter.current(TEST_STAGE));
    expect(stopped.running).toBe(false);

    await runtime.runPromise(adapter.restart(TEST_STAGE));

    await runtime.runPromise(teardown.destroy(TEST_STAGE));
    const gone = await runtime.runPromise(adapter.current(TEST_STAGE));
    expect(gone.running).toBe(false);
  });
});
