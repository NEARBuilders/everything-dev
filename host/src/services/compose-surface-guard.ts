import type { BosConfig, RuntimeConfig } from "everything-dev/types";

interface PointerUiSurface {
  slot: string;
  production: string;
}

export function declaredUiSurfaces(pointer: BosConfig): PointerUiSurface[] {
  const surfaces: PointerUiSurface[] = [];
  const app = pointer.app as
    | {
        ui?: { production?: unknown };
        auth?: { ui?: { production?: unknown } };
      }
    | undefined;
  if (typeof app?.ui?.production === "string" && app.ui.production) {
    surfaces.push({ slot: "app.ui", production: app.ui.production });
  }
  if (typeof app?.auth?.ui?.production === "string" && app.auth.ui.production) {
    surfaces.push({ slot: "app.auth.ui", production: app.auth.ui.production });
  }
  const plugins = (pointer.plugins ?? {}) as Record<string, { ui?: { production?: unknown } }>;
  for (const [key, plugin] of Object.entries(plugins)) {
    if (typeof plugin?.ui?.production === "string" && plugin.ui.production) {
      surfaces.push({ slot: `plugins.${key}.ui`, production: plugin.ui.production });
    }
  }
  return surfaces;
}

export function composeSurfaceLosses(pointer: BosConfig, derived: RuntimeConfig): string[] {
  const losses: string[] = [];
  for (const surface of declaredUiSurfaces(pointer)) {
    const resolvedUrl = resolvedUiUrl(derived, surface.slot);
    if (!resolvedUrl) {
      losses.push(
        `${surface.slot} resolved without a url (declared ${surface.production}) — its routes would silently vanish from the composition`,
      );
    }
  }
  return losses;
}

function resolvedUiUrl(derived: RuntimeConfig, slot: string): string | undefined {
  switch (slot) {
    case "app.ui":
      return derived.ui?.url;
    case "app.auth.ui":
      return derived.auth?.ui?.url;
    default: {
      const key = slot.replace(/^plugins\./, "").replace(/\.ui$/, "");
      return derived.plugins?.[key]?.ui?.url;
    }
  }
}
