import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatCapabilityLine, runCapabilityAdd } from "../../src/services/capability-recipes";
import { DeployTrainService } from "../../src/services/deploy/train";
import { formatCompositionDelta } from "../../src/services/plugin-composition";
import { PluginAdminService } from "../../src/services/plugins-admin";
import * as initSource from "../../src/services/resolution/init-source";
import { openResolution, type ResolutionSession } from "../../src/services/resolution/session";

vi.mock("../../src/services/codegen/artifacts", () => ({
  generateCodeArtifacts: vi.fn(async () => null),
}));

const PARENT_REF = "bos://base.near/base.dev";

const PARENT_CONFIG = {
  account: "base.near",
  domain: "base.dev",
  app: {
    host: { production: "https://cdn.example.test/host/" },
    ui: { production: "https://cdn.example.test/ui/" },
    api: { production: "https://cdn.example.test/api/" },
    auth: {
      production: "https://cdn.example.test/auth/",
      integrity: "sha256-auth",
      secrets: ["AUTH_DATABASE_URL", "GITHUB_CLIENT_SECRET"],
      routes: ["/api/auth"],
      variables: { socialProviders: { github: {}, google: {} } },
      ui: {
        name: "auth-ui",
        production: "https://cdn.example.test/auth-ui/",
        ssr: "https://cdn.example.test/auth-ui/ssr/",
        ssrIntegrity: "sha384-ssr",
        digest: { integrity: "sha256-auth-ui", manifest: "versions/auth-ui.json" },
      },
    },
  },
  plugins: {
    docs: {
      production: "https://cdn.example.test/docs/",
      integrity: "sha256-docs",
      secrets: ["DOCS_TOKEN"],
      routes: ["/docs"],
    },
  },
};

const PARENT_WITHOUT_AUTH = {
  ...structuredClone(PARENT_CONFIG),
  app: {
    host: { production: "https://cdn.example.test/host/" },
    ui: { production: "https://cdn.example.test/ui/" },
    api: { production: "https://cdn.example.test/api/" },
  },
  plugins: {},
};

const parentIo = (config: unknown) => ({
  fetchBosConfig: async (bosUrl: string) => {
    if (bosUrl !== PARENT_REF) throw new Error(`unexpected bos ref ${bosUrl}`);
    return structuredClone(config) as Record<string, unknown>;
  },
});

const tempDirs: string[] = [];

const importDescriptorShimmed = async (path: string): Promise<Record<string, unknown>> => {
  const source = readFileSync(path, "utf-8");
  const body = source
    .split("\n")
    .filter((line) => !/^\s*import\b/.test(line))
    .join("\n");
  const shims = [
    "const App = (input) => input;",
    "const API = (input) => input;",
    "const UI = (input) => input;",
    "const Plugin = (name) => ({ path: (dir, extra = {}) => ({ ...extra, name, path: dir }), extends: (ref, extra = {}) => ({ ...extra, name, extends: ref }) });",
  ].join("\n");
  const encoded = Buffer.from(`${shims}\n${body}`, "utf-8").toString("base64");
  return import(`data:text/javascript;base64,${encoded}`);
};

const sessionIo = (parent: unknown) => ({
  ...parentIo(parent),
  importModule: importDescriptorShimmed,
});

interface Fixture {
  dir: string;
  shell: boolean;
  authOmit: boolean;
}

const newChildDir = (opts: Partial<Fixture> = {}): string => {
  const dir = mkdtempSync(join(tmpdir(), "capability-recipes-"));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, "bos.app.ts"),
    `export default ${JSON.stringify(
      {
        name: "child",
        extends: PARENT_REF,
        account: "child.near",
        domain: "child.dev",
        ...(opts.authOmit ? { auth: null } : {}),
      },
      null,
      2,
    )};\n`,
  );
  if (opts.shell) {
    mkdirSync(join(dir, "ui/src/routes"), { recursive: true });
    mkdirSync(join(dir, "ui/src/components/layout"), { recursive: true });
    mkdirSync(join(dir, "ui/src/components/ui"), { recursive: true });
    mkdirSync(join(dir, "ui/src/i18n"), { recursive: true });
    writeFileSync(
      join(dir, "ui/src/routes/_public.tsx"),
      [
        'import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";',
        'import { PublicShell, PublicShellFooter } from "@/components/layout/public-shell";',
        "",
        'export const Route = createFileRoute("/_public")({',
        "  component: PublicLayout,",
        "});",
        "",
        "function PublicLayout() {",
        "  const pathname = useRouterState({ select: (s) => s.location.pathname });",
        "  return (",
        '    <PublicShell showSignIn={!pathname.startsWith("/login")} footer={<PublicShellFooter />}>',
        "      <Outlet />",
        "    </PublicShell>",
        "  );",
        "}",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "ui/src/components/layout/user-nav.tsx"),
      [
        'import { ClientOnly, Link } from "@tanstack/react-router";',
        'import { pluginPath } from "@/app";',
        'import { Button } from "@/components/ui/button";',
        "",
        "export function SignInButton() {",
        "  return (",
        "    <Button",
        "      nativeButton={false}",
        '      render={<Link to={pluginPath("/login")} />}',
        '      data-testid="public-header-signin"',
        "    >",
        "      Sign in",
        "    </Button>",
        "  );",
        "}",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "ui/src/components/layout/public-shell.tsx"),
      [
        'import { ClientOnly } from "@tanstack/react-router";',
        'import type { ReactNode } from "react";',
        'import { LanguageSelector } from "./language-selector";',
        'import { PublicHeader } from "./public-header";',
        "",
        "export function PublicShell({ children }: { children: ReactNode }) {",
        "  return (",
        '    <div data-testid="public-shell">',
        "      <PublicHeader />",
        "      {children}",
        "      <ClientOnly>",
        "        <LanguageSelector />",
        "      </ClientOnly>",
        "    </div>",
        "  );",
        "}",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "ui/src/components/layout/language-selector.tsx"),
      [
        'import { APP_LOCALES, type AppLocale } from "@/i18n/catalogs";',
        'import { useAppLocale } from "@/i18n/runtime";',
        "",
        "export function LanguageSelector() {",
        "  const { locale, selectLocale } = useAppLocale();",
        "  return (",
        "    <select value={locale} onChange={(event) => { void selectLocale(event.target.value as AppLocale); }} />",
        "  );",
        "}",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "ui/src/i18n/catalogs.ts"),
      [
        'import type { Messages } from "@lingui/core";',
        "",
        'export const APP_LOCALES = ["en", "es"] as const;',
        "export type AppLocale = (typeof APP_LOCALES)[number];",
        'export const DEFAULT_APP_LOCALE: AppLocale = "en";',
        'export const APP_LOCALE_COOKIE = "app_locale";',
        "",
        "const englishAppMessages = {",
        '  "nav.signIn": "Sign in",',
        "};",
        "",
        "const translatedMessages = {",
        "  en: {},",
        '  es: { "nav.signIn": "Iniciar sesión" },',
        "};",
        "",
        "export function getAppMessages(locale: AppLocale): Messages {",
        "  return { ...englishAppMessages, ...translatedMessages[locale] };",
        "}",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "ui/src/i18n/runtime.tsx"),
      [
        'import { createLocaleRuntime } from "everything-dev/ui/i18n";',
        'import type { ReactNode } from "react";',
        'import { APP_LOCALES, APP_LOCALE_COOKIE, DEFAULT_APP_LOCALE, getAppMessages } from "./catalogs";',
        "",
        "const appRuntime = createLocaleRuntime({",
        "  locales: APP_LOCALES,",
        "  defaultLocale: DEFAULT_APP_LOCALE,",
        "  cookieName: APP_LOCALE_COOKIE,",
        "});",
        "",
        "export function AppI18nProvider({ children }: { children: ReactNode }) {",
        "  return <appRuntime.LocaleProvider messages={getAppMessages}>{children}</appRuntime.LocaleProvider>;",
        "}",
        "",
        "export const useAppLocale = appRuntime.useLocale;",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "ui/src/routes/__root.tsx"),
      [
        'import { Outlet } from "@tanstack/react-router";',
        'import { AppI18nProvider } from "@/i18n/runtime";',
        "",
        "export function Root() {",
        "  return (",
        "    <html>",
        "      <body>",
        '        <div id="root">',
        "          <AppI18nProvider>",
        "            <Outlet />",
        "          </AppI18nProvider>",
        "        </div>",
        "      </body>",
        "    </html>",
        "  );",
        "}",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "ui/src/i18n/catalogs.test.ts"),
      [
        'import { describe, expect, it } from "vitest";',
        'import { getAppMessages } from "./catalogs";',
        "",
        'describe("catalogs", () => {',
        '  it("provides every message in every locale", () => {',
        '    expect(getAppMessages("es")["nav.signIn"]).toBeTruthy();',
        "  });",
        "});",
        "",
      ].join("\n"),
    );
  }
  return dir;
};

const sessionOf = async (dir: string, parent: unknown): Promise<ResolutionSession> => {
  const session = await openResolution({ cwd: dir }, sessionIo(parent));
  if (!session?.config || !session.rawConfig) throw new Error("no resolution session");
  return session;
};

const fakeTrain = DeployTrainService.of({
  publish: () => Effect.succeed({ status: "published" as const, registryUrl: "" }),
});
const adminLive = PluginAdminService.Live.pipe(
  Layer.provide(Layer.succeed(DeployTrainService, fakeTrain)),
);

const composerOf = (session: ResolutionSession) => (key: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const svc = yield* PluginAdminService;
      return yield* svc.add(session, { key });
    }).pipe(Effect.provide(adminLive)),
  );

const registryConfigPayload = (): string =>
  JSON.stringify({ entries: [{ value: structuredClone(PARENT_CONFIG) }] });

const stubRegistryFetch = (): void => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("bos.config.json")) {
      return new Response(registryConfigPayload(), { status: 200 });
    }
    return new Response(JSON.stringify({ entries: [] }), { status: 404 });
  });
};

const authoredSource = (dir: string): string => readFileSync(join(dir, "bos.app.ts"), "utf-8");

beforeEach(() => {
  vi.spyOn(initSource, "fetchParentConfig").mockImplementation((account, gateway) => {
    if (account === "base.near" && gateway === "base.dev") {
      return Promise.resolve(structuredClone(PARENT_CONFIG) as never);
    }
    return Promise.reject(new Error(`unexpected parent ${account}/${gateway}`));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("auth capability recipe", () => {
  it("writes the parent's entry over an explicit null omit (child of a slimmed parent)", async () => {
    const dir = newChildDir({ shell: true, authOmit: true });
    const session = await sessionOf(dir, PARENT_CONFIG);
    const result = await runCapabilityAdd("auth", {
      projectDir: dir,
      composePlugin: composerOf(session),
    });
    expect(result.status).toBe("added");
    expect(result.capability).toBe("auth");
    expect(result.delta?.event).toBe("added");
    expect(result.delta?.scope).toBe("app");
    expect(result.delta?.key).toBe("auth");
    expect(result.delta?.ref).toBe("bos://base.near/base.dev#app.auth");
    expect(result.affordance?.status).toBe("scaffolded");
    expect(result.affordance?.files).toContain("ui/src/routes/_authenticated.tsx");
    expect(result.affordance?.files).toContain("ui/src/routes/_authenticated/dashboard.tsx");
    const authenticated = readFileSync(join(dir, "ui/src/routes/_authenticated.tsx"), "utf-8");
    expect(authenticated).toContain("requireSession");
    expect(authenticated).toContain("<Outlet />");
    const dashboard = readFileSync(
      join(dir, "ui/src/routes/_authenticated/dashboard.tsx"),
      "utf-8",
    );
    expect(dashboard).toContain('"/_authenticated/dashboard"');
    expect(dashboard).toContain("useSession");
    expect(result.mounts).toEqual(["/api/auth"]);
    expect(result.secrets).toEqual(["AUTH_DATABASE_URL", "GITHUB_CLIENT_SECRET"]);
    expect(result.env).toEqual(["GITHUB_CLIENT_ID", "GOOGLE_CLIENT_ID"]);
    expect(result.skill).toBe("everything-dev#capability-auth");
    const authored = authoredSource(dir);
    expect(authored).toContain("bos://base.near/base.dev#app.auth");
    expect(authored).toContain('"auth-ui"');
    expect(authored).not.toContain("cdn.example.test/auth-ui");
    expect(authored).not.toContain(": null");
  });

  it("is idempotent — an inheriting child converges and re-runs change nothing", async () => {
    const dir = newChildDir({ shell: true });
    const run = async () => {
      const session = await sessionOf(dir, PARENT_CONFIG);
      return runCapabilityAdd("auth", { projectDir: dir, composePlugin: composerOf(session) });
    };
    const before = authoredSource(dir);
    const first = await run();
    expect(first.status).toBe("added");
    expect(first.delta?.reason).toBe("already-composed");
    expect(first.affordance?.status).toBe("scaffolded");
    const authenticatedAfterFirst = readFileSync(
      join(dir, "ui/src/routes/_authenticated.tsx"),
      "utf-8",
    );
    expect(authoredSource(dir)).toBe(before);
    const second = await run();
    expect(second.status).toBe("unchanged");
    expect(second.delta?.reason).toBe("already-composed");
    expect(second.affordance?.status).toBe("present");
    expect(authoredSource(dir)).toBe(before);
    expect(readFileSync(join(dir, "ui/src/routes/_authenticated.tsx"), "utf-8")).toBe(
      authenticatedAfterFirst,
    );
  });

  it("scaffolds the sign-in affordance into the public shell when missing", async () => {
    const dir = newChildDir({ shell: false });
    mkdirSync(join(dir, "ui/src/routes"), { recursive: true });
    writeFileSync(
      join(dir, "ui/src/routes/_public.tsx"),
      [
        'import { createFileRoute, Outlet } from "@tanstack/react-router";',
        "",
        'export const Route = createFileRoute("/_public")({',
        "  component: () => (",
        "    <div>",
        "      <Outlet />",
        "    </div>",
        "  ),",
        "});",
        "",
      ].join("\n"),
    );
    const session = await sessionOf(dir, PARENT_CONFIG);
    const result = await runCapabilityAdd("auth", {
      projectDir: dir,
      composePlugin: composerOf(session),
    });
    expect(result.affordance?.status).toBe("scaffolded");
    expect(result.affordance?.files).toContain("ui/src/components/layout/sign-in-button.tsx");
    const publicRoute = readFileSync(join(dir, "ui/src/routes/_public.tsx"), "utf-8");
    expect(publicRoute).toContain("<SignInButton />");
    expect(publicRoute).toContain('from "@/components/layout/sign-in-button"');
    expect(publicRoute.indexOf("<SignInButton />")).toBeLessThan(publicRoute.indexOf("<Outlet />"));
    const button = readFileSync(join(dir, "ui/src/components/layout/sign-in-button.tsx"), "utf-8");
    expect(button).toContain('to="/login"');
    expect(button).not.toContain("pluginPath");
    expect(button).toContain("useSession");
    const second = await runCapabilityAdd("auth", {
      projectDir: dir,
      composePlugin: composerOf(await sessionOf(dir, PARENT_CONFIG)),
    });
    expect(second.affordance?.status).toBe("present");
    expect(readFileSync(join(dir, "ui/src/routes/_public.tsx"), "utf-8")).toBe(publicRoute);
  });

  it("fails loud with guidance when no runtime in the chain declares auth", async () => {
    vi.spyOn(initSource, "fetchParentConfig").mockImplementation((_account, _gateway) =>
      Promise.resolve(structuredClone(PARENT_WITHOUT_AUTH) as never),
    );
    const dir = newChildDir();
    const session = await sessionOf(dir, PARENT_WITHOUT_AUTH);
    const result = await runCapabilityAdd("auth", {
      projectDir: dir,
      composePlugin: composerOf(session),
    });
    expect(result.status).toBe("error");
    expect(result.error).toContain(
      "is not declared by this config or any runtime in its extends chain",
    );
    expect(result.error).toContain("bos plugin add auth --source");
    expect(existsSync(join(dir, "ui"))).toBe(false);
  });
});

describe("i18n capability recipe", () => {
  it("reports a wired seam and the mounted selector without writing", async () => {
    const dir = newChildDir({ shell: true });
    const result = await runCapabilityAdd("i18n", {
      projectDir: dir,
      composePlugin: composerOf(await sessionOf(dir, PARENT_CONFIG)),
    });
    expect(result.status).toBe("unchanged");
    expect(result.affordance?.status).toBe("present");
    expect(result.skill).toBe("everything-dev#i18n");
    expect(
      result.notes?.some((note) =>
        note.includes("pnpm --filter ui test src/i18n/catalogs.test.ts"),
      ),
    ).toBe(true);
    expect(result.notes?.some((note) => note.includes("AppI18nProvider is mounted"))).toBe(true);
    expect(existsSync(join(dir, "ui/src/components/layout/sign-in-button.tsx"))).toBe(false);
  });

  it("scaffolds catalogs, runtime, provider mount, and selector when the seam is missing", async () => {
    const dir = newChildDir();
    mkdirSync(join(dir, "ui/src/routes"), { recursive: true });
    writeFileSync(
      join(dir, "ui/src/routes/__root.tsx"),
      [
        'import { Outlet } from "@tanstack/react-router";',
        "",
        "export function Root() {",
        "  return (",
        "    <html>",
        "      <body>",
        '        <div id="root">',
        "          <Outlet />",
        "        </div>",
        "      </body>",
        "    </html>",
        "  );",
        "}",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "ui/src/routes/_public.tsx"),
      [
        'import { createFileRoute, Outlet } from "@tanstack/react-router";',
        "",
        'export const Route = createFileRoute("/_public")({',
        "  component: () => <div><Outlet /></div>,",
        "});",
        "",
      ].join("\n"),
    );
    const result = await runCapabilityAdd("i18n", {
      projectDir: dir,
      composePlugin: composerOf(await sessionOf(dir, PARENT_CONFIG)),
    });
    expect(result.status).toBe("added");
    expect(existsSync(join(dir, "ui/src/i18n/catalogs.ts"))).toBe(true);
    expect(existsSync(join(dir, "ui/src/i18n/runtime.tsx"))).toBe(true);
    expect(existsSync(join(dir, "ui/src/components/layout/language-selector.tsx"))).toBe(true);
    const root = readFileSync(join(dir, "ui/src/routes/__root.tsx"), "utf-8");
    expect(root).toContain('from "@/i18n/runtime"');
    expect(root).toContain("<AppI18nProvider>");
    const publicRoute = readFileSync(join(dir, "ui/src/routes/_public.tsx"), "utf-8");
    expect(publicRoute).toContain("<LanguageSelector />");
    const again = await runCapabilityAdd("i18n", {
      projectDir: dir,
      composePlugin: composerOf(await sessionOf(dir, PARENT_CONFIG)),
    });
    expect(again.status).toBe("unchanged");
    expect(readFileSync(join(dir, "ui/src/routes/_public.tsx"), "utf-8")).toBe(publicRoute);
    expect(readFileSync(join(dir, "ui/src/routes/__root.tsx"), "utf-8")).toBe(root);
  });
});

describe("docs capability recipe", () => {
  it("composes docs from the chain and prints the content-source reminder", async () => {
    const dir = newChildDir();
    const session = await sessionOf(dir, PARENT_CONFIG);
    const result = await runCapabilityAdd("docs", {
      projectDir: dir,
      composePlugin: composerOf(session),
    });
    expect(result.status).toBe("added");
    expect(result.delta?.key).toBe("docs");
    expect(result.delta?.scope).toBe("plugins");
    expect(result.affordance?.status).toBe("none");
    expect(
      result.notes?.some((note) =>
        note.includes("content truth is the repository that owns the docs plugin workspace"),
      ),
    ).toBe(true);
    expect(result.notes?.some((note) => note.includes('content: "repository"'))).toBe(true);
    expect(result.secrets).toEqual(["DOCS_TOKEN"]);
    expect(result.mounts).toEqual(["/docs"]);
    expect(authoredSource(dir)).toContain('"docs"');
    expect(result.skill).toBe("everything-dev#publish-sync");
  });

  it("is idempotent — the second run reports already-composed", async () => {
    const dir = newChildDir();
    stubRegistryFetch();
    const run = async () => {
      const session = await sessionOf(dir, PARENT_CONFIG);
      return runCapabilityAdd("docs", { projectDir: dir, composePlugin: composerOf(session) });
    };
    await run();
    const afterFirst = authoredSource(dir);
    const second = await run();
    expect(second.status).toBe("unchanged");
    expect(second.delta?.reason).toBe("already-composed");
    expect(authoredSource(dir)).toBe(afterFirst);
    vi.unstubAllGlobals();
  });
});

describe("capability machine line", () => {
  it("formats the key=value line over the composition delta style", () => {
    expect(
      formatCapabilityLine({
        status: "added",
        capability: "auth",
        affordance: { status: "present", files: ["ui/src/components/layout/user-nav.tsx"] },
        mounts: ["/api/auth"],
        secrets: ["AUTH_DATABASE_URL"],
        env: ["GITHUB_CLIENT_ID"],
        skill: "everything-dev#capability-auth",
      }),
    ).toBe(
      "capability.added kind=auth affordance=present mounts=/api/auth secrets=AUTH_DATABASE_URL env=GITHUB_CLIENT_ID skill=everything-dev#capability-auth",
    );
    expect(
      formatCapabilityLine({
        status: "unchanged",
        capability: "docs",
        affordance: { status: "none", files: [] },
      }),
    ).toBe(
      "capability.unchanged kind=docs reason=already-in-place affordance=none mounts=none secrets=none",
    );
  });

  it("keeps the composition delta in the plugin.added format", () => {
    expect(
      formatCompositionDelta({
        event: "added",
        key: "auth",
        scope: "app",
        mounts: ["/api/auth"],
        secrets: ["AUTH_DATABASE_URL"],
        ref: "bos://base.near/base.dev#app.auth",
        skill: "everything-dev#api-and-auth",
      }),
    ).toContain("plugin.added key=auth scope=app");
  });
});
