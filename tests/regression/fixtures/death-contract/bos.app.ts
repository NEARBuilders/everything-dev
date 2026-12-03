import { API, App, Plugin, UI } from "everything-dev/descriptor";

export default App({
  name: "death-contract.test",
  account: "death-contract.test",
  title: "Death Contract Fixture",
  host: { path: "host" },
  ui: UI({ path: "ui" }),
  api: API({ path: "api" }),
  plugins: {
    fakea: Plugin("fakea").path("plugins/fake-a"),
    fakeb: Plugin("fakeb").path("plugins/fake-b"),
  },
});
