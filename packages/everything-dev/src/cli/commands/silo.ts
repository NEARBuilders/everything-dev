import type {
  SiloDestroyResult,
  SiloSpawnResult,
  SiloStatusResult,
  SiloStopResult,
} from "../../contract";
import { colors, icons } from "../../utils/theme";
import type { ResultRenderer } from "./context";

export const siloRenderers: Record<string, ResultRenderer> = {
  siloSpawn: async (result: SiloSpawnResult, _ctx) => {
    console.log();
    if (result.status === "error") {
      console.log(colors.error(`${icons.err} Spawn failed: ${result.error}`));
      return;
    }
    console.log(colors.green(`${icons.ok} Silo spawned: ${result.instance}`));
    if (result.url) console.log(`  ${colors.dim("URL:")} ${result.url}`);
    if (result.app && result.url?.includes(".fly.dev")) {
      console.log(`  ${colors.dim("Fly app:")} ${result.app}`);
    }
    if (result.generatedSecret) {
      console.log(`  ${colors.dim("BETTER_AUTH_SECRET:")} ${result.generatedSecret}`);
      if (result.warning) console.log(colors.yellow(`  ⚠ ${result.warning}`));
    }
    console.log();
    return;
  },

  siloStatus: async (result: SiloStatusResult, _ctx) => {
    console.log();
    if (result.status === "error") {
      console.log(colors.error(`${icons.err} Status failed: ${result.error}`));
      return;
    }
    const state = result.status === "running" ? colors.green("running") : colors.dim("stopped");
    console.log(`${icons.ok} ${result.instance}: ${state}`);
    if (result.url) console.log(`  ${colors.dim("URL:")} ${result.url}`);
    if (result.image) console.log(`  ${colors.dim("Image:")} ${result.image}`);
    console.log();
    return;
  },

  siloStop: async (result: SiloStopResult, _ctx) => {
    console.log();
    if (result.status === "error") {
      console.log(colors.error(`${icons.err} Stop failed: ${result.error}`));
      return;
    }
    console.log(colors.green(`${icons.ok} Stopped ${result.instance}`));
    console.log();
    return;
  },

  siloDestroy: async (result: SiloDestroyResult, _ctx) => {
    console.log();
    if (result.status === "not-found") {
      console.log(colors.yellow(`${"⚠"} No silo found for ${result.instance}`));
      return;
    }
    if (result.status === "error") {
      console.log(colors.error(`${icons.err} Destroy failed: ${result.error}`));
      return;
    }
    console.log(colors.green(`${icons.ok} Destroyed ${result.instance}`));
    console.log();
    return;
  },
};
