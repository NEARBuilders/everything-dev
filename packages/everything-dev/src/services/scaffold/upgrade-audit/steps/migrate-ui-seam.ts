import { Effect } from "effect";
import { parseSync } from "oxc-parser";
import { detectRouterSeam } from "../checks/ui-seam";
import { fileExists, readText, writeText } from "../fs";
import type { StepResult } from "./author-config";

const ROUTER_PATH = "ui/src/router.tsx";
const ROUTER_CLIENT_PATH = "ui/src/router-client.ts";
const TSCONFIG_PATH = "ui/tsconfig.json";

const CREATE_QUERY_CLIENT = "createQueryClient";

const DEFAULT_COMPONENT_MARKERS: ReadonlyArray<readonly [string, string]> = [
  ["defaultErrorComponent", "Oops!"],
  ["defaultNotFoundComponent", "Not Found"],
  ["defaultPendingComponent", "Loading..."],
];

export const extractCreateQueryClient = (source: string): string | null => {
  const program = parseSync(ROUTER_PATH, source).program;
  for (const stmt of program.body) {
    if (stmt.type !== "ExportNamedDeclaration" || !stmt.declaration) continue;
    const declaration = stmt.declaration;
    if (
      declaration.type === "FunctionDeclaration" &&
      declaration.id?.name === CREATE_QUERY_CLIENT
    ) {
      return source.slice(stmt.start, declaration.end).trimEnd();
    }
    if (declaration.type === "VariableDeclaration") {
      for (const declarator of declaration.declarations) {
        if (declarator.id.type !== "Identifier" || declarator.id.name !== CREATE_QUERY_CLIENT) {
          continue;
        }
        const init = declarator.init;
        if (!init || init.type !== "ArrowFunctionExpression") continue;
        return source.slice(stmt.start, init.end).trimEnd();
      }
    }
  }
  return null;
};

const customComponentNotes = (source: string): string[] => {
  const notes: string[] = [];
  for (const [name, marker] of DEFAULT_COMPONENT_MARKERS) {
    const defined = new RegExp(`function\\s+${name}\\s*\\(`).test(source);
    if (defined && !source.includes(marker)) {
      notes.push(
        `custom ${name} detected — the core router hardcodes its defaults until router-client spreads opts; re-apply it after the spread on a framework version that supports it`,
      );
    }
  }
  return notes;
};

const renderAuthoredRouter = (queryClientFn: string | null): string =>
  [
    "/**",
    " * Client router — the app's authored router factory, the single customization",
    " * seam for router policy (notFound/pending/error components, scroll behavior,",
    " * query timings via the `createQueryClient` export). Minted through the",
    " * framework's client factory; the composed manifest tree arrives at call",
    " * time and wins over the bundled core-only tree.",
    " *",
    " * This file is yours — scaffolded once, never overwritten by `bos sync`",
    " * (ADR 0023). Edit the policy defaults after the `...opts` spread freely.",
    " */",
    "",
    ...(queryClientFn ? ['import { QueryClient } from "@tanstack/react-query";'] : []),
    'import { createRouter as createCoreRouter } from "everything-dev/ui/router-client";',
    'import type { ApiClient, CreateRouterOptions, SessionData } from "./app";',
    'import { routeTree } from "./routeTree.gen";',
    "",
    "export type {",
    "  ClientRuntimeConfig,",
    "  CreateRouterOptions,",
    "  RouterContext,",
    "  RouterModule,",
    '} from "./app";',
    "",
    "export function createRouter(opts: CreateRouterOptions) {",
    "  return createCoreRouter<ApiClient, SessionData, typeof routeTree>({",
    "    ...opts,",
    "    defaultRouteTree: routeTree,",
    "  });",
    "}",
    ...(queryClientFn ? ["", queryClientFn] : []),
    "",
    "export { routeTree };",
    "",
    'declare module "@tanstack/react-router" {',
    "  interface Register {",
    '    router: ReturnType<typeof createRouter>["router"];',
    "  }",
    "}",
    "",
  ].join("\n");

const renderRouterClientShim = (): string =>
  [
    "/**",
    " * LOCAL SHIM — stand-in for `everything-dev/ui/router-client`.",
    " *",
    " * Why this exists: the pinned framework release predates the v2 train and",
    " * does not publish `ui/router-client`. This shim lets the authored router",
    " * seam (router.tsx importing createCoreRouter from",
    " * `everything-dev/ui/router-client`) resolve and typecheck regardless.",
    " *",
    " * Upstream canonical shape to conform to:",
    " *   createCoreRouter<ApiClient, SessionData, typeof routeTree>({",
    "     ...opts,",
    "     defaultRouteTree: routeTree,",
    "   })",
    " * Conformance rules this shim must keep:",
    " *   1. Accept `defaultRouteTree` and forward it as `routeTree`.",
    " *   2. Spread caller opts LAST so overrides win over shim defaults.",
    " *   3. Preserve the <TApiClient, TSession, TRouteTree> generic signature.",
    " *",
    " * Detecting native availability (upgrade off this shim):",
    " *   ls node_modules/everything-dev/dist/ui/router-client.d.mts",
    " * v2 releases of everything-dev publish that module.",
    " *",
    " * Exit path (once on a framework version that publishes ui/router-client):",
    " *   1. Delete this file.",
    ' *   2. Remove the "everything-dev/ui/router-client" entry from',
    " *      ui/tsconfig.json compilerOptions.paths.",
    " *   3. Run `pnpm run typecheck` — resolution must fall through to the",
    " *      framework module with no type errors.",
    " *",
    " * NOTE: the upgrade audit classifies router.tsx as authored-seam by its",
    " * import string, so re-running `bos upgrade` will never revisit this",
    " * shim — migration off it is manual by design.",
    " */",
    "",
    'import { createRouter as createTanStackRouter } from "@tanstack/react-router";',
    'import type { CreateRouterOptions } from "@tanstack/react-router";',
    "",
    "export function createCoreRouter<TApiClient, TSession, TRouteTree extends object>(",
    '  opts: Omit<CreateRouterOptions<TApiClient, TSession>, "routeTree"> & {',
    "    defaultRouteTree?: TRouteTree;",
    "  },",
    ") {",
    "  return createTanStackRouter({",
    "    ...opts,",
    "    ...(opts.defaultRouteTree ? { routeTree: opts.defaultRouteTree } : {}),",
    "  });",
    "}",
    "",
  ].join("\n");

const renderTsconfigPathMapping = (existing: string): string => {
  const parsed = JSON.parse(existing);
  const paths = parsed.compilerOptions?.paths ?? {};
  if (paths["everything-dev/ui/router-client"]) return existing;
  paths["everything-dev/ui/router-client"] = ["./src/router-client"];
  parsed.compilerOptions.paths = paths;
  return `${JSON.stringify(parsed, null, 2)}\n`;
};

export const migrateUiSeam = (
  projectDir: string,
  dryRun: boolean,
  options?: { readonly shim?: boolean },
): Effect.Effect<StepResult, Error> =>
  Effect.gen(function* () {
    const exists = yield* fileExists(projectDir, ROUTER_PATH);
    if (!exists) {
      return {
        writes: [],
        deletes: [],
        notes: ["ui/src/router.tsx absent — nothing to migrate"],
      };
    }

    const source = yield* readText(projectDir, ROUTER_PATH);
    const seam = detectRouterSeam(source);
    if (seam === "authored-seam") {
      return { writes: [], deletes: [], notes: ["router.tsx already on the authored seam"] };
    }
    if (seam === "unknown") {
      return {
        writes: [],
        deletes: [],
        notes: [
          "router.tsx is not the known monolithic factory — left untouched, inspect manually",
        ],
      };
    }

    const queryClientFn = extractCreateQueryClient(source);
    const next = renderAuthoredRouter(queryClientFn);
    if (!dryRun) {
      yield* writeText(projectDir, ROUTER_PATH, next);
    }

    const withShim = options?.shim ?? false;

    let shimWritten = false;
    let tsconfigWritten = false;
    const notes: string[] = [];

    if (withShim) {
      const shimExists = yield* fileExists(projectDir, ROUTER_CLIENT_PATH);
      if (!shimExists) {
        if (!dryRun) {
          yield* writeText(projectDir, ROUTER_CLIENT_PATH, renderRouterClientShim());
        }
        shimWritten = true;
      }

      const tsconfigExists = yield* fileExists(projectDir, TSCONFIG_PATH);
      if (tsconfigExists) {
        const tsconfigSource = yield* readText(projectDir, TSCONFIG_PATH);
        const nextTsconfig = renderTsconfigPathMapping(tsconfigSource);
        if (nextTsconfig !== tsconfigSource && !dryRun) {
          yield* writeText(projectDir, TSCONFIG_PATH, nextTsconfig);
          tsconfigWritten = true;
        }
      }
    } else {
      notes.push(
        "router-client shim NOT scaffolded (opt in with `bos upgrade --from v1 --ui-seam-shim`) — the authored router imports everything-dev/ui/router-client, which must be published by the framework release this app lands on; if typecheck fails to resolve it, re-run with the flag",
      );
    }

    const allWrites = [ROUTER_PATH];
    if (shimWritten) allWrites.push(ROUTER_CLIENT_PATH);
    if (tsconfigWritten) allWrites.push(TSCONFIG_PATH);

    return {
      writes: allWrites,
      deletes: [],
      notes: [
        "router factory migrated to the createCoreRouter authored seam (ADR 0023) — the composed manifest tree now wins over the bundled core-only tree",
        ...(queryClientFn
          ? []
          : [
              "no createQueryClient found in the old factory — the core default query timings apply",
            ]),
        ...customComponentNotes(source),
        ...notes,
      ],
    };
  });
