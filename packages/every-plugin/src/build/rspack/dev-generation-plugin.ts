import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Compiler, RspackPluginInstance } from "@rspack/core";
import {
  buildingDevGeneration,
  DEV_GENERATION_FILENAME,
  type DevGeneration,
} from "../../dev/generation";

const ASSET_DIGEST_CHARS = 16;
const GENERATION_FINGERPRINT_CHARS = 32;

interface CompilableAsset {
  readonly name: string;
  readonly source?: { source?: () => string | Buffer } | undefined;
}

interface CompilableStats {
  readonly hasErrors: () => boolean;
  readonly compilation: { getAssets?: () => readonly CompilableAsset[] };
}

const generationFingerprintOf = (stats: CompilableStats): string => {
  const hash = crypto.createHash("sha256");
  const assets = [...(stats.compilation.getAssets?.() ?? [])].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const asset of assets) {
    const content = asset.source?.source?.();
    if (content === undefined) continue;
    const digest = crypto
      .createHash("sha256")
      .update(content)
      .digest("hex")
      .slice(0, ASSET_DIGEST_CHARS);
    hash.update(`${asset.name}:${digest}\n`);
  }
  return hash.digest("hex").slice(0, GENERATION_FINGERPRINT_CHARS);
};

export class DevGenerationPlugin implements RspackPluginInstance {
  name = "DevGenerationPlugin";

  private ready: DevGeneration | null = null;

  constructor(private readonly filename: string = DEV_GENERATION_FILENAME) {}

  private write(marker: DevGeneration, compiler: Compiler): void {
    try {
      const outputDir =
        compiler.options.output?.path ??
        path.resolve(compiler.options.context ?? process.cwd(), "dist");
      fs.mkdirSync(outputDir, { recursive: true });
      fs.writeFileSync(path.join(outputDir, this.filename), `${JSON.stringify(marker, null, 2)}\n`);
    } catch (error) {
      console.warn(
        `[DevGenerationPlugin] marker write failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  apply(compiler: Compiler) {
    this.write(buildingDevGeneration(this.ready), compiler);
    compiler.hooks.watchRun.tap(this.name, () => {
      this.write(buildingDevGeneration(this.ready), compiler);
    });
    compiler.hooks.done.tap(this.name, (rawStats) => {
      const stats = rawStats as unknown as CompilableStats;
      if (stats.hasErrors()) {
        this.write(this.ready ?? buildingDevGeneration(null), compiler);
        return;
      }
      this.ready = {
        status: "ready",
        fingerprint: generationFingerprintOf(stats),
        builtAt: new Date().toISOString(),
      };
      this.write(this.ready, compiler);
    });
  }
}
