import type { InitComposition } from "../../contract";
import { colors } from "../../utils/theme";

function entryDetail(entry: InitComposition["declared"][number]): string {
  const parts: string[] = [];
  parts.push(entry.source === "local" ? "local workspace" : "extends parent");
  if (entry.mounts.length > 0) parts.push(`mounts: ${entry.mounts.join(", ")}`);
  if (entry.secrets.length > 0) parts.push(`secrets: ${entry.secrets.join(", ")}`);
  return parts.join(" · ");
}

export function printComposition(composition: InitComposition): void {
  console.log(`  ${colors.dim("Composition (ADR 0057):")}`);
  console.log(`    ${colors.dim("Inherited at app level:")} ${composition.inherited.join(", ")}`);
  if (composition.declared.length === 0) {
    console.log(
      `    ${colors.dim("Declared plugins:")} none — add with --compose or edit plugins in bos.app.ts`,
    );
    return;
  }
  console.log(`    ${colors.dim("Declared plugins:")}`);
  for (const entry of composition.declared) {
    console.log(`      ${entry.key} ${colors.dim(`(${entryDetail(entry)})`)}`);
  }
}
