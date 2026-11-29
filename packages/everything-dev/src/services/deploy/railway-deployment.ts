import { run } from "../../utils/run";

export interface RailwayDeployment {
  id: string;
  status: string;
  createdAt: string;
  createdMs: number;
  meta?: unknown;
}

export type RailwayDeploymentVerdict =
  | { status: "success" | "failed"; deployment: RailwayDeployment }
  | { status: "pending" }
  | { status: "unknown"; detail: string };

export const RAILWAY_CLOCK_SKEW_MS = 60_000;
export const RAILWAY_DEPLOYMENT_INTERVAL_MS = 5_000;
export const RAILWAY_DEPLOYMENT_MAX_READ_FAILURES = 3;
const FAILED_STATUSES = new Set(["FAILED", "CRASHED"]);

export function parseRailwayDeployments(stdout: string): RailwayDeployment[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const rows: RailwayDeployment[] = [];
  for (const row of parsed) {
    if (!row || typeof row !== "object") continue;
    const { id, status, createdAt, meta } = row as Record<string, unknown>;
    if (typeof id !== "string" || typeof status !== "string") continue;
    if (typeof createdAt !== "string") continue;
    const createdMs = Date.parse(createdAt);
    if (Number.isNaN(createdMs)) continue;
    rows.push({
      id,
      status: status.toUpperCase(),
      createdAt,
      createdMs,
      ...(meta === undefined ? {} : { meta }),
    });
  }
  return rows;
}

export function selectTriggeredDeployment(
  deployments: readonly RailwayDeployment[],
  notBefore: number,
): RailwayDeployment | undefined {
  const floor = notBefore - RAILWAY_CLOCK_SKEW_MS;
  return deployments
    .filter((deployment) => deployment.createdMs >= floor)
    .sort((a, b) => b.createdMs - a.createdMs)[0];
}

export function verdictFor(deployment: RailwayDeployment | undefined): RailwayDeploymentVerdict {
  if (!deployment) return { status: "pending" };
  if (deployment.status === "SUCCESS") return { status: "success", deployment };
  if (FAILED_STATUSES.has(deployment.status)) return { status: "failed", deployment };
  return { status: "pending" };
}

export type RailwayDeploymentWatch = RailwayDeploymentVerdict & { attempts: number };

export async function waitForRailwayDeployment(input: {
  service: string;
  configDir: string;
  notBefore: number;
  budgetMs?: number;
  intervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  runRailway?: typeof run;
}): Promise<RailwayDeploymentWatch> {
  const budgetMs = input.budgetMs ?? 8 * 60_000;
  const intervalMs = input.intervalMs ?? RAILWAY_DEPLOYMENT_INTERVAL_MS;
  const sleep =
    input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = input.now ?? Date.now;
  const runRailway = input.runRailway ?? run;
  const deadline = now() + budgetMs;
  let attempts = 0;
  let readFailures = 0;

  while (now() < deadline) {
    attempts += 1;
    const result = await runRailway(
      "railway",
      ["deployment", "list", "--service", input.service, "--limit", "5", "--json"],
      { cwd: input.configDir, capture: true },
    );
    const rows =
      result && result.exitCode === 0 ? parseRailwayDeployments(result.stdout) : undefined;
    if (!rows) {
      readFailures += 1;
      if (readFailures >= RAILWAY_DEPLOYMENT_MAX_READ_FAILURES) {
        return {
          status: "unknown",
          detail: "railway deployment list failed or printed an unreadable shape",
          attempts,
        };
      }
    } else {
      readFailures = 0;
      const verdict = verdictFor(selectTriggeredDeployment(rows, input.notBefore));
      if (verdict.status !== "pending") return { ...verdict, attempts };
    }
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  }
  return {
    status: "unknown",
    detail: `no terminal deployment within ${Math.round(budgetMs / 60_000)}m of the redeploy`,
    attempts,
  };
}
