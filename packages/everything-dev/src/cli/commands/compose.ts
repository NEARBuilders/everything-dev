import { colors, icons } from "../../utils/theme";
import type { ResultRenderer } from "./context";

const short = (digest: string | null | undefined): string =>
  digest ? (digest.length > 12 ? `${digest.slice(0, 12)}…` : digest) : "—";

const stateColor = (state: string): string => {
  if (state === "parity") return colors.green(state);
  if (state === "pointerless" || state === "unlocked") return colors.dim(state);
  return colors.error(state);
};

export const composeRenderers: Record<string, ResultRenderer> = {
  composeStatus: async (result, _ctx) => {
    console.log();
    if (result.status === "error") {
      console.error(colors.error(`${icons.err} ${result.error ?? "bos compose status failed"}`));
      return;
    }
    const verdict =
      result.status === "ok"
        ? colors.green(`${icons.ok} parity`)
        : colors.error(`${icons.err} drift`);
    console.log(`${verdict}  ${colors.dim("target:")} ${result.target}`);
    console.log(
      `${colors.dim("  frozen pointer:")} ${short(result.lockPointerDigest)}  ${colors.dim("serving pointer:")} ${short(result.pointerDigest)}`,
    );
    for (const slot of result.slots) {
      console.log(
        `  ${slot.key.padEnd(24)} ${stateColor(slot.state.padEnd(12))} serving ${short(slot.serving)}  frozen ${short(slot.frozen)}`,
      );
    }
    if (result.slots.length === 0) {
      console.log(colors.dim("  no slots — neither the lockfile nor the pointer carries remotes"));
    }
    console.log();
  },

  composeLog: async (result, _ctx) => {
    console.log();
    if (result.status === "error") {
      console.error(colors.error(`${icons.err} ${result.error ?? "bos compose log failed"}`));
      return;
    }
    console.log(
      `${colors.dim("Publish ledger for")} ${result.account}/${result.gateway}${colors.dim(" — newest first")}`,
    );
    for (const entry of result.entries) {
      console.log(
        `  #${entry.blockHeight}  ${entry.timestamp}  ${colors.dim(short(entry.digest))}  ${entry.change}`,
      );
      if (entry.txHash) {
        console.log(colors.dim(`    tx ${entry.txHash}`));
      }
    }
    if (result.entries.length === 0) {
      console.log(colors.dim("  no publishes recorded for this runtime"));
    }
    console.log();
  },

  composeExplain: async (result, _ctx) => {
    console.log();
    if (result.status === "error") {
      console.error(colors.error(`${icons.err} ${result.error ?? "bos compose explain failed"}`));
      return;
    }
    console.log(
      `${colors.dim("Decision trace for")} ${result.subject} ${colors.dim(`(${result.kind})`)}`,
    );
    for (const line of result.lines) {
      console.log(`  ${line}`);
    }
    console.log();
  },
};
