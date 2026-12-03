import * as AI from "@alchemy.run/ai";
import { Platform } from "./platform-mcp.ts";
import { SaveNote } from "./tools.ts";

export class TenantTurn extends AI.Process<TenantTurn>()("TenantTurn", {
  description: "Run one turn of the tenant loop: compose, verify, publish.",
})`
  You are running one turn of the tenant loop on the workspace you were told.
  Look everything up about the runtime with ${Platform} first.
  Record what the turn did with ${SaveNote}.
  Compose deliberately, verify the born-healthy gates, then publish.
` {}
