import { execFileSync } from "node:child_process";
import { createPluginRuntime } from "every-plugin";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import DeploymentsPlugin from "../../plugins/deployments/src/index";
import { authedContext, getPluginClient } from "./setup";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const IMAGE = "bos-regression-ssr:d5aa8b44";
const STAGE = `stages-route-test-${process.pid}`;
const NAMESPACE = { account: "vault-test.near", gateway: "vault-test.dev" };

function dockerAvailable(): boolean {
  try {
    execFileSync("docker", ["version", "--format", "{{.Server.Version}}"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

function imagePresent(): boolean {
  try {
    execFileSync("docker", ["image", "inspect", IMAGE], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

const runnable = dockerAvailable() && imagePresent();

let deploymentsEntry: { client: unknown; router: unknown } | null = null;

const deploymentsClientEntry = async (): Promise<Record<string, unknown>> => {
  if (!deploymentsEntry) {
    const deploymentsRuntime = createPluginRuntime({
      registry: {
        "@everything-dev/deployments-plugin": {
          module: DeploymentsPlugin,
          description: "Stage orchestration (test composition)",
        },
      },
      secrets: {},
    });
    const deployments = await deploymentsRuntime.usePlugin("@everything-dev/deployments-plugin", {
      variables: { substrate: "docker" },
      secrets: {},
    });
    deploymentsEntry = { client: deployments.createClient, router: deployments.router };
  }
  return { deployments: deploymentsEntry };
};

describe.skipIf(!runnable)("hosting stage routes (docker substrate)", () => {
  beforeAll(() => {
    try {
      execFileSync("docker", ["rm", "-f", `bos-hosting-${STAGE}`], { stdio: "pipe" });
    } catch {
      return;
    }
  });

  afterAll(() => {
    try {
      execFileSync("docker", ["rm", "-f", `bos-hosting-${STAGE}`], { stdio: "pipe" });
    } catch {
      return;
    }
  });

  it("refuses unauthenticated stage deploys", async () => {
    const client = await getPluginClient(undefined, await deploymentsClientEntry());
    await expect(client.hosting.stages.deploy({ stage: STAGE, ...NAMESPACE })).rejects.toThrow(
      /Authentication required/,
    );
  });

  it("deploys, observes, and destroys a stage", async () => {
    const client = await getPluginClient(
      authedContext("operator-1"),
      await deploymentsClientEntry(),
    );
    const deployed = await client.hosting.stages.deploy({
      stage: STAGE,
      ...NAMESPACE,
      image: IMAGE,
    });
    expect(deployed.status).toBe("deployed");
    expect(deployed.image).toBe(IMAGE);
    expect(deployed.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const status = await client.hosting.stages.status({ stage: STAGE });
    expect(status.status).toBe("running");
    expect(status.image).toBe(IMAGE);

    const destroyed = await client.hosting.stages.destroy({ stage: STAGE });
    expect(destroyed.status).toBe("destroyed");

    const after = await client.hosting.stages.status({ stage: STAGE });
    expect(after.status).toBe("stopped");
  });

  it("refuses a deploy when the namespace has no image pin and none is passed", async () => {
    const client = await getPluginClient(
      authedContext("operator-1"),
      await deploymentsClientEntry(),
    );
    await expect(
      client.hosting.stages.deploy({
        stage: `no-pin-${process.pid}`,
        account: "vault-test.near",
        gateway: "vault-test.dev",
      }),
    ).rejects.toThrow(/No image pin in force/);
  });
});
