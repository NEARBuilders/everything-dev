import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import type { CapabilityAddResult, PluginAddResult } from "../contract";
import { LOGIN_PATH } from "../ui/login-contract";
import {
  entryMountsAndSecrets,
  expressChainEntry,
  isPlainObject,
  resolvePluginEntryFromChain,
} from "./plugin-composition";
import { isFrameworkOwnedSyncFile } from "./scaffold/ownership";
import {
  CATALOGS_PATH,
  ROOT_PATH,
  RUNTIME_IMPORT,
  RUNTIME_PATH,
  readI18nSeam,
} from "./scaffold/upgrade-audit/checks/i18n-seam";
import { GateBlocked } from "./scaffold/upgrade-audit/domain";
import { migrateI18nSeam } from "./scaffold/upgrade-audit/steps/migrate-i18n-seam";

export type CapabilityKind = "auth" | "i18n" | "docs";

export interface CapabilityComposeDeps {
  composePlugin: (key: string) => Promise<PluginAddResult>;
  projectDir: string;
}

const AUTH_SKILL = "everything-dev#capability-auth";
const I18N_SKILL = "everything-dev#i18n";
const DOCS_SKILL = "everything-dev#publish-sync";
const AUTH_DEEP_DIVE_SKILL = "everything-dev#api-and-auth";

const AUTH_DATABASE_SECRET = "AUTH_DATABASE_URL";
const SOCIAL_PROVIDER_ENV: Record<string, string> = {
  github: "GITHUB_CLIENT_ID",
  google: "GOOGLE_CLIENT_ID",
};

const PUBLIC_ROUTE = "ui/src/routes/_public.tsx";
const LANGUAGE_SELECTOR = "ui/src/components/layout/language-selector.tsx";
const SIGN_IN_BUTTON = "ui/src/components/layout/sign-in-button.tsx";
const UI_BUTTON = "ui/src/components/ui/button.tsx";
const UI_SELECT = "ui/src/components/ui/select.tsx";

// TODO(#1315): the pluginPath alternative detects pre-retirement children; drop it after the retirement release cycle.
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LOGIN_PATH_MARKER = new RegExp(
  `to=["'\`]?${escapeRegExp(LOGIN_PATH)}["'\`]?|pluginPath\\(["'\`]${escapeRegExp(LOGIN_PATH)}["'\`]\\)`,
);
const SIGN_IN_TESTID_MARKER = /data-testid=["']public-header-signin["']/;
const LANGUAGE_SELECTOR_MARKER = /<LanguageSelector/;
const SIGN_IN_MOUNT_MARKER = /<SignInButton/;

const readFileIfPresent = (projectDir: string, relative: string): string | null => {
  const path = join(projectDir, relative);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
};

const writeFileAuthored = (
  projectDir: string,
  relative: string,
  content: string,
): string | null => {
  if (isFrameworkOwnedSyncFile(relative)) return null;
  const path = join(projectDir, relative);
  const parent = join(path, "..");
  if (!existsSync(parent)) mkdirSync(parent, { recursive: true });
  writeFileSync(path, content);
  return relative;
};

const hasUiSource = (projectDir: string): boolean => existsSync(join(projectDir, "ui/src"));

const shellFiles = (projectDir: string): string[] => {
  const files: string[] = [];
  const layoutDir = join(projectDir, "ui/src/components/layout");
  if (existsSync(layoutDir)) {
    try {
      for (const entry of readdirSync(layoutDir)) {
        if (entry.endsWith(".tsx")) files.push(`ui/src/components/layout/${entry}`);
      }
    } catch {
      return files;
    }
  }
  if (existsSync(join(projectDir, PUBLIC_ROUTE))) files.push(PUBLIC_ROUTE);
  return files;
};

const matchesAny = (projectDir: string, files: string[], marker: RegExp): string | null => {
  for (const file of files) {
    const source = readFileIfPresent(projectDir, file);
    if (source && marker.test(source)) return file;
  }
  return null;
};

const insertImport = (source: string, statement: string): string => {
  if (source.includes(statement)) return source;
  const lines = source.split("\n");
  let lastImport = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if ((lines[i] ?? "").startsWith("import ")) lastImport = i;
  }
  lines.splice(lastImport + 1, 0, statement);
  return lines.join("\n");
};

const mountIntoPublicRoute = (
  projectDir: string,
  mountedMarker: RegExp,
  importStatement: string,
  jsx: string,
): { mounted: string[]; failed: boolean } => {
  const source = readFileIfPresent(projectDir, PUBLIC_ROUTE);
  if (!source) return { mounted: [], failed: true };
  if (mountedMarker.test(source)) return { mounted: [], failed: false };
  const outletIndex = source.indexOf("<Outlet />");
  if (outletIndex === -1) return { mounted: [], failed: true };
  const lineStart = source.lastIndexOf("\n", outletIndex);
  const indent = /^\s*/.exec(source.slice(lineStart + 1, outletIndex))?.[0] ?? "      ";
  const block = jsx
    .split("\n")
    .map((line) => (line.trim() ? `${indent}${line}` : line))
    .join("\n");
  const withBlock = `${source.slice(0, lineStart + 1)}${block}\n${source.slice(lineStart + 1)}`;
  const written = writeFileAuthored(
    projectDir,
    PUBLIC_ROUTE,
    insertImport(withBlock, importStatement),
  );
  return written ? { mounted: [PUBLIC_ROUTE], failed: false } : { mounted: [], failed: true };
};

export const renderSignInButtonSnippet = (opts: {
  withButton: boolean;
  translated: boolean;
}): string => {
  const label = opts.translated ? '{t("nav.signIn")}' : "Sign in";
  const translationImport = opts.translated
    ? 'import { useAppTranslation } from "@/i18n/runtime";\n'
    : "";
  const translationHook = opts.translated ? "  const t = useAppTranslation();\n" : "";
  const body = [
    "  const { data: session, isPending } = useSession();",
    "  if (isPending || session?.user) return null;",
    translationHook,
    "  return (",
  ];
  if (opts.withButton) {
    return [
      'import { Link } from "@tanstack/react-router";',
      'import { useSession } from "@/app";',
      'import { Button } from "@/components/ui/button";',
      translationImport,
      "",
      "export function SignInButton() {",
      ...body,
      "    <Button",
      "      nativeButton={false}",
      '      render={<Link to="/login" />}',
      '      data-testid="capability-sign-in"',
      "    >",
      `      ${label}`,
      "    </Button>",
      "  );",
      "}",
      "",
    ].join("\n");
  }
  return [
    'import { Link } from "@tanstack/react-router";',
    'import { useSession } from "@/app";',
    translationImport,
    "",
    "export function SignInButton() {",
    ...body,
    "    <Link",
    '      to="/login"',
    '      data-testid="capability-sign-in"',
    '      className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"',
    "    >",
    `      ${label}`,
    "    </Link>",
    "  );",
    "}",
    "",
  ].join("\n");
};

export const renderLanguageSelectorSnippet = (opts: {
  rich: boolean;
  withSelect: boolean;
}): string => {
  if (opts.rich && opts.withSelect) {
    return [
      'import { TranslateIcon } from "@phosphor-icons/react";',
      'import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";',
      'import { APP_LOCALE_LABELS, APP_LOCALES, type AppLocale } from "@/i18n/catalogs";',
      'import { useAppLocale, useAppTranslation } from "@/i18n/runtime";',
      "",
      "export function LanguageSelector() {",
      "  const { locale, selectLocale } = useAppLocale();",
      "  const t = useAppTranslation();",
      "  return (",
      "    <Select",
      "      value={locale}",
      "      onValueChange={(value) => {",
      "        if (value && APP_LOCALES.includes(value as AppLocale)) {",
      "          void selectLocale(value as AppLocale);",
      "        }",
      "      }}",
      "    >",
      "      <SelectTrigger",
      '        aria-label={t("footer.language")}',
      '        data-testid="capability-language"',
      '        variant="footer"',
      "      >",
      '        <TranslateIcon aria-hidden="true" />',
      '        <span className="flex-1 text-left">{APP_LOCALE_LABELS[locale]}</span>',
      "      </SelectTrigger>",
      '      <SelectContent side="top" sideOffset={8} className="min-w-44">',
      "        {APP_LOCALES.map((option) => (",
      "          <SelectItem key={option} value={option} lang={option}>",
      "            {APP_LOCALE_LABELS[option]}",
      "          </SelectItem>",
      "        ))}",
      "      </SelectContent>",
      "    </Select>",
      "  );",
      "}",
      "",
    ].join("\n");
  }
  return [
    'import { APP_LOCALES, type AppLocale } from "@/i18n/catalogs";',
    'import { useAppLocale } from "@/i18n/runtime";',
    "",
    "export function LanguageSelector() {",
    "  const { locale, selectLocale } = useAppLocale();",
    "  return (",
    "    <select",
    '      aria-label="Language"',
    '      data-testid="capability-language"',
    "      value={locale}",
    "      onChange={(event) => {",
    "        void selectLocale(event.target.value as AppLocale);",
    "      }}",
    '      className="rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"',
    "    >",
    "      {APP_LOCALES.map((option) => (",
    "        <option key={option} value={option} lang={option}>",
    "          {option}",
    "        </option>",
    "      ))}",
    "    </select>",
    "  );",
    "}",
    "",
  ].join("\n");
};

export const AUTHENTICATED_ROUTE = "ui/src/routes/_authenticated.tsx";
export const AUTHENTICATED_DASHBOARD_ROUTE = "ui/src/routes/_authenticated/dashboard.tsx";

const renderAuthenticatedRoute = (): string =>
  [
    'import { createFileRoute, Outlet } from "@tanstack/react-router";',
    'import { requireSession } from "@/app";',
    "",
    'export const Route = createFileRoute("/_authenticated")({',
    "  beforeLoad: requireSession,",
    "  component: AuthenticatedLayout,",
    "});",
    "",
    "function AuthenticatedLayout() {",
    "  return <Outlet />;",
    "}",
    "",
  ].join("\n");

const renderAuthenticatedDashboard = (): string =>
  [
    'import { createFileRoute } from "@tanstack/react-router";',
    'import { useSession } from "@/app";',
    "",
    'export const Route = createFileRoute("/_authenticated/dashboard")({',
    "  component: DashboardPage,",
    "});",
    "",
    "function DashboardPage() {",
    "  const { data: session } = useSession();",
    '  const name = session?.user?.name ?? "you";',
    "  return (",
    '    <main className="mx-auto w-full max-w-7xl px-4 py-10 sm:px-8">',
    "      <h1",
    '        className="text-2xl font-semibold text-foreground"',
    '        data-testid="capability-dashboard-heading"',
    "      >",
    "        {name}",
    "      </h1>",
    '      <p className="mt-2 text-sm text-muted-foreground">Signed in.</p>',
    "    </main>",
    "  );",
    "}",
    "",
  ].join("\n");

export const scaffoldAuthenticatedMount = (
  projectDir: string,
): { status: "present" | "scaffolded" | "none"; files: string[]; notes: string[] } => {
  const notes: string[] = [];
  if (!hasUiSource(projectDir)) {
    notes.push(
      "no ui override in this runtime — the authenticated mount lives in the ui source that serves this runtime",
    );
    return { status: "none", files: [], notes };
  }
  if (existsSync(join(projectDir, AUTHENTICATED_ROUTE))) {
    return { status: "present", files: [AUTHENTICATED_ROUTE], notes };
  }
  const files = [
    writeFileAuthored(projectDir, AUTHENTICATED_ROUTE, renderAuthenticatedRoute()),
    writeFileAuthored(projectDir, AUTHENTICATED_DASHBOARD_ROUTE, renderAuthenticatedDashboard()),
  ].filter((file): file is string => file !== null);
  if (files.length === 0) {
    notes.push(
      `could not write ${AUTHENTICATED_ROUTE} — the composed auth ui claims the authenticated mount, so the route file must exist for composition`,
    );
    return { status: "none", files: [], notes };
  }
  notes.push(
    `authenticated mount scaffolded at ${AUTHENTICATED_ROUTE} — the composed auth ui (settings, orgs, admin) claims it, and the auth ui's login lands on /dashboard after sign-in`,
  );
  return { status: "scaffolded", files, notes };
};

export const detectSignInAffordance = (projectDir: string): string | null => {
  const files = shellFiles(projectDir);
  return (
    matchesAny(projectDir, files, LOGIN_PATH_MARKER) ??
    matchesAny(projectDir, files, SIGN_IN_TESTID_MARKER)
  );
};

export const scaffoldSignInAffordance = (
  projectDir: string,
): { status: "present" | "scaffolded" | "none"; files: string[]; notes: string[] } => {
  const notes: string[] = [];
  if (!hasUiSource(projectDir)) {
    notes.push(
      "no ui override in this runtime — the affordance lives in the ui source that serves this runtime; nothing scaffolded",
    );
    return { status: "none", files: [], notes };
  }
  const existing = detectSignInAffordance(projectDir);
  if (existing) {
    return { status: "present", files: [existing], notes };
  }
  const written: string[] = [];
  const catalogs = readFileIfPresent(projectDir, CATALOGS_PATH);
  const translated = catalogs?.includes('"nav.signIn"') ?? false;
  const withButton = existsSync(join(projectDir, UI_BUTTON));
  const componentPath = writeFileAuthored(
    projectDir,
    SIGN_IN_BUTTON,
    renderSignInButtonSnippet({ withButton, translated }),
  );
  if (componentPath) {
    written.push(componentPath);
    notes.push(
      `sign-in affordance scaffolded at ${componentPath} — authored surface, adapt freely`,
    );
  } else {
    notes.push(
      `could not write ${SIGN_IN_BUTTON} — ui/src is absent or the path is framework-owned`,
    );
  }
  const mount = mountIntoPublicRoute(
    projectDir,
    SIGN_IN_MOUNT_MARKER,
    'import { SignInButton } from "@/components/layout/sign-in-button";',
    '<div className="flex justify-end px-4 pt-4">\n  <SignInButton />\n</div>',
  );
  if (mount.failed) {
    notes.push("mount <SignInButton /> in your public shell header or footer");
  } else {
    written.push(...mount.mounted);
  }
  return { status: "scaffolded", files: written, notes };
};

export const detectLanguageSelector = (
  projectDir: string,
): { component: boolean; mountedIn: string | null } => {
  const component = existsSync(join(projectDir, LANGUAGE_SELECTOR));
  const mountedIn = matchesAny(projectDir, shellFiles(projectDir), LANGUAGE_SELECTOR_MARKER);
  return { component, mountedIn };
};

export const scaffoldLanguageSelector = (
  projectDir: string,
): { status: "present" | "scaffolded" | "none"; files: string[]; notes: string[] } => {
  const notes: string[] = [];
  if (!hasUiSource(projectDir)) {
    notes.push(
      "no ui override in this runtime — the language selector lives in the ui source that serves this runtime; nothing scaffolded",
    );
    return { status: "none", files: [], notes };
  }
  const state = detectLanguageSelector(projectDir);
  if (state.component && state.mountedIn) {
    return { status: "present", files: [LANGUAGE_SELECTOR, state.mountedIn], notes };
  }
  const written: string[] = [];
  if (!state.component) {
    const catalogs = readFileIfPresent(projectDir, CATALOGS_PATH);
    const rich = catalogs?.includes("APP_LOCALE_LABELS") ?? false;
    const withSelect = existsSync(join(projectDir, UI_SELECT));
    const componentPath = writeFileAuthored(
      projectDir,
      LANGUAGE_SELECTOR,
      renderLanguageSelectorSnippet({ rich, withSelect }),
    );
    if (componentPath) {
      written.push(componentPath);
      notes.push(`language selector scaffolded at ${componentPath} — authored surface`);
    } else {
      notes.push(`could not write ${LANGUAGE_SELECTOR} — ui/src is absent`);
    }
  } else {
    written.push(LANGUAGE_SELECTOR);
    notes.push(
      `${LANGUAGE_SELECTOR} exists but no shell mounts it — rendering it into the public route`,
    );
  }
  const mount = mountIntoPublicRoute(
    projectDir,
    LANGUAGE_SELECTOR_MARKER,
    'import { LanguageSelector } from "@/components/layout/language-selector";',
    '<div className="flex justify-end px-4 pt-4">\n  <LanguageSelector />\n</div>',
  );
  if (mount.failed) {
    notes.push("mount <LanguageSelector /> inside <ClientOnly> in your public shell footer");
  } else {
    written.push(...mount.mounted);
  }
  return { status: "scaffolded", files: written, notes };
};

const socialEnvFor = (entry: unknown): string[] => {
  if (!isPlainObject(entry) || !isPlainObject(entry.variables)) return [];
  const providers = entry.variables.socialProviders;
  if (!isPlainObject(providers)) return [];
  return Object.keys(providers)
    .map((provider) => SOCIAL_PROVIDER_ENV[provider])
    .filter((name): name is string => typeof name === "string");
};

const chainEntryOrError = async (
  projectDir: string,
  key: string,
): Promise<{ entry: Record<string, unknown> } | { error: string }> => {
  const lookup = await resolvePluginEntryFromChain(projectDir, key);
  if (lookup.status === "not-found") {
    const lookedIn = lookup.lookedIn.length > 0 ? lookup.lookedIn.join(", ") : "no extends chain";
    return {
      error:
        `plugin '${key}' is not declared by this config or any runtime in its extends chain (${lookedIn}) — ` +
        `a slimmed parent composes none; compose it upstream or pass an explicit source with ` +
        `\`bos plugin add ${key} --source <ref>\`, then re-run \`bos capability add ${key}\` (ADR 0058)`,
    };
  }
  const expressed = expressChainEntry(
    lookup.match.targetPath,
    lookup.match.entry,
    lookup.match.declaringRef,
  );
  if (expressed.unexpressible || !expressed.entry) {
    return {
      error: `cannot compose '${key}' from ${
        lookup.match.declaringRef ?? "the extends chain"
      }: ${expressed.unexpressible ?? "entry could not be expressed"}`,
    };
  }
  return { entry: expressed.entry };
};

const providerMountedInRoot = (projectDir: string): boolean => {
  const rootSource = readFileIfPresent(projectDir, ROOT_PATH);
  return rootSource?.includes(RUNTIME_IMPORT) ?? false;
};

export async function addAuthCapability(deps: CapabilityComposeDeps): Promise<CapabilityAddResult> {
  const { projectDir } = deps;
  const lookup = await chainEntryOrError(projectDir, "auth");
  if ("error" in lookup) {
    return { status: "error", capability: "auth", error: lookup.error };
  }
  const entry = lookup.entry;
  const composed = await deps.composePlugin("auth");
  if (composed.status === "error") {
    return { status: "error", capability: "auth", error: composed.error };
  }
  const { mounts, secrets } = entryMountsAndSecrets(entry);
  const env = socialEnvFor(entry);
  const affordance = scaffoldSignInAffordance(projectDir);
  const authMount = isPlainObject(entry.ui)
    ? scaffoldAuthenticatedMount(projectDir)
    : { status: "none" as const, files: [], notes: [] };
  const unchanged =
    composed.status === "already-composed" &&
    affordance.status === "present" &&
    authMount.status !== "scaffolded";
  const notes = [
    ...affordance.notes,
    ...authMount.notes,
    "/login is served by the auth plugin's own ui (app.auth.ui) once composed — the core never claims it",
    "secrets are set per environment: .env in development, the deploy vault (`bos secrets set`) in production",
    `deep-dive skill: ${AUTH_DEEP_DIVE_SKILL}`,
  ];
  const affordanceFiles = [...affordance.files, ...authMount.files];
  return {
    status: unchanged ? "unchanged" : "added",
    capability: "auth",
    delta: composed.delta,
    affordance: {
      status:
        affordance.status === "present" && authMount.status !== "scaffolded"
          ? "present"
          : affordance.status === "scaffolded" || authMount.status === "scaffolded"
            ? "scaffolded"
            : affordance.status,
      files: affordanceFiles,
    },
    mounts,
    secrets: secrets.includes(AUTH_DATABASE_SECRET) ? secrets : [AUTH_DATABASE_SECRET, ...secrets],
    env,
    skill: AUTH_SKILL,
    notes,
  };
}

export async function addI18nCapability(projectDir: string): Promise<CapabilityAddResult> {
  const notes: string[] = [];
  const seam = await Effect.runPromise(readI18nSeam(projectDir));
  let seamWrote = false;
  if (seam.seam === "wired") {
    notes.push("AppI18nProvider is mounted in ui/src/routes/__root.tsx — provider wiring intact");
  } else {
    const migrated = await Effect.runPromise(migrateI18nSeam(projectDir, false)).catch(
      (error): { writes: string[]; notes: string[] } | null => {
        if (error instanceof GateBlocked) {
          notes.push(...error.findings.map((finding) => `[blocker] ${finding.message}`));
          return null;
        }
        throw error;
      },
    );
    if (migrated === null) {
      return {
        status: "error",
        capability: "i18n",
        affordance: { status: "none", files: [] },
        skill: I18N_SKILL,
        notes,
        error:
          "the i18n seam is composition-fatal (the UI bundle ships no @lingui/* share scope, RUNTIME-012 at SSR composition) — resolve the blockers above",
      };
    }
    seamWrote = migrated.writes.length > 0;
    notes.push(...migrated.notes);
  }

  const selector = scaffoldLanguageSelector(projectDir);
  notes.push(...selector.notes);

  if (existsSync(join(projectDir, CATALOGS_PATH))) {
    notes.push(
      "catalog check (completeness + compile): pnpm --filter ui test src/i18n/catalogs.test.ts",
    );
    if (!existsSync(join(projectDir, "ui/src/i18n/catalogs.test.ts"))) {
      notes.push("catalogs.test.ts absent — add it to enforce every locale provides every message");
    }
  }
  if (!existsSync(join(projectDir, RUNTIME_PATH)) || !providerMountedInRoot(projectDir)) {
    notes.push(`expected ${RUNTIME_PATH} mounted by ${ROOT_PATH} — re-run after fixing the seam`);
  }

  const wrote = seamWrote || selector.status === "scaffolded";
  return {
    status: wrote ? "added" : "unchanged",
    capability: "i18n",
    affordance: { status: selector.status, files: selector.files },
    skill: I18N_SKILL,
    notes,
  };
}

const hasLocalContent = (projectDir: string): boolean => {
  if (existsSync(join(projectDir, "docs"))) return true;
  if (existsSync(join(projectDir, "GLOSSARY.md"))) return true;
  const pluginsDir = join(projectDir, "plugins");
  if (!existsSync(pluginsDir)) return false;
  try {
    for (const entry of readdirSync(pluginsDir, { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(pluginsDir, entry.name, "docs"))) return true;
    }
  } catch {
    return false;
  }
  return false;
};

export async function addDocsCapability(deps: CapabilityComposeDeps): Promise<CapabilityAddResult> {
  const { projectDir } = deps;
  const lookup = await chainEntryOrError(projectDir, "docs");
  if ("error" in lookup) {
    return { status: "error", capability: "docs", error: lookup.error };
  }
  const entry = lookup.entry;
  const composed = await deps.composePlugin("docs");
  if (composed.status === "error") {
    return { status: "error", capability: "docs", error: composed.error };
  }
  const { mounts, secrets } = entryMountsAndSecrets(entry);
  const notes = [
    "content truth is the repository that owns the docs plugin workspace (ADR 0053) — a composed docs entry serves the plugin workspace's compiled markdown",
    'repository-scoped content: add `content: "repository"` to the docs entry to compile THIS repository\'s markdown at deploy, e.g. plugins: { docs: { extends: "<parent-ref>#plugins.docs", content: "repository" } } — needs a docs/ tree, GLOSSARY.md, or plugins/*/docs (ADR 0054)',
  ];
  if (!hasLocalContent(projectDir)) {
    notes.push(
      'no repository content detected (docs/ tree, GLOSSARY.md, or plugins/*/docs) — `content: "repository"` would fail the deploy preflight until one exists',
    );
  }
  return {
    status: composed.status === "already-composed" ? "unchanged" : "added",
    capability: "docs",
    delta: composed.delta,
    affordance: { status: "none", files: [] },
    mounts,
    secrets,
    skill: DOCS_SKILL,
    notes,
  };
}

export async function runCapabilityAdd(
  capability: CapabilityKind,
  deps: CapabilityComposeDeps,
): Promise<CapabilityAddResult> {
  switch (capability) {
    case "auth":
      return addAuthCapability(deps);
    case "i18n":
      return addI18nCapability(deps.projectDir);
    case "docs":
      return addDocsCapability(deps);
  }
}

export const formatCapabilityLine = (result: CapabilityAddResult): string => {
  const event = result.status === "added" ? "added" : "unchanged";
  const parts = [`capability.${event}`, `kind=${result.capability}`];
  if (result.status === "unchanged") parts.push("reason=already-in-place");
  parts.push(
    `affordance=${result.affordance?.status ?? "none"}`,
    `mounts=${result.mounts && result.mounts.length > 0 ? result.mounts.join(",") : "none"}`,
    `secrets=${result.secrets && result.secrets.length > 0 ? result.secrets.join(",") : "none"}`,
  );
  if (result.env && result.env.length > 0) parts.push(`env=${result.env.join(",")}`);
  if (result.skill) parts.push(`skill=${result.skill}`);
  return parts.join(" ");
};
