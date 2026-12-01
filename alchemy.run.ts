import * as Fly from "@alchemy.run/fly";
import * as Alchemy from "alchemy";
import { Stage } from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { flyAppName } from "everything-dev/hosting/fly";

const account = Config.String("BOS_ACCOUNT");
const gateway = Config.String("BOS_GATEWAY");
const image = Config.String("BOS_IMAGE");
const authSecret = Config.Redacted("BETTER_AUTH_SECRET");
const stageRegion = Config.String("FLY_REGION").pipe(Config.withDefault("iad"));

export default Alchemy.Stack(
  "BosStages",
  { providers: Fly.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const bootAccount = yield* account;
    const bootGateway = yield* gateway;
    const bootImage = yield* image;
    const secret = yield* authSecret;
    const region = yield* stageRegion;
    const stage = yield* Stage;
    const port = 4100;

    const app = yield* Fly.App("Host", { name: flyAppName(stage) });
    yield* Fly.IpAssignment("Public", { app, type: "shared_v4" });
    const machine = yield* Fly.Machine("Runtime", {
      app,
      region,
      image: bootImage,
      env: {
        BOS_ACCOUNT: bootAccount,
        BOS_GATEWAY: bootGateway,
        BETTER_AUTH_SECRET: Redacted.value(secret),
        PORT: String(port),
      },
      guest: { cpuKind: "shared", cpus: 2, memoryMb: 2048 },
      services: [
        {
          protocol: "tcp",
          internalPort: port,
          ports: [
            { port: 80, handlers: ["http"], forceHttps: true },
            { port: 443, handlers: ["tls", "http"] },
          ],
          checks: [
            {
              type: "http",
              port,
              path: "/health",
              interval: "10s",
              timeout: "2s",
              gracePeriod: "30s",
            },
          ],
        },
      ],
      deploy: { strategy: "bluegreen", healthTimeout: "300 seconds" },
    });
    return { url: app.url, appName: app.appName, machineId: machine.machineId };
  }),
);
