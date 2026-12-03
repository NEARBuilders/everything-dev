import "dotenv/config";
import type { PluginConfigInput } from "every-plugin";
import type Plugin from "./src/index";

export default {
  port: Number(process.env.PORT) || 3018,
  config: {
    variables: {},
    secrets: {},
  } satisfies PluginConfigInput<typeof Plugin>,
};
