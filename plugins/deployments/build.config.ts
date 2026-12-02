import type { PluginBaseConfigOptions } from "every-plugin/build/rspack";

const config: PluginBaseConfigOptions = {
  externals: ["alchemy", "everything-dev/hosting/docker", "everything-dev/hosting/fly"],
};

export default config;
