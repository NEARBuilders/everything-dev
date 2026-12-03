import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { portRouteGuards } from "../../../src/services/scaffold/upgrade-audit/steps/port-route-guards";
import { UPSTREAM_REF } from "../../../src/services/scaffold/upgrade-audit/upstream-ref";

// Tree with the pre-port guard shapes: inline session resolution on the
// authed mount and a root with the raw session pass-through — the exact
// precondition of the redirect-loop class.
let projectDir: string;

beforeEach(async () => {
  projectDir = await mkdtemp(join(tmpdir(), "v2-upgrade-port-guards-"));
  await mkdir(join(projectDir, "ui/src/routes"), { recursive: true });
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
      "    if (!session?.user) throw redirect({ to: '/login', search: { redirect: location.href } });",
      "  },",
      "  component: () => <Outlet />",
      "});",
      "",
    ].join("\n"),
  );
});

afterEach(async () => {
  await rm(projectDir, { recursive: true, force: true });
});

const run = async (dryRun: boolean) => Effect.runPromise(portRouteGuards(projectDir, dryRun));

const readRoute = (name: string) => readFile(join(projectDir, "ui/src/routes", name), "utf-8");

describe("portRouteGuards", () => {
  it("writes mount files that delegate to the framework guard", async () => {
    await writeFile(join(projectDir, "ui/src/routes/__root.tsx"), "export const noop = 1;\n");
    const result = await run(false);
    expect(result.writes).toContain("ui/src/routes/_authenticated.tsx");
  });

  it("rewrites the inline resolution to a requireSession delegation", async () => {
    await run(false);
    const source = await readRoute("_authenticated.tsx");
    expect(source).toContain("beforeLoad: requireSession,");
    expect(source).toContain('"@/lib/auth"');
    expect(source).not.toContain("sessionQueryOptions");
  });

  it("skips and flags a custom mount body instead of replacing it", async () => {
    const custom = [
      'import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";',
      "",
      "export const Route = createFileRoute('/_authenticated')({",
      "  beforeLoad: async () => {",
      "    await ensureOrgMembership();",
      "  },",
      "  component: () => <Outlet />",
      "});",
      "",
    ].join("\n");
    await writeFile(join(projectDir, "ui/src/routes/_admin.tsx"), custom);
    const result = await run(false);
    expect(result.writes).not.toContain("ui/src/routes/_admin.tsx");
    expect(result.notes.join("\n")).toMatch(/_admin\.tsx: custom route body/);
    expect(await readRoute("_admin.tsx")).toBe(custom);
  });

  it("does not write on dry-run", async () => {
    const before = await readRoute("_authenticated.tsx");
    await run(true);
    expect(await readRoute("_authenticated.tsx")).toBe(before);
  });

  it("skips when the mount already delegates", async () => {
    await run(false);
    const result = await run(false);
    expect(result.writes).toEqual([]);
    expect(result.notes.join("\n")).toMatch(/already delegates to the framework guard/);
  });

  it("patches the root session wiring with explicit signed-out seeding", async () => {
    await writeFile(
      join(projectDir, "ui/src/routes/__root.tsx"),
      [
        "export const Route = createRootRouteWithContext<RouterContext>()({",
        "  beforeLoad: async ({ context }) => {",
        "    const session = context.session;",
        "    return { runtimeConfig: context.runtimeConfig, cspNonce: context.cspNonce, session };",
        "  },",
        "  loader: async ({ context }) => {",
        "    const { queryClient } = context;",
        "    const session = context.session;",
        "    if (session && queryClient) {",
        "      queryClient.setQueryData(sessionQueryKey, session);",
        "    }",
        "    return { runtimeConfig: context.runtimeConfig, cspNonce: context.cspNonce, session };",
        "  },",
        "});",
        "",
      ].join("\n"),
    );

    const result = await run(false);
    expect(result.writes).toContain("ui/src/routes/__root.tsx");
    const after = await readRoute("__root.tsx");
    expect(after).toContain("resolveSessionFromCache(context.queryClient, context.session)");
    expect(after).toContain(
      "const session = resolveSessionFromCache(queryClient, context.session);",
    );
    expect(after).toContain("if (session !== undefined && queryClient) {");
    expect(after).toContain('import { resolveSessionFromCache } from "@/lib/auth";');
    expect(after).not.toContain("const session = context.session;");
  });

  it("patches the root even when the guard formatting deviates from the literal byte shape", async () => {
    await writeFile(
      join(projectDir, "ui/src/routes/__root.tsx"),
      [
        "export const Route = createRootRouteWithContext<RouterContext>()({",
        "  beforeLoad: async ({ context }) => {",
        "    const session=context.session;",
        "    return { runtimeConfig: context.runtimeConfig, cspNonce: context.cspNonce, session };",
        "  },",
        "  loader: async ({ context }) => {",
        "    const { queryClient } = context;",
        "    const session = context.session;",
        "    if(session && queryClient) {",
        "      queryClient.setQueryData(sessionQueryKey, session);",
        "    }",
        "    return { runtimeConfig: context.runtimeConfig, cspNonce: context.cspNonce, session };",
        "  },",
        "});",
        "",
      ].join("\n"),
    );

    const result = await run(false);
    expect(result.writes).toContain("ui/src/routes/__root.tsx");
    const after = await readRoute("__root.tsx");
    expect(after).toContain(
      "const session = resolveSessionFromCache(context.queryClient, context.session);",
    );
    expect(after).toContain(
      "const session = resolveSessionFromCache(queryClient, context.session);",
    );
    expect(after).toContain("if (session !== undefined && queryClient) {");
    expect(after).toContain('import { resolveSessionFromCache } from "@/lib/auth";');
    expect(after).not.toContain("const session=context.session;");
    expect(after).not.toContain("const session = context.session;");
    expect(result.notes.join("\n")).toContain(
      "root loader: raw pass-through → resolveSessionFromCache with explicit signed-out seeding",
    );
  });

  it("does not treat commented-out session wiring as the raw pass-through", async () => {
    const source = "// const session = context.session;\n";
    await writeFile(join(projectDir, "ui/src/routes/__root.tsx"), source);

    const result = await run(false);
    expect(result.writes).not.toContain("ui/src/routes/__root.tsx");
    expect(result.notes.join("\n")).toMatch(/root session wiring unrecognized/);
    expect(await readRoute("__root.tsx")).toBe(source);
  });

  it("leaves the app-owned root surface alone", async () => {
    await writeFile(
      join(projectDir, "ui/src/routes/__root.tsx"),
      [
        'import { FeedbackWidget } from "@/components";',
        'export const surface = <FeedbackWidget projectSlug="feedback" />;',
        "export const Route = createRootRouteWithContext<RouterContext>()({",
        "  beforeLoad: async ({ context }) => {",
        "    const session = context.session;",
        "    return { session };",
        "  },",
        "});",
        "",
      ].join("\n"),
    );
    const result = await run(false);
    expect(result.writes).toContain("ui/src/routes/__root.tsx");
    expect(await readRoute("__root.tsx")).toContain(
      'import { FeedbackWidget } from "@/components";',
    );
  });

  it("records the pinned upstream snapshots in its notes", async () => {
    const result = await run(true);
    expect(result.notes.join("\n")).toContain(UPSTREAM_REF);
  });

  describe("auth surface injection", () => {
    beforeEach(async () => {
      await mkdir(join(projectDir, "ui/src/lib"), { recursive: true });
      await writeFile(
        join(projectDir, "ui/src/lib/auth.ts"),
        [
          'export const sessionQueryKey = ["session"] as const;',
          "export type SessionData = { user: { id: string } | null };",
          "",
          "export function sessionQueryOptions() {",
          "  return { queryKey: sessionQueryKey };",
          "}",
          "",
        ].join("\n"),
      );
    });

    it("adds resolveSessionFromCache and requireSession to lib/auth.ts", async () => {
      const result = await run(false);
      const source = await readFile(join(projectDir, "ui/src/lib/auth.ts"), "utf-8");
      expect(source).toContain("export function resolveSessionFromCache");
      expect(source).toContain("export function requireSession");
      expect(source).toContain("everything-dev/ui/auth");
      expect(source).toContain("Exit path");
      expect(result.writes).toContain("ui/src/lib/auth.ts");
    });

    it("skips when both exports already exist", async () => {
      await run(false);
      const result = await run(false);
      const authNotes = result.notes.filter((n) => n.includes("auth"));
      expect(authNotes.join("\n")).toContain(
        "already exports resolveSessionFromCache and requireSession",
      );
      expect(result.writes).not.toContain("ui/src/lib/auth.ts");
    });
  });
});
