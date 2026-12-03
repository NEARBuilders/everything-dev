import { Context, DateTime, Effect } from "effect";

export interface RuntimeMapStatus {
  status: "ok";
  timestamp: string;
}

export class RuntimeMapService {
  ping(): Effect.Effect<RuntimeMapStatus> {
    return Effect.map(DateTime.now, (now) => ({
      status: "ok" as const,
      timestamp: DateTime.formatIso(now),
    }));
  }
}

export class RuntimeMapClient extends Context.Service<RuntimeMapClient, RuntimeMapService>()(
  "runtime-map/Client",
) {}
