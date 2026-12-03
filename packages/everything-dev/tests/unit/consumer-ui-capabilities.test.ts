// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkConsumerUiCapabilities,
  consumedExportsOf,
} from "../../src/services/federation/service";

const dirs: string[] = [];
const project = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "consumer-caps-"));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const writeSource = (
  root: string,
  manifestComponents: Array<{ expose: string; exports: string[] }>,
): void => {
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "src", "manifest.gen.json"),
    JSON.stringify({ name: "x", manifestVersion: 2, routes: [], components: manifestComponents }),
  );
};

const writeForwardFacade = (root: string, exports: string[]): void => {
  mkdirSync(join(root, "src"), { recursive: true });
  const lines = [
    'import { remoteComponent, remoteModule, warmComponents } from "everything-dev/ui/remote";',
  ];
  for (const name of exports) {
    lines.push(`export const ${name} = remoteComponent("ui", "./components", "${name}");`);
    lines.push(`export type { ${name}Props } from "./lib/types";`);
  }
  lines.push('export const loadComponents = () => remoteModule("ui", "./components");');
  writeFileSync(join(root, "src", "ui.gen.ts"), lines.join("\n"));
};

const writeReverseFacade = (root: string, key: string, exports: string[]): void => {
  const dir = join(root, "src", "ui-remote.gen", `$${key}`, "ui");
  mkdirSync(dir, { recursive: true });
  const lines = [
    'import { remoteComponent, remoteModule, warmComponents } from "everything-dev/ui/remote";',
  ];
  for (const name of exports) {
    lines.push(`export const ${name} = remoteComponent("${key}", "./ui", "${name}");`);
  }
  lines.push(`export const loadComponents = () => remoteModule("${key}", "./ui");`);
  writeFileSync(join(dir, "index.ts"), lines.join("\n"));
};

const authoredWith = (pluginKeys: string[]): unknown => ({
  app: { ui: { path: "ui" }, host: { production: "https://h.example" } },
  plugins: Object.fromEntries(
    pluginKeys.map((key) => [key, { ui: { name: `${key}-ui`, path: `plugins/${key}/ui` } }]),
  ),
});

describe("checkConsumerUiCapabilities", () => {
  it("passes when every consumed name is published by the source capability", () => {
    const dir = project();
    writeSource(join(dir, "ui"), [{ expose: "./components", exports: ["Button", "ButtonProps"] }]);
    const consumer = join(dir, "plugins", "auth", "ui");
    writeForwardFacade(consumer, ["Button"]);
    writeFileSync(join(dir, "bos.app.ts"), "export default {}");

    const report = checkConsumerUiCapabilities(dir, authoredWith(["auth"]) as never);
    expect(report.ok).toBe(true);
    expect(report.consumers).toHaveLength(1);
    expect(report.consumers[0]?.missing).toEqual([]);
  });

  it("fails naming the consumed exports a replacement dropped", () => {
    const dir = project();
    writeSource(join(dir, "ui"), [{ expose: "./components", exports: [] }]);
    const consumer = join(dir, "plugins", "auth", "ui");
    writeForwardFacade(consumer, ["Button", "Card"]);
    writeFileSync(join(dir, "bos.app.ts"), "export default {}");

    const report = checkConsumerUiCapabilities(dir, authoredWith(["auth"]) as never);
    expect(report.ok).toBe(false);
    expect(report.consumers[0]?.missing.sort()).toEqual([
      "Button",
      "ButtonProps",
      "Card",
      "CardProps",
    ]);
  });

  it("fails a facade addressing a source that is not composed", () => {
    const dir = project();
    writeSource(join(dir, "ui"), [{ expose: "./components", exports: ["Button"] }]);
    const consumer = join(dir, "plugins", "auth", "ui");
    writeReverseFacade(consumer, "calendar", ["MonthPicker"]);
    writeFileSync(join(dir, "bos.app.ts"), "export default {}");

    const report = checkConsumerUiCapabilities(dir, authoredWith(["auth"]) as never);
    expect(report.ok).toBe(false);
    expect(report.consumers[0]?.reason).toContain('source "calendar" is not composed');
  });

  it("reverse facades compare against the plugin source's ./ui capability", () => {
    const dir = project();
    writeSource(join(dir, "ui"), [{ expose: "./components", exports: ["Button"] }]);
    writeSource(join(dir, "plugins", "docs", "ui"), [
      { expose: "./ui", exports: ["NavTree", "NavTreeProps"] },
    ]);
    const coreConsumer = join(dir, "ui");
    writeReverseFacade(coreConsumer, "docs", ["NavTree"]);
    writeFileSync(join(dir, "bos.app.ts"), "export default {}");

    const report = checkConsumerUiCapabilities(dir, authoredWith(["docs"]) as never);
    expect(report.ok).toBe(true);
    const reverse = report.consumers.find((c) => c.source === "docs");
    expect(reverse?.expose).toBe("./ui");
    expect(reverse?.missing).toEqual([]);
  });

  it("notes a source whose manifest publishes no capability without failing", () => {
    const dir = project();
    const consumer = join(dir, "plugins", "auth", "ui");
    writeForwardFacade(consumer, ["Button"]);
    writeFileSync(join(dir, "bos.app.ts"), "export default {}");

    const report = checkConsumerUiCapabilities(dir, authoredWith(["auth"]) as never);
    expect(report.ok).toBe(false);
    expect(report.consumers[0]?.reason).toContain("publishes no components capability");
  });
});

describe("consumedExportsOf", () => {
  it("collects components, types, and re-exports; excludes loadComponents", () => {
    const names = consumedExportsOf(
      [
        'import { remoteComponent, remoteModule, warmComponents } from "everything-dev/ui/remote";',
        'warmComponents("ui", "./components");',
        "export const loadComponents = () => remoteModule('ui', './components');",
        "export const Button = remoteComponent('ui', './components', 'Button');",
        "export type { ButtonProps, Chip } from './lib/types';",
        'export { formatLocalDate } from "date-fns";',
      ].join("\n"),
    );
    expect(names).toEqual(["Button", "ButtonProps", "Chip", "formatLocalDate"]);
  });
});
