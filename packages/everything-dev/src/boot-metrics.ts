import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PhaseTiming } from "./contract";

export interface BootMetricsService {
  name: string;
  source?: string;
  startingMs: number;
  readyMs: number | null;
  status: string;
  message?: string;
}

export interface BootMetrics {
  mode: string;
  startedAt: string;
  ssr: boolean;
  totalToReadyMs: number;
  phases: PhaseTiming[];
  services: BootMetricsService[];
}

export async function writeBootMetrics(configDir: string, metrics: BootMetrics): Promise<void> {
  try {
    const dir = join(configDir, ".bos");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "boot-metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);
  } catch {}
}
