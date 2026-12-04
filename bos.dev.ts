import { type AppDescriptor, Plugin } from "everything-dev/descriptor";

/**
 * Dev overlay for the everything.dev runtime (bos.app.ts) — merged
 * child-wins over the resolved config when the environment is development.
 * Never published.
 *
 * ADR 0057: the plugins map never inherits — this overlay re-declares the
 * full map (mirrors bos.app.ts) to override one plugin's variable
 * (agent-loop's hostOrigin follows this checkout's drifted dev port 3100;
 * restarts retry the preferred 3000 block, so revisit after a clean boot).
 */
export default {
  plugins: {
    registry: Plugin("registry").path("plugins/registry", {
      variables: { registryNamespace: "dev.everything.near" },
      // Mirrors bos.app.ts — the overlay re-declares the full map.
      requires: ["auth"],
    }),
    template: Plugin("template").path("plugins/_template", {
      name: "@every-plugin/template",
      secrets: ["TEMPLATE_DATABASE_URL"],
    }),
    proposals: Plugin("proposals").path("plugins/proposals", {
      secrets: ["PROPOSALS_DATABASE_URL"],
    }),
    votes: Plugin("votes").path("plugins/votes", {
      secrets: ["VOTES_DATABASE_URL"],
    }),
    deployments: Plugin("deployments").path("plugins/deployments", {
      name: "@everything-dev/deployments-plugin",
      variables: {
        substrate: "docker",
      },
      ui: { name: "deployments-ui", path: "plugins/deployments/ui" },
    }),
    ai: Plugin("ai").path("plugins/ai", {
      name: "@everything-dev/ai-plugin",
      variables: {
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-4o-mini",
      },
      secrets: ["AI_API_KEY"],
      ui: { name: "ai-ui", path: "plugins/ai/ui" },
    }),
    "agent-loop": Plugin("agent-loop").path("plugins/agent-loop", {
      name: "@everything-dev/agent-loop-plugin",
      variables: {
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-4o-mini",
        hostOrigin: "http://localhost:3000",
      },
      secrets: ["AI_API_KEY"],
      ui: { name: "agent-loop-ui", path: "plugins/agent-loop/ui" },
    }),
    docs: Plugin("docs").path("plugins/docs", {
      name: "@everything-dev/docs-plugin",
      ui: { name: "docs-ui", path: "plugins/docs/ui" },
    }),
    "agent-connect": Plugin("agent-connect").path("plugins/agent-connect", {
      name: "@everything-dev/agent-connect-plugin",
      variables: {
        apiBaseUrl: "https://api.agentsonintents.com",
      },
      secrets: [
        "NEAR_INTENTS_AGENT_API_KEY",
        "AGENT_CONNECT_ENCRYPTION_KEY",
        "AGENT_CONNECT_DATABASE_URL",
      ],
    }),
    "runtime-map": Plugin("runtime-map").path("plugins/runtime-map", {
      name: "@everything-dev/runtime-map-plugin",
      ui: { name: "runtime-map-ui", path: "plugins/runtime-map/ui" },
    }),
  },
} satisfies Partial<AppDescriptor>;
