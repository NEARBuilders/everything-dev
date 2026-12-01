import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkDbTopology,
  detectDbTopology,
  readDbTopology,
} from "../../../src/services/scaffold/upgrade-audit/checks/db-topology";

// The v1-era template form — fresh scaffolds pass `namespace: false`; only
// trees upgraded from v1 carry this inlined `plugin_${slug}` derivation.
const TEMPLATE_LAYER = [
  'import { Context, Effect, Layer } from "effect";',
  'import { PluginIdTag } from "every-plugin";',
  'import { getMigrationStorage, pluginMigrationSlug } from "everything-dev/db";',
  'import { createDatabaseDriver, type Database, DatabaseError } from "./index";',
  'import { detectDrift, loadMigrations, migrate } from "./migrate";',
  "",
  'export class DatabaseTag extends Context.Service<DatabaseTag, Database>()("Database") {}',
  "",
  "export const DatabaseLive = (url: string) =>",
  "  Layer.effect(",
  "    DatabaseTag,",
  "    Effect.gen(function* () {",
  "      const pluginId = yield* PluginIdTag;",
  "      const slug = pluginMigrationSlug(pluginId);",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: literal source text of the legacy template
  "      const schemaName = `plugin_${slug}`;",
  "",
  "      const driver = yield* Effect.acquireRelease(",
  "        Effect.tryPromise({",
  "          try: () => createDatabaseDriver(url, schemaName),",
  '          catch: (cause) => new DatabaseError({ stage: "driver", cause }),',
  "        }),",
  "      );",
  "",
  "      const storage = getMigrationStorage(slug);",
  "      const { migrations, source } = yield* loadMigrations;",
  "",
  "      const applied = yield* migrate(driver.db, migrations, storage, schemaName);",
  "      yield* Effect.logInfo(",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: literal source text of the legacy template
  "        `[Database] Applied ${applied}/${migrations.length} migration(s) (source: ${source}, journal: ${storage.schema}.${storage.table}, schema: ${schemaName})`,",
  "      );",
  "",
  "      const drift = yield* detectDrift(driver.db, migrations, storage, schemaName);",
  "      return driver.db;",
  "    }),",
  "  );",
  "",
].join("\n");

let projectDir: string;

beforeEach(async () => {
  projectDir = await mkdtemp(join(tmpdir(), "v2-upgrade-db-topology-"));
});

afterEach(async () => {
  await rm(projectDir, { recursive: true, force: true });
});

const writeLayer = async (source: string) => {
  await mkdir(join(projectDir, "api/src/db"), { recursive: true });
  await writeFile(join(projectDir, "api/src/db/layer.ts"), source);
};

describe("detectDbTopology", () => {
  it("classifies the v1-era template as plugin-namespaced", () => {
    expect(detectDbTopology(TEMPLATE_LAYER)).toBe("plugin-namespaced");
  });

  it("classifies the current databaseLayer form as unknown-to-this-check", () => {
    expect(detectDbTopology("const schemaName = pluginSchemaName(pluginId);")).toBe("unknown");
  });
});

describe("checkDbTopology", () => {
  it("warns with the drift-manual consequence and the real remediation on the legacy form", async () => {
    await writeLayer(TEMPLATE_LAYER);
    const findings = await Effect.runPromise(checkDbTopology(projectDir));
    expect(findings).toHaveLength(1);
    expect(findings[0].check).toBe("db-topology");
    expect(findings[0].severity).toBe("warn");
    expect(findings[0].message).toMatch(/drift-manual/);
    expect(findings[0].message).toMatch(/namespace: false/);
    expect(findings[0].message).toMatch(/\.github\/templates\/api\/src\/db\/layer\.ts/);
    expect(await Effect.runPromise(readDbTopology(projectDir))).toBe("plugin-namespaced");
  });

  it("stays quiet on the public topology", async () => {
    await writeLayer(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal source text of the legacy patch form
      'const schemaName = slug === "api" ? undefined : `plugin_${slug}`;',
    );
    const findings = await Effect.runPromise(checkDbTopology(projectDir));
    expect(findings).toEqual([]);
  });

  it("stays quiet when the api has no db layer", async () => {
    const findings = await Effect.runPromise(checkDbTopology(projectDir));
    expect(findings).toEqual([]);
  });

  it("flags unrecognized derivations for manual inspection", async () => {
    const custom = TEMPLATE_LAYER.replace(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal source text of the legacy template
      "const schemaName = `plugin_${slug}`;",
      "const schemaName = pluginSchemaName(pluginId);",
    );
    await writeLayer(custom);
    const findings = await Effect.runPromise(checkDbTopology(projectDir));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toMatch(/inspect manually/);
    expect(await readFile(join(projectDir, "api/src/db/layer.ts"), "utf-8")).toBe(custom);
  });
});
