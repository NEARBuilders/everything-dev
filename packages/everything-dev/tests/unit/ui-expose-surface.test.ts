import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const COMPONENTS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "ui",
  "src",
  "components",
);

const read = (file: string): string => readFileSync(join(COMPONENTS_DIR, file), "utf8");

const exportSourcesOf = (content: string): string[] =>
  [...content.matchAll(/from "([^"]+)";/g)].map((match) => match[1] ?? "");

describe("the ./components expose surface (ADR 0059 §4)", () => {
  it("ships shadcn primitives only — every export comes from ./ui/*", () => {
    const sources = exportSourcesOf(read("expose.ts"));
    expect(sources.length).toBeGreaterThan(0);
    const foreign = sources.filter((source) => !source.startsWith("./ui/"));
    expect(foreign).toEqual([]);
  });

  it("is re-exported wholesale by the core barrel — no drifted copies", () => {
    expect(read("index.ts")).toContain('export * from "./expose";');
  });

  it("does not leak app-flavored components into the expose", () => {
    const expose = read("expose.ts");
    for (const appFlavored of [
      "confirm-dialog",
      "document-fallback",
      "empty-state",
      "info-popover",
      "info-row",
      "local-date",
      "markdown",
      "root-error",
      "root-not-found",
      "router-error",
      "stepper",
      "under-construction",
    ]) {
      expect(expose).not.toContain(`from "./${appFlavored}"`);
    }
  });
});
