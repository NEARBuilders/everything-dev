import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { MF_MANIFEST_FILENAME } from "every-plugin/build/artifact-names";
import { pgliteDefaultUrlForSlug } from "../../db/binding";
import { DEFAULT_HOST_PORT } from "../../infra/ports";
import { REGISTRY_NAMESPACE_MAINNET } from "../registry/client";
import { formatElapsed, stepFail, stepOk } from "./output";

/**
 * The runtime-image boot gate: boots a runtime image the way production
 * boots — identity from BOS_ACCOUNT/BOS_GATEWAY env and the published config
 * from the registry — and asserts the boot surface: /health, one SSR page
 * (including the HostSurface/RuntimeControl markers on rendered documents —
 * ADR 0059 §1), the OpenAPI spec, `bos mf check` in-image, and the
 * entries-depth chain walk in-image. Health/SSR/API polls run
 * concurrently against a shared boot deadline; a container that exits early
 * fails fast (the start stack exits non-zero when a service fails to boot),
 * and the failure path probes the CDN from inside the container to classify
 * network-class vs app-class boot failures before stopping gracefully (the
 * dev-session finalizer flushes its pending log lines on SIGTERM) and
 * capturing the full container stdout and session logs to `.bos/logs/smoke`.
 *
 * As the post-publish leg of `bos deploy --smoke`, this is the lockstep gate
 * between the published config and the Railway promotion: an image that
 * cannot boot against its own bundles never reaches production.
 */

export interface SmokeOptions {
  /** Runtime image ref to boot — required. */
  readonly image: string;
  /** Host port to publish the container on (default 3000). */
  readonly port?: number;
  /** Keep the container after the run (debugging). */
  readonly keep?: boolean;
  /** Registry identity the image boots under (defaults to the dev-everything identity). */
  readonly account?: string;
  readonly gateway?: string;
  readonly apiDatabaseUrl?: string;
  readonly authDatabaseUrl?: string;
  readonly authSecret?: string;
  /** The docker CLI seam — defaults to the real CLI; tests inject an
   * in-memory adapter. */
  readonly docker?: DockerAdapter;
}

export interface SmokeResult {
  readonly ok: boolean;
  readonly image: string;
  /** One-line boot-surface summary on success. */
  readonly summary?: string;
  /** The failure classification from the in-container CDN probe. */
  readonly diagnosis?: string;
  readonly error?: string;
}

const BOOT_DEADLINE_MS = 240_000;
const POLL_INTERVAL_MS = 1_000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export interface DockerResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The docker CLI seam: every call resolves to a result, never throws — a
 * spawn failure (ENOENT, permissions, EAGAIN) reads as `status: -1` with the
 * reason on stderr, so call sites treat it exactly like a failed command. A
 * throw mid-watch would masquerade as a boot verdict, and a rejection after
 * the gate's race has settled would crash the deploy as an unhandled
 * rejection. Tests inject an in-memory adapter through `SmokeOptions.docker`. */
export type DockerAdapter = (args: readonly string[]) => DockerResult;

const dockerCli: DockerAdapter = (args) => {
  const result = spawnSync("docker", args, { encoding: "utf8" });
  if (result.error) {
    return {
      status: -1,
      stdout: "",
      stderr: `docker ${args[0]} failed to spawn: ${result.error.message}`,
    };
  }
  return { status: result.status ?? -1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
};

async function fetchStatusOk(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} → ${response.status}`);
  return response;
}

/** Bounded poll: resolves with the check's result once it passes, rejects at
 * the deadline. Boot readiness reads as time, not attempt counts — the
 * container takes what it takes (image unpack, migrations, bundle fetch),
 * and a slow-but-green boot is not a failure. */
async function pollUntil<T>(
  name: string,
  check: () => Promise<T>,
  deadlineMs = BOOT_DEADLINE_MS,
): Promise<T> {
  const startedAt = Date.now();
  const deadline = startedAt + deadlineMs;
  let lastFailure = "no attempt";
  while (Date.now() < deadline) {
    try {
      const detail = await check();
      console.log(`  ✓ ${name} — ${detail} (ready in ${formatElapsed(Date.now() - startedAt)})`);
      return detail;
    } catch (error) {
      const base = error instanceof Error ? error.message : String(error);
      const cause =
        error instanceof Error && error.cause instanceof Error ? ` — ${error.cause.message}` : "";
      lastFailure = base + cause;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(
    `${name} did not pass within ${formatElapsed(deadlineMs)} — last failure: ${lastFailure}`,
  );
}

// KEEP: the exit watch IS the boot verdict — a production start session
// fails non-zero when any service fails to start (DevStartFailure in
// dev/session), so the container dying within seconds means a dead boot; the
// captured container logs hold the cause. The watcher degrades a docker
// spawn failure to a result and retries next tick, and the raced promise
// additionally carries a .catch guard so nothing here can crash the deploy
// as an unhandled rejection after the race has settled.
function watchContainerExit(
  container: string,
  docker: DockerAdapter,
): {
  done: Promise<"exited" | undefined>;
  abort: () => void;
} {
  const controller = { aborted: false };
  const done = (async () => {
    while (!controller.aborted) {
      const state = docker(["inspect", "-f", "{{.State.Running}}", container]);
      if ((state.stdout ?? "").trim() === "false") return "exited" as const;
      await sleep(2_000);
    }
    return undefined;
  })();
  return { done, abort: () => (controller.aborted = true) };
}

/** While the container is still running, probe the CDN from inside it — a
 * boot failure on :3000 is either the CDN edge (network-class: unreachable,
 * 429/5xx, challenge) or a boot bug (module eval, shared-dependency skew,
 * server start), and the two need opposite fixes. Falls back to a one-off
 * container from the same image (equivalent network class) when the boot
 * container already exited. */
function probeCdnFromContainer(
  container: string,
  image: string,
  account: string,
  gateway: string,
  docker: DockerAdapter,
): string {
  const cdnBase = process.env.SMOKE_CDN_BASE ?? "https://cdn.everything.dev";
  const base = `${cdnBase}/bundles/${account}/${gateway}/host`;
  const script = `
const base = ${JSON.stringify(base)};
(async () => {
  const urls = [base + "/${MF_MANIFEST_FILENAME}"];
  try {
    const manifest = await fetch(urls[0]).then((r) => (r.ok ? r.json() : null));
    const expose = manifest?.exposes?.[0] ?? {};
    const files = expose.assets?.js?.sync ?? expose.files?.js?.sync ?? [];
    for (const f of files.slice(0, 3)) urls.push(base + "/" + f);
  } catch {}
  for (const url of urls) {
    try {
      const res = await fetch(url);
      const bytes = res.ok ? (await res.arrayBuffer()).byteLength : 0;
      console.log("probe " + url + " -> " + res.status + (bytes ? " " + bytes + "B" : ""));
    } catch (error) {
      console.log("probe " + url + " -> FETCH_FAILED " + String(error));
    }
  }
})();
`;
  let probe = docker(["exec", container, "node", "-e", script]);
  if (probe.status !== 0) {
    probe = docker(["run", "--rm", image, "node", "-e", script]);
  }
  const output = `${probe.stdout}${probe.stderr}`.trim();
  console.error("--- in-container CDN probe ---");
  if (output) console.error(output);
  else console.error(`(no output — probe exit ${probe.status}: ${probe.stderr.trim()})`);
  const verdicts = output
    .split("\n")
    .filter((line) => line.startsWith("probe "))
    .map((line) => {
      const status = line.split(" -> ")[1] ?? "";
      if (status.startsWith("FETCH_FAILED")) return "unreachable";
      const code = Number.parseInt(status, 10);
      if (code === 200) return "ok";
      return "edge-error";
    });
  return verdicts.length === 0
    ? "probe did not run — see probe exit above"
    : verdicts.every((v) => v === "ok")
      ? "CDN reachable from inside the container — app-class boot failure; the cause is in the captured logs, not the network"
      : verdicts.some((v) => v === "unreachable")
        ? "CDN unreachable from inside the container — network-class failure (runner egress or CDN edge)"
        : "CDN answered non-200 from inside the container — edge or published-config mismatch (see statuses above)";
}

/** Copy the stack's .bos/logs out of the container (into the CI artifact
 * path) and capture the full container stdout — the failure reason for a
 * failed service only exists inside the container, which otherwise gets
 * deleted, and a tail window can cut the error behind spinner output. */
function captureContainerLogs(
  container: string,
  dockerLogs: string[],
  docker: DockerAdapter,
): void {
  const target = join(".bos", "logs", "smoke");
  mkdirSync(target, { recursive: true });
  const cp = docker(["cp", `${container}:/app/.bos/logs/.`, target]);
  if (cp.status !== 0) {
    console.error(`smoke: could not copy container logs: ${cp.stderr.trim()}`);
  } else {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
      );
    for (const file of walk(target)) {
      if (!file.endsWith(".log")) continue;
      const lines = readFileSync(file, "utf8").split("\n");
      console.error(`--- ${file} (last 60 of ${lines.length} lines) ---`);
      console.error(lines.slice(-60).join("\n"));
    }
  }
  writeFileSync(join(target, "smoke-stdout.log"), dockerLogs.join("\n"));
  console.error(
    `--- container stdout (full, ${dockerLogs.length} lines) → ${target}/smoke-stdout.log ---`,
  );
  console.error(dockerLogs.slice(-100).join("\n"));
}

export async function runSmoke(options: SmokeOptions): Promise<SmokeResult> {
  const port = options.port ?? DEFAULT_HOST_PORT;
  const keep = options.keep ?? false;
  const baseUrl = `http://localhost:${port}`;
  const container = `everything-dev-smoke-${process.pid}`;
  const image = options.image;
  const docker = options.docker ?? dockerCli;

  const envPairs: Record<string, string> = {
    BOS_ACCOUNT: options.account ?? process.env.SMOKE_BOS_ACCOUNT ?? REGISTRY_NAMESPACE_MAINNET,
    BOS_GATEWAY: options.gateway ?? process.env.SMOKE_BOS_GATEWAY ?? "everything.dev",
    // Boot-gate only: the container's own persistent-by-path PGlite defaults
    // (in-container fs, one data dir per workspace) are enough — no external
    // postgres involved. Distinct dirs: two live PGlite instances cannot share
    // one data dir (ADR 0044).
    API_DATABASE_URL:
      options.apiDatabaseUrl ??
      process.env.SMOKE_API_DATABASE_URL ??
      pgliteDefaultUrlForSlug("api"),
    AUTH_DATABASE_URL:
      options.authDatabaseUrl ??
      process.env.SMOKE_AUTH_DATABASE_URL ??
      pgliteDefaultUrlForSlug("auth"),
    BETTER_AUTH_SECRET:
      options.authSecret ??
      process.env.SMOKE_BETTER_AUTH_SECRET ??
      "smoke-test-secret-do-not-use-in-production",
  };

  const up = docker([
    "run",
    "-d",
    "--name",
    container,
    "-p",
    `${port}:${port}`,
    ...Object.entries(envPairs).flatMap(([key, value]) => ["-e", `${key}=${value}`]),
    image,
  ]);
  if (up.status !== 0) {
    return { ok: false, image, error: `docker run failed: ${up.stderr.trim()}` };
  }

  try {
    const exitWatch = watchContainerExit(container, docker);
    const bootChecks = Promise.all([
      pollUntil("health", () =>
        fetchStatusOk(`${baseUrl}/health`).then(async (r) => {
          const health = (await r.json()) as { snapshot?: { booted?: boolean } };
          // A registry-sourced production boot must never claim snapshot
          // provenance — the degraded rung (ADR 0041) only triggers when the
          // registry is unreachable, which a healthy publish never is.
          if (health.snapshot?.booted) {
            throw new Error(
              "/health reports snapshot provenance on a registry-sourced boot — the degraded rung triggered on a healthy publish",
            );
          }
          return `status ${r.status}`;
        }),
      ),
      pollUntil("ssr page", async () => {
        const response = await fetchStatusOk(`${baseUrl}/`);
        const contentType = response.headers.get("content-type") ?? "";
        if (!contentType.includes("text/html")) throw new Error(`/ content-type ${contentType}`);
        const body = await response.text();
        if (!/<html/i.test(body)) throw new Error("/ did not return an HTML document");
        // The host falls back to the client shell — status 200, valid HTML —
        // when the server render throws. Only the SSR-attempted-and-failed
        // path renders this marker (no-SSR deployments serve the shell
        // without it), so its presence is a red smoke on any deployment
        // that promises SSR.
        if (body.includes("SSR unavailable")) {
          throw new Error("/ served the client-shell fallback — the server render failed");
        }
        return `${body.length} bytes`;
      }),
      pollUntil("api spec", async () => {
        const response = await fetchStatusOk(`${baseUrl}/api/spec.json`);
        const spec = (await response.json()) as { openapi?: unknown; paths?: unknown };
        if (!spec.openapi && !spec.paths) {
          throw new Error("/api/spec.json is not an OpenAPI document");
        }
        return `${Object.keys((spec.paths as Record<string, unknown>) ?? {}).length} paths`;
      }),
    ]);
    bootChecks.catch(() => {});
    exitWatch.done.catch(() => {});
    const outcome = await Promise.race([
      bootChecks.then(() => "ready" as const),
      exitWatch.done,
    ]).finally(() => {
      exitWatch.abort();
    });
    if (outcome === "exited") {
      throw new Error(
        "boot container exited — a service failed to start (the cause is in the captured logs below)",
      );
    }
    const [health, ssr, api] = await bootChecks;
    console.log(`  ℹ health: ${health}; ssr: ${ssr}; api: ${api}`);

    // ADR 0059 §1 enforcement boundary: the deploy contract asserts the
    // surface/control markers on the rendered document. The root route
    // renders <HostSurface> (which mounts <RuntimeControl>) for every route,
    // so a server-rendered document must carry both markers — a missing one
    // fails the gate (red smoke → no promote). The CSR fallback shell is a
    // static boot shell: both exist only after hydration, which a plain
    // fetch cannot observe — their post-hydration assertions live in the
    // browser regression spec (tests/regression/browser/specs/
    // host-surface.spec.ts), the documented equivalent for that shape.
    console.log(`  … surface markers (ADR 0059 §1)`);
    const document = await fetchStatusOk(`${baseUrl}/`).then((r) => r.text());
    let surface: string;
    if (document.includes('data-everything-ssr="true"')) {
      if (!document.includes("data-host-surface")) {
        throw new Error(
          "SSR document is missing the data-host-surface marker — the root route must render <HostSurface> (ADR 0059 §1)",
        );
      }
      if (!document.includes('data-testid="runtime-control"')) {
        throw new Error(
          'SSR document is missing the RuntimeControl mount (data-testid="runtime-control") — HostSurface must mount it (ADR 0059 §1)',
        );
      }
      surface = "host surface + runtime control asserted";
    } else {
      surface = "client shell — markers hydrate client-side (asserted by the browser spec)";
    }
    console.log(`  ℹ surface: ${surface}`);

    console.log(`  … bos mf check (in-image)`);
    const mf = await pollUntil(
      "bos mf check",
      async () => {
        const result = docker([
          "exec",
          container,
          "node",
          "./node_modules/everything-dev/dist/cli.mjs",
          "mf",
          "check",
        ]);
        if (result.status !== 0) {
          throw new Error(
            `bos mf check failed (exit ${result.status})\n${result.stdout}${result.stderr}`,
          );
        }
        return (result.stdout.trim().split("\n").at(-1) ?? "").slice(0, 400);
      },
      60_000,
    );

    // The chain walk as a pre-promotion leg (ADR 0046): the booted identity's
    // published config walks at entries depth inside the container — pinned
    // manifest documents and their remoteEntry/ssr bytes byte-for-byte. Rot
    // here means the just-published config points at bytes the CDN does not
    // serve; the promotion must not happen.
    console.log(`  … bos verify --depth entries (in-image)`);
    const chain = await pollUntil(
      "bos verify --depth entries",
      async () => {
        const result = docker([
          "exec",
          container,
          "node",
          "./node_modules/everything-dev/dist/cli.mjs",
          "verify",
          "--depth",
          "entries",
        ]);
        if (result.status !== 0) {
          throw new Error(
            `bos verify failed (exit ${result.status})\n${result.stdout}${result.stderr}`,
          );
        }
        return (result.stdout.trim().split("\n").at(-1) ?? "").slice(0, 400);
      },
      120_000,
    );

    // ADR 0034: the boot gate also self-describes — the in-image platform
    // release manifest must exist and parse (the release contract ships in
    // the same bytes the host boots from).
    console.log(`  … platform manifest (in-image)`);
    const platformResult = docker([
      "exec",
      container,
      "node",
      "-e",
      `const m = JSON.parse(require('fs').readFileSync('./packages/everything-dev/dist/platform-manifest.json','utf8')); if (m.kind !== 'everything-dev/platform-manifest' || !m.frameworkVersion) process.exit(1); console.log(m.frameworkVersion)`,
    ]);
    if (platformResult.status !== 0) {
      throw new Error(
        `in-image platform manifest missing or invalid — the image was not built with the release contract (ADR 0034)\n${platformResult.stdout}${platformResult.stderr}`,
      );
    }
    const platformVersion = platformResult.stdout.trim();

    const sizeResult = docker(["image", "inspect", "-f", "{{.Size}}", image]);
    if (sizeResult.status !== 0) throw new Error(`image inspect failed: ${sizeResult.stderr}`);
    const mb = (Number(sizeResult.stdout.trim()) / (1024 * 1024)).toFixed(1);
    console.log(`  ℹ image size: ${mb} MB (${image})`);

    const summary = `health: ${health}; ssr: ${ssr}; api: ${api}; surface: ${surface}; mf compat: ${mf}; chain: ${chain}; platform: ${platformVersion}`;
    stepOk("boot gate passed");
    return { ok: true, image, summary };
  } catch (error) {
    const failure = error instanceof Error ? error.message : String(error);
    stepFail(`boot gate failed — ${failure}`);
    const diagnosis = probeCdnFromContainer(
      container,
      image,
      envPairs.BOS_ACCOUNT,
      envPairs.BOS_GATEWAY,
      docker,
    );
    console.error(`smoke diagnosis: ${diagnosis}`);
    const stop = docker(["stop", "-t", "15", container]);
    if (stop.status !== 0) {
      console.error(`smoke: graceful stop failed — ${stop.stderr.trim()}`);
    }
    const logs = docker(["logs", container]);
    captureContainerLogs(container, `${logs.stdout}${logs.stderr}`.split("\n"), docker);
    if (/pins no version manifest|redeploy required/i.test(`${logs.stdout}${logs.stderr}`)) {
      console.error(
        "smoke: the published config predates version-manifest pins — run `bos deploy` to republish with pins; the smoke gate goes green after that",
      );
    }
    return { ok: false, image, diagnosis, error: failure };
  } finally {
    if (!keep) docker(["rm", "-f", container]);
    else console.log(`smoke: kept container ${container}`);
  }
}
