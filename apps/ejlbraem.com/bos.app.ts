import { App } from "everything-dev/descriptor";
export default App({
  name: "ejlbraem.com",
  extends: "bos://dev.everything.near/everything.dev",
  account: "ejlbraem.near",
  domain: "ejlbraem.com",
  title: "Elliot Braem",
  description: "Links to what I build and where I am — GitHub, X, LinkedIn.",
  repository: "https://github.com/NEARBuilders/everything-dev",
  staging: {
    domain: "dev.everything.dev"
  },
  starter: "simple",
  ci: {
    railway: {
      service: "app"
    }
  },
  cdn: {
    origin: "https://cdn.everything.dev",
    upload: "https://upload.everything.dev"
  },
  ui: {
    path: "ui"
  },
});
