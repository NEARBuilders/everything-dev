import { colors, icons } from "../../utils/theme";
import { exitCodeFor } from "../exit-codes";
import type { ResultRenderer } from "./context";

export const installRenderers: Record<string, ResultRenderer> = {
  install: async (result, _ctx) => {
    console.log();
    if (exitCodeFor(result) === 1) {
      console.error(colors.error(`${icons.err} ${result.error ?? "bos install failed"}`));
      process.exit(1);
    }
    for (const entry of result.drift ?? []) {
      console.log(colors.yellow(`  drift ${entry.surface}: ${entry.detail}`));
    }
    if (result.status === "drift") {
      console.error(
        colors.error(
          `${icons.err} bos-rendered surfaces drifted from hand edits — run bos install to render, or revert the edits`,
        ),
      );
      process.exit(1);
    }
    const parts = [
      `mode=${result.mode}`,
      `deps=${result.deps ?? "n/a"}`,
      ...(result.pnpmVersion ? [`pnpm=${result.pnpmVersion}`] : []),
      ...(result.prepare ? [`prepare=${result.prepare}`] : []),
      ...(result.types ? [`types=${result.types}`] : []),
    ];
    console.log(`${colors.green(icons.ok)} install.ok ${parts.join(" ")}`);
    console.log(colors.dim(`  release: ${result.release ?? "latest via extends"}`));
    if (result.types === "failed") {
      console.error(colors.error(`${icons.err} types generation failed: ${result.typesError}`));
      process.exit(1);
    }
    console.log();
  },
};
