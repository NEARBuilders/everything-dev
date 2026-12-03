import { describe, expect, it } from "vitest";
import { facadeChunkUrlsOf } from "../../src/services/ui-compose";

const manifestFixture = {
  metaData: { name: "ui", publicPath: "/" },
  exposes: [
    {
      id: "a1",
      name: "Hydrate",
      assets: { js: { sync: ["static/js/async/__federation_expose_Hydrate.1e5a.js"] } },
    },
    {
      id: "b2",
      name: "components",
      assets: {
        js: {
          sync: [
            "static/js/async/__federation_expose_components.4dd5.js",
            "static/js/async/src_components_expose_ts.9850.js",
            "static/js/async/src_components_expose_ts.9850.js",
          ],
          async: [
            "static/js/async/vendors-node_modules_better-auth.js",
            "static/js/async/vendors-node_modules_tanstack_devtools.js",
          ],
        },
      },
    },
  ],
};

describe("facadeChunkUrlsOf", () => {
  it("collects only the components expose's static sync chunks, deduped, base-joined", () => {
    const urls = facadeChunkUrlsOf(manifestFixture, "https://ui.example/app/");
    expect(urls).toEqual([
      "https://ui.example/app/static/js/async/__federation_expose_components.4dd5.js",
      "https://ui.example/app/static/js/async/src_components_expose_ts.9850.js",
    ]);
  });

  it("matches exposes regardless of the ./ prefix", () => {
    const doc = {
      exposes: [
        {
          name: "./components",
          assets: { js: { sync: ["static/js/async/x.js"] } },
        },
      ],
    };
    expect(facadeChunkUrlsOf(doc, "/")).toEqual(["/static/js/async/x.js"]);
  });

  it("keeps absolute chunk URLs as-is", () => {
    const doc = {
      exposes: [
        {
          name: "components",
          assets: { js: { sync: ["https://cdn.example/x.js"] } },
        },
      ],
    };
    expect(facadeChunkUrlsOf(doc, "https://ui.example/")).toEqual(["https://cdn.example/x.js"]);
  });

  it("yields nothing for absent, malformed, or expose-less manifests", () => {
    expect(facadeChunkUrlsOf(undefined, "/")).toEqual([]);
    expect(facadeChunkUrlsOf({}, "/")).toEqual([]);
    expect(facadeChunkUrlsOf({ exposes: "nope" }, "/")).toEqual([]);
    expect(facadeChunkUrlsOf({ exposes: [{ name: "Hydrate" }] }, "/")).toEqual([]);
  });
});
