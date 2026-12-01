/**
 * The emitted CSS layer convention (#1118 item 3): the layer-order preamble
 * and the `layer(plugins.<id>)` utilities wrapping are injected at compile
 * time from the plugin id, never hand-copied. The transform runs before
 * Tailwind and normalizes every sheet the ui build compiles — root-level
 * layer-order statements are replaced with the canonical one, and a
 * consumer's bare tailwind utilities import gets the plugin's layer
 * wrapping — so authored drift cannot survive a build (#1135: plugin
 * utilities must sort after core utilities, and neither sheet may stomp the
 * other's display).
 */

/** The canonical layer order — every sheet the ui build compiles agrees on it. */
export const CSS_LAYER_ORDER = "properties, theme, base, components, plugins, utilities";

const LAYER_STATEMENT = `@layer ${CSS_LAYER_ORDER};`;

const BARE_UTILITIES_IMPORT = /^["']tailwindcss\/utilities["']/;

/**
 * A module anchors the sheet cascade only when its root imports tailwind
 * itself — the `tailwindcss` entry (core ui) or the bare
 * `tailwindcss/utilities` partial (plugin sheets). Vendor css modules never
 * anchor: injecting there would duplicate the statement into aggregated
 * vendor chunks.
 */
const CASCADE_ANCHOR_IMPORT = /^["']tailwindcss(\/utilities)?["']/;

/**
 * The slice of the PostCSS AST the transform needs — structural on purpose:
 * the real postcss `Root` satisfies it, and the narrow surface keeps the
 * dts build free of postcss type re-exports.
 */
interface SheetNode {
  type: string;
  name?: string;
  params?: string;
  nodes?: unknown[];
  remove(): void;
}

interface SheetRoot {
  nodes: SheetNode[];
  prepend(css: string): unknown;
}

/**
 * The PostCSS transform for one ui source. `pluginId` is the composition
 * key; undefined for the core ui (provider — it owns the `plugins` layer
 * itself, so its utilities import is never wrapped).
 */
export function cssLayersPlugin(pluginId?: string) {
  return {
    postcssPlugin: "css-layers",
    Once(root: SheetRoot) {
      const anchors = root.nodes.some(
        (node) =>
          node.type === "atrule" &&
          node.name === "import" &&
          typeof node.params === "string" &&
          CASCADE_ANCHOR_IMPORT.test(node.params),
      );
      if (!anchors) return;

      for (const node of root.nodes.filter(
        (candidate) =>
          candidate.type === "atrule" &&
          candidate.name === "layer" &&
          (candidate.nodes?.length ?? 0) === 0,
      )) {
        node.remove();
      }
      root.prepend(LAYER_STATEMENT);

      if (!pluginId) return;
      for (const node of root.nodes) {
        if (
          node.type === "atrule" &&
          node.name === "import" &&
          typeof node.params === "string" &&
          BARE_UTILITIES_IMPORT.test(node.params) &&
          !node.params.includes("layer(")
        ) {
          node.params = `${node.params} layer(plugins.${pluginId})`;
        }
      }
    },
  };
}
