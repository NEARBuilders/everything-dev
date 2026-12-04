import { API, App, Plugin, UI } from "everything-dev/descriptor";

/**
 * The everything.dev runtime — the framework's own app.
 * Authored fields only — production URLs and integrity are pipeline state.
 * Workspace secret lists are declared by the deploying runtime (the child
 * overrides own its secret surface); the base declares composition.
 */
export default App({
  name: "everything.dev",
  account: "dev.everything.near",
  domain: "everything.dev",
  title: "everything.dev",
  description:
    "Open runtime for apps on NEAR, composed from published config and loaded through a shared host, UI, and API runtime.",
  staging: { domain: "dev.everything.dev" },
  repository: "https://github.com/everything-project/everything-dev",
  ci: { railway: { service: "app" } },
  cdn: { origin: "https://cdn.everything.dev", upload: "https://upload.everything.dev" },
  host: { path: "host" },
  ui: UI({ path: "ui" }),
  api: API({
    path: "api",
    variables: { gatewayDomains: "everything.dev,dev.everything.dev" },
    secrets: ["API_DATABASE_URL", "BETTER_AUTH_SECRET"],
  }),
  auth: Plugin("auth").path("plugins/auth", {
    name: "@everything-dev/auth-plugin",
    ui: { name: "auth-ui", path: "plugins/auth/ui" },
    secrets: [
      "AUTH_DATABASE_URL",
      "BETTER_AUTH_SECRET",
      "GITHUB_CLIENT_SECRET",
      "GOOGLE_CLIENT_SECRET",
      "FASTNEAR_API_KEY",
      "TWILIO_ACCOUNT_SID",
      "TWILIO_AUTH_TOKEN",
      "TWILIO_PHONE_NUMBER",
      "RESEND_API_KEY",
      // Dev/test-only seeding seam (ADR 0038 addendum) — declared so the
      // regression stacks' env reaches the plugin; never set in production.
      "AUTH_BOOTSTRAP_ADMIN_API_KEY",
    ],
    variables: {
      organizationMembershipLimit: 1000,
      deviceLink: { clientId: "everything-dev-web" },
      passkey: { rpID: "everything.dev", rpName: "everything.dev" },
      socialProviders: { github: {}, google: {} },
      referral: { maskReferredUserEmail: true },
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      siwn: {
        recipients: {
          mainnet: "dev.everything.near",
          testnet: "dev.everything.testnet",
        },
        // near-kit's default mainnet RPC (free.rpc.fastnear.com) accepted
        // signed broadcasts and silently dropped them post-acceptance
        // (2026-11-04 incident). Pin every on-chain WRITE this plugin makes —
        // the relayer's submission, gas keys, sub-account rollbacks — to an
        // endpoint with a real transaction pool. Children inherit this
        // through extends.
        rpcUrl: "https://rpc.mainnet.near.org",
        // Reads (SIWN verification, view calls, availability checks) stay on
        // the fast endpoint — the incident was broadcast drops, not bad
        // reads, and rpc.mainnet.near.org answers a login's access-key query
        // ~25x slower (~3.2s vs ~130ms), which put seconds on every
        // named-account login. Combined with better-near-auth fetching the
        // access key exactly once per verify.
        readRpcUrl: "https://free.rpc.fastnear.com",
        // The permission surface is fully config-declared (ADR 0028) — the
        // plugin ships no defaults. This is the canonical posture for the
        // root runtime; child runtimes inherit it through extends and
        // override per-statement. Transcribed from the pre-config behavior
        // so nothing changes for this runtime.
        permissions: {
          areas: ["node-operations", "finance", "things", "stake", "events"],
          statements: {
            organization: ["update", "delete"],
            member: ["create", "update", "delete"],
            invitation: ["create", "cancel"],
            team: ["create", "update", "delete"],
            ac: ["create", "read", "update", "delete"],
            apiKey: ["create", "read", "update", "delete"],
            email: ["read"],
          },
          roles: {
            owner: {
              organization: ["update", "delete"],
              member: ["create", "update", "delete"],
              invitation: ["create", "cancel"],
              team: ["create", "update", "delete"],
              ac: ["create", "read", "update", "delete"],
              apiKey: ["create", "read", "update", "delete"],
              email: ["read"],
            },
            admin: {
              organization: ["update"],
              member: ["create", "update", "delete"],
              invitation: ["create", "cancel"],
              team: ["create", "update", "delete"],
              ac: ["create", "read", "update", "delete"],
              apiKey: ["create", "read", "update", "delete"],
              email: ["read"],
            },
            member: {
              organization: [],
              member: [],
              invitation: [],
              team: [],
              ac: ["read"],
              apiKey: ["read"],
              email: [],
            },
          },
        },
        // The NEP-366 relayer, ephemeral mode (the gas keypair is generated
        // at boot and stored encrypted in the relayerKey table): publishes
        // relay a scoped delegate action signed locally instead of
        // broadcasting with raw key material, so deploy secrets carry no
        // writer key and every write lands in the relayedTransaction audit
        // table. Gas cap equals the CLI publish's prepaid gas (300 Tgas);
        // the allowlist is the registry namespace itself.
        relayer: {
          whitelistedContracts: ["dev.everything.near"],
          maxGasPerTransaction: "300000000000000",
          maxDepositPerTransaction: "0",
        },
      },
    },
  }),
  plugins: {
    registry: Plugin("registry").path("plugins/registry", {
      variables: { registryNamespace: "dev.everything.near" },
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
        hostOrigin: "http://localhost:4100",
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
});
