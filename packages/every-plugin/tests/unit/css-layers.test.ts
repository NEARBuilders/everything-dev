import postcss from "postcss";
import { describe, expect, it } from "vitest";
import { CSS_LAYER_ORDER, cssLayersPlugin } from "../../src/build/ui/css-layers";

async function transform(css: string, pluginId?: string): Promise<string> {
  const result = await postcss([cssLayersPlugin(pluginId)]).process(css, { from: undefined });
  return result.css;
}

describe("cssLayersPlugin", () => {
  it("declares the canonical layer order", () => {
    expect(CSS_LAYER_ORDER).toBe("properties, theme, base, components, plugins, utilities");
  });

  it("prepends the canonical statement ahead of the sheet's imports", async () => {
    const css = await transform('@import "tailwindcss";\n\n@import "tw-animate-css";\n');
    expect(css).toBe(
      `@layer ${CSS_LAYER_ORDER};\n\n@import "tailwindcss";\n\n@import "tw-animate-css";\n`,
    );
  });

  it("replaces an authored layer-order statement — drift cannot survive", async () => {
    const css = await transform(
      '@layer properties, base, utilities;\n@import "tailwindcss/theme" theme(reference inline);\n@import "tailwindcss/utilities";\n',
      "auth",
    );
    expect(css).toContain(`@layer ${CSS_LAYER_ORDER};`);
    expect(css).not.toContain("@layer properties, base, utilities;");
    expect(css).toContain("layer(plugins.auth)");
  });

  it("leaves layer blocks alone — only statements are normalized", async () => {
    const css = await transform(
      '@layer properties, base, utilities;\n@layer base {\n  button {\n    margin: 0;\n  }\n}\n@import "tailwindcss";\n',
    );
    expect(css).toContain(`@layer ${CSS_LAYER_ORDER};`);
    expect(css).toContain("@layer base {\n  button {\n    margin: 0;\n  }\n}");
  });

  it("wraps the bare utilities import in the plugin's layer", async () => {
    const css = await transform('@import "tailwindcss/utilities";\n', "auth");
    expect(css).toContain('@import "tailwindcss/utilities" layer(plugins.auth);');
  });

  it("wraps single-quoted utilities imports too", async () => {
    const css = await transform("@import 'tailwindcss/utilities';\n", "docs");
    expect(css).toContain("@import 'tailwindcss/utilities' layer(plugins.docs);");
  });

  it("never wraps an already-layered utilities import", async () => {
    const css = await transform('@import "tailwindcss/utilities" layer(plugins.auth);\n', "auth");
    expect(css.match(/layer\(plugins\.auth\)/g)).toHaveLength(1);
  });

  it("the provider (core ui) is normalized but never wrapped", async () => {
    const css = await transform(
      '@layer properties, theme, base, components, plugins, utilities;\n@import "tailwindcss";\n',
    );
    expect(css).toContain(`@layer ${CSS_LAYER_ORDER};`);
    expect(css).not.toContain("layer(plugins.");
    expect(css).not.toContain("layer(plugins.auth)");
  });

  it("leaves unrelated imports and rules untouched", async () => {
    const css = await transform(
      '@import "tw-animate-css";\n@import "shadcn/tailwind.css";\n\n@custom-variant dark (&:is(.dark *));\n',
      "ai",
    );
    expect(css).toContain('@import "tw-animate-css";');
    expect(css).toContain('@import "shadcn/tailwind.css";');
    expect(css).toContain("@custom-variant dark (&:is(.dark *));");
    expect(css).not.toContain("layer(plugins.ai)");
  });

  it("vendor css modules never anchor the cascade — no statement injected", async () => {
    const vendor =
      "@theme inline {\n  --color-card: var(--card);\n}\n\n@keyframes accordion-down {\n  from {\n    height: 0;\n  }\n}\n";
    const css = await transform(vendor, "ai");
    expect(css).toBe(vendor);
  });
});
