import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyV1Tree, maintainV1Tree } from "../../src/services/scaffold/upgrade-audit";

const fixture = join(
  import.meta.dirname,
  "../../src/services/scaffold/upgrade-audit/fixtures/conformant",
);
const monolithicRouter = join(
  import.meta.dirname,
  "../../src/services/scaffold/upgrade-audit/fixtures/nonconformant/ui/src/router.tsx",
);

const CUSTOM_AUTHENTICATED = [
  'import { createFileRoute, Outlet } from "@tanstack/react-router";',
  "",
  "export const Route = createFileRoute('/_authenticated')({",
  "  beforeLoad: async () => {",
  "    await ensureOrgMembership();",
  "  },",
  "  component: () => <Outlet />",
  "});",
  "",
].join("\n");

let projectDir: string;

const setupV1Tree = async (router?: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "v1-upgrade-"));
  await cp(fixture, dir, { recursive: true });
  if (router) await cp(router, join(dir, "ui/src/router.tsx"));
  const config = JSON.parse(await readFile(join(dir, "bos.config.json"), "utf-8")) as {
    app: Record<string, unknown>;
  };
  config.app.api = {
    development: "local:api",
    secrets: ["API_KEY"],
    variables: { gatewayContractId: "abc.v1.near", featureFlag: true },
  };
  await writeFile(join(dir, "bos.config.json"), `${JSON.stringify(config, null, 2)}\n`);
  await mkdir(dirname(join(dir, "ui/src/router-client.ts")), { recursive: true });
  return dir;
};

beforeEach(async () => {
  projectDir = await setupV1Tree(monolithicRouter);
});

afterEach(async () => {
  await rm(projectDir, { recursive: true, force: true });
});

describe("v1 upgrade train — the three remaining config damages (#1040)", () => {
  it("keeps api variables verbatim in the authored descriptor", async () => {
    const result = await applyV1Tree(projectDir, false);
    expect(result.ok).toBe(true);
    const bosApp = await readFile(join(projectDir, "bos.app.ts"), "utf-8");
    expect(bosApp).toContain('"path": "api"');
    expect(bosApp).toContain('"gatewayContractId": "abc.v1.near"');
    expect(bosApp).toContain('"featureFlag": true');
  });

  it("leaves a custom _authenticated body untouched and flags it", async () => {
    await writeFile(join(projectDir, "ui/src/routes/_authenticated.tsx"), CUSTOM_AUTHENTICATED);
    const result = await maintainV1Tree(projectDir, "port-route-guards", false);
    expect(result.writes).not.toContain("ui/src/routes/_authenticated.tsx");
    expect(result.notes.join("\n")).toMatch(/_authenticated\.tsx: custom route body/);
    expect(await readFile(join(projectDir, "ui/src/routes/_authenticated.tsx"), "utf-8")).toBe(
      CUSTOM_AUTHENTICATED,
    );
  });

  it("still rewrites the recognized inline-resolution mount body", async () => {
    await writeFile(
      join(projectDir, "ui/src/routes/_authenticated.tsx"),
      [
        'import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";',
        'import { sessionQueryOptions } from "@/app";',
        "",
        'export const Route = createFileRoute("/_authenticated")({',
        "  beforeLoad: async ({ context, location }) => {",
        "    const session = await context.queryClient.fetchQuery(",
        "      sessionQueryOptions(context.authClient, context.session),",
        "    );",
        "    if (!session?.user) throw redirect({ to: '/login' });",
        "  },",
        "  component: () => <Outlet />",
        "});",
        "",
      ].join("\n"),
    );
    const result = await maintainV1Tree(projectDir, "port-route-guards", false);
    expect(result.writes).toContain("ui/src/routes/_authenticated.tsx");
    expect(await readFile(join(projectDir, "ui/src/routes/_authenticated.tsx"), "utf-8")).toContain(
      "beforeLoad: requireSession,",
    );
  });

  it("scaffolds the router-client shim only when opted in", async () => {
    const shimless = await applyV1Tree(await setupV1Tree(monolithicRouter), false);
    expect(shimless.ok).toBe(true);
    if (!shimless.ok) return;
    expect(shimless.outcome.migrated).toContain("migrate-ui-seam: ui/src/router.tsx");
    expect(shimless.outcome.migrated).not.toContain("migrate-ui-seam: ui/src/router-client.ts");
    expect(shimless.outcome.notes.join("\n")).toMatch(/router-client shim NOT scaffolded/);

    const opted = await applyV1Tree(projectDir, false, { uiSeamShim: true });
    expect(opted.ok).toBe(true);
    if (!opted.ok) return;
    expect(opted.outcome.migrated).toContain("migrate-ui-seam: ui/src/router-client.ts");
    const shim = await readFile(join(projectDir, "ui/src/router-client.ts"), "utf-8");
    expect(shim).toContain("LOCAL SHIM");
    expect(shim).toContain("Exit path");
  });
});
