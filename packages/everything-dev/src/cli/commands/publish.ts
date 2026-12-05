import * as p from "@clack/prompts";
import { formatCapabilityLine } from "../../services/capability-recipes";
import { formatCompositionDelta } from "../../services/plugin-composition";
import { colors, frames, gradients, icons } from "../../utils/theme";
import { exitCodeFor } from "../exit-codes";
import { failedDeployLegs, renderDeployLegs, renderTrainFailure } from "../render/deploy";
import { renderBuildWarnings } from "../render/deploy-train";
import type { CommandContext, ResultRenderer } from "./context";

export const rollbackPreCall = async (ctx: CommandContext): Promise<void> => {
  const input = ctx.input;
  const client = ctx.client;
  const descriptor = ctx.descriptor;
  const rollbackInput = input as {
    listOnly?: boolean;
    version?: string;
    previous?: boolean;
    [key: string]: unknown;
  };
  if (
    descriptor.key === "rollback" &&
    !rollbackInput.listOnly &&
    !rollbackInput.version &&
    !rollbackInput.previous
  ) {
    const listing = await (client as any).rollback({ ...rollbackInput, listOnly: true });
    if (listing.status !== "list" || !listing.history?.length) {
      console.error(listing.error ?? "No publish history found");
      process.exit(1);
    }
    console.log();
    const selection = await p.select({
      message: "Roll back to which publish?",
      options: listing.history.map(
        (entry: {
          blockHeight: number;
          blockTimestamp: string;
          txHash?: string;
          summary: string;
        }) => ({
          value: String(entry.blockHeight),
          label: `${entry.blockTimestamp}  (block ${entry.blockHeight})`,
          hint: entry.summary,
        }),
      ),
    });
    if (p.isCancel(selection)) {
      return;
    }
    rollbackInput.version = selection as string;
  }
};

export const publishRenderers: Record<string, ResultRenderer> = {
  capabilityAdd: async (result, ctx) => {
    const input = ctx.input as { json?: boolean };
    if (input.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    console.log();
    if (result.status === "error") {
      console.error(colors.error(`${icons.err} ${result.capability} recipe failed`));
      if (result.error) console.error(`[CLI] ${result.error}`);
      process.exit(1);
    }
    const headline =
      result.status === "added"
        ? colors.green(`${icons.ok} Added capability ${result.capability}`)
        : colors.cyan(
            `${icons.ok} Capability ${result.capability} already in place — nothing to do`,
          );
    console.log(headline);
    if (result.delta) console.log(colors.dim(formatCompositionDelta(result.delta)));
    console.log(colors.dim(formatCapabilityLine(result)));
    if (result.affordance && result.affordance.files.length > 0) {
      console.log(`  ${colors.dim("Affordance files:")}`);
      for (const file of result.affordance.files) console.log(`    ${file}`);
    }
    if (result.secrets && result.secrets.length > 0) {
      console.log(`  ${colors.dim("Secrets to set:")}`);
      for (const secret of result.secrets)
        console.log(`    ${secret} ${colors.dim("(bos secrets set / .env in dev)")}`);
    }
    if (result.env && result.env.length > 0) {
      console.log(`  ${colors.dim("Config variables / env:")}`);
      for (const name of result.env) console.log(`    ${name}`);
    }
    if (result.skill) {
      console.log(
        `  ${colors.dim("Next skill:")} pnpm dlx @tanstack/intent@latest load ${result.skill}`,
      );
    }
    for (const note of result.notes ?? []) console.log(`  ${colors.dim(note)}`);
    console.log();
    return;
  },

  pluginAdd: async (result, _ctx) => {
    console.log();
    if (result.status === "already-composed") {
      console.log(colors.cyan(`${icons.ok} ${result.key} is already composed — nothing to do`));
    } else {
      console.log(colors.green(`${icons.ok} Added plugin ${result.key}`));
      if (result.development) console.log(`  ${colors.dim("Development:")} ${result.development}`);
      if (result.production) console.log(`  ${colors.dim("Production:")} ${result.production}`);
      if (result.resolved) console.log(`  ${colors.dim("Resolved:")} ${result.resolved}`);
    }
    if (result.delta) console.log(colors.dim(formatCompositionDelta(result.delta)));
    for (const notice of result.notices ?? []) console.log(`  ${colors.dim(notice)}`);
    console.log();
    return;
  },

  pluginRemove: async (result, _ctx) => {
    console.log();
    if (result.status === "not-composed") {
      console.log(colors.cyan(`${icons.ok} ${result.key} is not composed — nothing to do`));
    } else {
      console.log(colors.green(`${icons.ok} Removed plugin ${result.key}`));
    }
    if (result.delta) console.log(colors.dim(formatCompositionDelta(result.delta)));
    console.log();
    return;
  },

  pluginList: async (result, _ctx) => {
    console.log();
    console.log(colors.cyan(frames.top(52)));
    console.log(`  ${icons.config} ${gradients.cyber("PLUGINS")}`);
    console.log(colors.cyan(frames.bottom(52)));
    console.log();
    if (result.plugins.length === 0) {
      console.log(colors.dim("  No plugins configured"));
    } else {
      for (const pluginItem of result.plugins) {
        console.log(`  ${colors.cyan(pluginItem.key)}`);
        if (pluginItem.development)
          console.log(`    ${colors.dim("Development:")} ${pluginItem.development}`);
        if (pluginItem.production)
          console.log(`    ${colors.dim("Production:")} ${pluginItem.production}`);
      }
    }
    console.log();
    return;
  },

  pluginPublish: async (result, _ctx) => {
    console.log();
    console.log(colors.green(`${icons.ok} Published plugin ${result.key}`));
    if (result.path) console.log(`  ${colors.dim("Path:")} ${result.path}`);
    if (result.production) console.log(`  ${colors.dim("Production:")} ${result.production}`);
    if (result.version) console.log(`  ${colors.dim("Version:")} ${result.version}`);
    if (result.pointerDigest)
      console.log(`  ${colors.dim("Pointer digest:")} ${result.pointerDigest}`);
    console.log();
    return;
  },

  registryUse: async (result, _ctx) => {
    console.log();
    if (exitCodeFor(result) === 1) {
      console.error(colors.error(`${icons.err} ${result.error || "Unknown error"}`));
      process.exit(1);
    }
    console.log(
      colors.green(
        `${icons.ok} ${result.status === "dry-run" ? "Dry run" : "Composed"} from ${result.from}`,
      ),
    );
    for (const section of result.applied) {
      console.log(`  ${colors.green("+")} ${section}`);
    }
    if (result.configPath) {
      console.log(`  ${colors.dim("Config:")} ${result.configPath}`);
    }
    if (result.status === "updated") {
      console.log(colors.dim("  Run bos types gen to refresh generated types."));
    }
    console.log();
    return;
  },

  publish: async (result, _ctx) => {
    if (result.status === "dry-run") {
      console.log();
      console.log(colors.cyan(`${icons.ok} Dry run complete`));
      console.log(`  ${colors.dim("Registry URL:")} ${result.registryUrl}`);
      console.log();
      return;
    }

    if (exitCodeFor(result) === 1) {
      renderTrainFailure(result);
      process.exit(1);
    }

    if (result.status === "published") {
      console.log();
      console.log(colors.green(`${icons.ok} Published successfully`));
      console.log(`  ${colors.dim("Registry URL:")} ${result.registryUrl}`);
      if (result.txUrl) {
        console.log(`  ${colors.dim("Transaction:")} ${result.txUrl}`);
      } else if (result.txHash) {
        console.log(`  ${colors.dim("Transaction:")} ${result.txHash}`);
      }
      if (result.built && result.built.length > 0) {
        console.log(`  ${colors.dim("Built:")} ${result.built.join(", ")}`);
      }
      if (result.skipped && result.skipped.length > 0) {
        console.log(`  ${colors.dim("Skipped:")} ${result.skipped.join(", ")}`);
      }
      if (result.deployResults) {
        const warnings = result.deployResults.flatMap((r: any) => r.warnings ?? []);
        if (warnings.length > 0) {
          console.log();
          console.log(`  ${colors.yellow("⚠")} Build warnings:`);
          for (const w of warnings) {
            console.log(`    ${colors.dim(w)}`);
          }
        }
      }
      console.log();
      return;
    }
  },

  rollback: async (result, _ctx) => {
    const rollbackResult = result as any;
    if (rollbackResult.status === "error") {
      console.log();
      console.log(colors.error(`${icons.err} Roll back failed`));
      if (rollbackResult.error) {
        console.log(`  ${colors.dim("Error:")} ${rollbackResult.error}`);
      }
      if (rollbackResult.verification) {
        console.log();
        for (const check of rollbackResult.verification) {
          const mark = check.ok ? colors.green(icons.ok) : colors.error(icons.err);
          const reason = check.reason ? colors.dim(` — ${check.reason}`) : "";
          console.log(`  ${mark} ${check.remote}${reason}`);
        }
      }
      console.log();
      process.exit(1);
    }

    if (rollbackResult.status === "dry-run") {
      console.log();
      console.log(colors.cyan(`${icons.ok} Rollback dry run complete`));
      console.log(`  ${colors.dim("Registry URL:")} ${rollbackResult.registryUrl}`);
      console.log();
      return;
    }

    console.log();
    console.log(colors.green(`${icons.ok} Rolled back`));
    console.log(`  ${colors.dim("Registry URL:")} ${rollbackResult.registryUrl}`);
    if (rollbackResult.txHash) {
      console.log(`  ${colors.dim("Transaction:")} ${rollbackResult.txHash}`);
    }
    console.log();
    return;
  },

  promote: async (result, _ctx) => {
    const promoteResult = result as any;
    if (promoteResult.status === "error") {
      console.log();
      console.log(colors.error(`${icons.err} Promote failed`));
      if (promoteResult.error) {
        console.log(`  ${colors.dim("Error:")} ${promoteResult.error}`);
      }
      if (promoteResult.verification) {
        console.log();
        for (const check of promoteResult.verification) {
          const mark = check.ok ? colors.green(icons.ok) : colors.error(icons.err);
          const reason = check.reason ? colors.dim(` — ${check.reason}`) : "";
          console.log(`  ${mark} ${check.remote}${reason}`);
        }
      }
      console.log();
      process.exit(1);
    }

    if (promoteResult.status === "dry-run") {
      console.log();
      console.log(colors.cyan(`${icons.ok} Promote dry run complete`));
      console.log(`  ${colors.dim("Registry URL:")} ${promoteResult.registryUrl}`);
      console.log();
      return;
    }

    console.log();
    console.log(colors.green(`${icons.ok} Promoted — the recorded deployment is live again`));
    console.log(`  ${colors.dim("Registry URL:")} ${promoteResult.registryUrl}`);
    if (promoteResult.txHash) {
      console.log(`  ${colors.dim("Transaction:")} ${promoteResult.txHash}`);
    }
    console.log(`  ${colors.dim("Lockfile:")} bos.lock.json now freezes the promoted composition`);
    console.log();
    return;
  },

  deploy: async (result, _ctx) => {
    const deployResult = result as any;
    if (deployResult.status === "list") {
      console.log();
      console.log(colors.cyan("Recent publishes (audit trail)"));
      for (const entry of deployResult.history ?? []) {
        console.log(
          `  ${entry.blockTimestamp}  ${colors.dim(`block ${entry.blockHeight}`)}${entry.publishedAt ? colors.dim(`  ${entry.publishedAt}`) : ""}`,
        );
      }
      console.log();
      return;
    }
    if (deployResult.pointerDigest) {
      console.log(`  ${colors.dim("Pointer digest:")} ${deployResult.pointerDigest}`);
    }
    if (deployResult.status === "dry-run") {
      console.log();
      console.log(colors.cyan(`${icons.ok} Dry run complete`));
      console.log(`  ${colors.dim("Registry URL:")} ${deployResult.registryUrl}`);
      console.log();
      return;
    }

    if (deployResult.status === "error") {
      renderTrainFailure(deployResult);
      process.exit(1);
    }

    if (deployResult.status === "deployed") {
      console.log();
      console.log(colors.green(`${icons.ok} Deploy complete`));
      console.log(`  ${colors.dim("live config:")} ${deployResult.registryUrl}`);
      if (deployResult.txUrl) {
        console.log(`  ${colors.dim("transaction:")} ${deployResult.txUrl}`);
      } else if (deployResult.txHash) {
        console.log(`  ${colors.dim("transaction:")} ${deployResult.txHash}`);
      }
      if (deployResult.image) {
        console.log(`  ${colors.dim("image:")} ${deployResult.image}`);
      }
      if (deployResult.service) {
        console.log(`  ${colors.dim("railway:")} redeployed ${deployResult.service}`);
      }
      if (deployResult.built && deployResult.built.length > 0) {
        console.log(`  ${colors.dim("built:")} ${deployResult.built.join(", ")}`);
      }
      if (deployResult.skipped && deployResult.skipped.length > 0) {
        console.log(`  ${colors.dim("skipped:")} ${deployResult.skipped.join(", ")}`);
      }
      if (deployResult.deployResults) {
        renderBuildWarnings(
          deployResult.deployResults as Array<{ key: string; warnings?: string[] }>,
        );
      }
      renderDeployLegs(deployResult.legs);
      console.log();
      return;
    }

    if (deployResult.status === "published") {
      const failedLegs = failedDeployLegs(deployResult.legs);
      console.log();
      console.log(
        colors.yellow(
          failedLegs.length > 0
            ? `${icons.err} Config published, but the ${failedLegs.join(" and ")} leg(s) failed`
            : `${icons.err} Config published, but a deploy leg failed`,
        ),
      );
      console.log(`  ${colors.dim("Registry URL:")} ${deployResult.registryUrl}`);
      if (deployResult.txUrl ?? deployResult.txHash) {
        console.log(`  ${colors.dim("Transaction:")} ${deployResult.txUrl ?? deployResult.txHash}`);
      }
      if (deployResult.error) {
        console.log(`  ${colors.dim("Error:")} ${deployResult.error}`);
      }
      renderDeployLegs(deployResult.legs);
      console.log();
      process.exit(1);
    }
  },
};
