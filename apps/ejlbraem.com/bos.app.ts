import { App } from "everything-dev/descriptor";

// Authored app descriptor. The published config is canonicalized to JSON
// from this file; dev-only overrides live in bos.dev.ts (never published).
export default App({
  name: "ejlbraem.com",
  // The base runtime this app extends — inherit the platform, override only what you change.
  extends: "bos://dev.everything.near/everything.dev",
  // The NEAR account this app publishes under.
  account: "ejlbraem.near",
  // The gateway: FastKV lookup key and public ingress for this runtime.
  domain: "ejlbraem.com",
  // Human-readable runtime title (surfaced by the UI).
  title: "Elliot Braem",
  // Human-readable runtime description.
  description: "Links to what I build and where I am — GitHub, X, LinkedIn.",
  // GitHub repository tarball source used by `bos init` templates.
  repository: "https://github.com/NEARBuilders/everything-dev",
  // Staging environment identity.
  staging: {
    domain: "dev.everything.dev"
  },
  // Authoring-only: the starter level this child was scaffolded with (simple | advanced).
  starter: "simple",
  // CI settings: runtime image name, Railway service.
  ci: {
    railway: {
      service: "app"
    }
  },
  // CDN origin serving this runtime's built bundles.
  cdn: {
    origin: "https://cdn.everything.dev",
    upload: "https://upload.everything.dev"
  },
  // Local UI workspace override.
  ui: {
    path: "ui"
  },
});
