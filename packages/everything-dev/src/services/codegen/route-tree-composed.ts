import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ComposedRoute } from "./runtime-map";

/**
 * KEEP: Widens the core ui's route tree TYPES with the composed plugin paths, so
 * literal `to` paths type-check against the tree that actually serves
 * (#346). Contract and limits: docs/agents/runtime-map.md, ADR 0067.
 */
const BEGIN_MARKER = "/* ==== composed-plugin-route widening: BEGIN ====";
const END_MARKER = "// ==== composed-plugin-route widening: END ====";
const LINE_MARKER = "// composed";

interface ComposedNode {
  varName: string;
  body: string;
  /** KEEP: full-path key for FileRoutesByFullPath/fullPaths (null for pathless layouts) */
  fullPath: string | null;
  /** KEEP: to-key for FileRoutesByTo/to (trailing slashes stripped, core convention) */
  to: string | null;
  idKey: string;
}

export interface RouteTreeWideningResult {
  path: string;
  paths: number;
  nodes: number;
  notes: string[];
}

function pascal(value: string): string {
  return value
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join("");
}

function mountVarName(mount: string): string {
  return `${pascal(mount)}Route`;
}

function stripPrevious(source: string): string {
  const begin = source.indexOf(BEGIN_MARKER);
  const end = source.indexOf(END_MARKER);
  if (begin !== -1 && end !== -1) {
    source = source.slice(0, begin) + source.slice(end + END_MARKER.length);
  }
  return source
    .split("\n")
    .filter((line) => !line.endsWith(LINE_MARKER))
    .join("\n");
}

/** KEEP: Insert `lines` before an interface's closing brace, comma-terminating
 * the previous member. Unrecognized layout → null, never a silent skip. */
function insertInterfaceMembers(
  source: string,
  interfaceName: string,
  lines: string[],
): string | null {
  if (lines.length === 0) return source;
  const header = `export interface ${interfaceName} {`;
  const start = source.indexOf(header);
  if (start === -1) return null;
  const bodyStart = start + header.length;
  const end = source.indexOf("\n}", bodyStart);
  if (end === -1) return null;
  const before = source.slice(0, end);
  const after = source.slice(end);
  const bodyEnd = before.replace(/\s+$/, "");
  const needsComma = !bodyEnd.endsWith(",");
  return `${bodyEnd}${needsComma ? "," : ""}\n${lines.join("\n")}${after}`;
}

/** KEEP: Insert union lines after the anchor line; stripping must restore the
 * byte-identical original (bare re-runs stay idempotent). No anchor → null. */
function insertUnionLines(source: string, anchor: string, lines: string[]): string | null {
  if (lines.length === 0) return source;
  const at = source.indexOf(anchor);
  if (at === -1) return null;
  const lineEnd = source.indexOf("\n", at);
  if (lineEnd === -1) return null;
  return `${source.slice(0, lineEnd)}\n${lines.join("\n")}${source.slice(lineEnd)}`;
}

export function widenRouteTreeWithComposedRoutes(
  uiLocalPath: string,
  routes: ComposedRoute[],
  opts?: { strict?: boolean },
): RouteTreeWideningResult | null {
  const treePath = join(uiLocalPath, "src", "routeTree.gen.ts");
  const notes: string[] = [];
  if (!existsSync(treePath)) {
    notes.push("routeTree.gen.ts not generated yet — run the ui build or `bos dev` first");
    if (opts?.strict) throw new Error(`route-tree widening: ${notes[0]}`);
    return { path: treePath, paths: 0, nodes: 0, notes };
  }
  const source = stripPrevious(readFileSync(treePath, "utf8"));

  // KEEP: mount declarations are not routes: children parent onto the mount's tree
  // variable (the core's, or the declaring plugin's own mount)
  const pathRoutes = routes.filter(
    (route): route is ComposedRoute & { path: string } =>
      route.path !== null && !(route.type === "layout" && !route.parentId),
  );

  const mountVars = new Set<string>();
  for (const route of pathRoutes) {
    mountVars.add(mountVarName(route.mount));
  }
  const missingMountVars = [...mountVars].filter(
    (varName) => !new RegExp(`const ${varName} =`).test(source),
  );
  if (missingMountVars.length > 0) {
    const detail = `mount route variables missing from routeTree.gen.ts: ${missingMountVars.join(", ")}`;
    if (opts?.strict) throw new Error(`route-tree widening: ${detail}`);
    notes.push(detail);
    return { path: treePath, paths: 0, nodes: 0, notes };
  }

  const nodes: ComposedNode[] = [];
  const usedVarNames = new Set<string>();
  const seenFullPaths = new Set<string>();
  const uniqueVarName = (base: string): string => {
    let candidate = base;
    let suffix = 2;
    while (usedVarNames.has(candidate)) candidate = `${base}${suffix++}`;
    usedVarNames.add(candidate);
    return candidate;
  };
  for (const route of pathRoutes) {
    // KEEP: a plugin route and its index share a full path (`/settings`) — one
    // typed node per full path; the interface keys must stay unique
    if (seenFullPaths.has(route.fullPath)) continue;
    seenFullPaths.add(route.fullPath);
    // KEEP: flat node under the mount — the node's path is the segment chain from
    // the mount, matching the runtime route's fullPath; index-style paths
    // keep the core file's trailing-slash convention (`/things/` in
    // fullPaths, `/things` as the to-key)
    const isIndex = route.type === "index";
    const isIndexish = isIndex || route.path.endsWith("/");
    const nodePath =
      isIndexish && !route.fullPath.endsWith("/") ? `${route.fullPath}/` : route.fullPath;
    const varName = uniqueVarName(`Composed${pascal(route.owner)}${pascal(route.fullPath)}Route`);
    nodes.push({
      varName,
      body: [
        `const ${varName} = composedCreateRoute({`,
        `  id: ${JSON.stringify(nodePath)},`,
        `  path: ${JSON.stringify(nodePath)},`,
        `  getParentRoute: () => ${mountVarName(route.mount)},`,
        `  validateSearch: composedValidateSearch,`,
        `});`,
      ].join("\n"),
      fullPath: nodePath,
      to: route.fullPath === "/" ? "/" : route.fullPath.replace(/\/+$/, "") || "/",
      idKey: nodePath,
    });
  }

  if (nodes.length === 0) {
    return { path: treePath, paths: 0, nodes: 0, notes };
  }

  let patched = source;

  const byFullPath = nodes.filter((node) => node.fullPath !== null);
  const byTo = nodes.filter((node) => node.to !== null);
  const missingAnchors: string[] = [];
  const apply = (anchor: string, next: string | null): void => {
    if (next === null) missingAnchors.push(anchor);
    else patched = next;
  };
  apply(
    "FileRoutesByFullPath",
    insertInterfaceMembers(
      patched,
      "FileRoutesByFullPath",
      byFullPath.map(
        (node) => `  ${JSON.stringify(node.fullPath)}: typeof ${node.varName}, ${LINE_MARKER}`,
      ),
    ),
  );
  apply(
    "FileRoutesByTo",
    insertInterfaceMembers(
      patched,
      "FileRoutesByTo",
      byTo.map((node) => `  ${JSON.stringify(node.to)}: typeof ${node.varName}, ${LINE_MARKER}`),
    ),
  );
  apply(
    "FileRoutesById",
    insertInterfaceMembers(
      patched,
      "FileRoutesById",
      nodes.map(
        (node) => `  ${JSON.stringify(node.idKey)}: typeof ${node.varName}, ${LINE_MARKER}`,
      ),
    ),
  );
  apply(
    "fullPaths union",
    insertUnionLines(
      patched,
      "\n  fileRoutesByTo: FileRoutesByTo",
      byFullPath.map((node) => `    | ${JSON.stringify(node.fullPath)} ${LINE_MARKER}`),
    ),
  );
  apply(
    "to union",
    insertUnionLines(
      patched,
      "\n  id:\n",
      byTo.map((node) => `    | ${JSON.stringify(node.to)} ${LINE_MARKER}`),
    ),
  );
  apply(
    "fileRoutesById union",
    insertUnionLines(
      patched,
      "\n  fileRoutesById: FileRoutesById",
      nodes.map((node) => `    | ${JSON.stringify(node.idKey)} ${LINE_MARKER}`),
    ),
  );
  if (missingAnchors.length > 0) {
    const detail = `routeTree.gen.ts layout not recognized — missing ${missingAnchors.join(", ")}; update the anchors in route-tree-composed.ts`;
    if (opts?.strict) throw new Error(`route-tree widening: ${detail}`);
    notes.push(detail);
    return { path: treePath, paths: 0, nodes: 0, notes };
  }

  const block = [
    BEGIN_MARKER,
    " * KEEP: Composed plugin routes — appended by `bos types gen` (ADR 0067, #346).",
    " * The composed runtime tree (constructTree) serves these paths; this widening",
    " * keeps the app's route TYPES describing the tree that actually serves, so",
    " * literal `to` paths type-check natively. The nodes below exist for typing",
    " * only — they are NOT wired into the route tree value, so the core-only",
    " * fallback keeps its documented 404-on-plugin-path behavior. Search schemas",
    " * are not in manifests (#345): nodes carry a loose record schema. The paths",
    " * are valid only while the owning plugin ui is composed in.",
    " */",
    `import { createRoute as composedCreateRoute } from "@tanstack/react-router";`,
    ``,
    `const composedValidateSearch = (`,
    `  search: Record<string, unknown>,`,
    `): Record<string, string> =>`,
    `  Object.fromEntries(Object.entries(search).map(([key, value]) => [key, String(value)]));`,
    ``,
    ...nodes.map((node) => node.body),
    END_MARKER,
  ].join("\n");

  patched = `${patched.replace(/\n+$/, "\n")}\n${block}\n`;

  if (patched !== source) writeFileSync(treePath, patched);

  return {
    path: treePath,
    paths: byFullPath.length,
    nodes: nodes.length,
    notes,
  };
}
