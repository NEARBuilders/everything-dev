import { expect, test } from "@playwright/test";

test.describe("ui facade", () => {
  test("the docs index is server-rendered with the remote search row's markup", async ({
    request,
  }) => {
    const response = await request.get("/docs");
    expect(response.status()).toBe(200);
    const html = await response.text();

    expect(html, "page must be server-rendered").toContain("data-everything-ssr");
    expect(html, "the docs search row must be server-rendered").toContain("docs.search");
    expect(html, "the @/ui InputGroup must render real markup server-side").toContain(
      'data-slot="input-group"',
    );
  });

  test("the SSR document preloads the components expose's static chunks", async ({ request }) => {
    const response = await request.get("/docs");
    const html = await response.text();

    const configMatch = html.match(/window\.__RUNTIME_CONFIG__=(\{.*?\});\s*function __hydrate/s);
    expect(configMatch, "runtime config must be embedded for hydration").toBeTruthy();
    const config = JSON.parse(configMatch![1]) as {
      ui?: { compose?: { remotes?: Array<{ key: string; preload?: string[] }> } };
    };
    const core = config.ui?.compose?.remotes?.find((remote) => remote.key === "ui");
    expect(core, "compose payload must include the core ui remote").toBeTruthy();
    expect(
      core?.preload?.length ?? 0,
      "the core remote must carry facade preload chunk URLs resolved from its mf-manifest",
    ).toBeGreaterThan(0);
    for (const href of core?.preload ?? []) {
      expect(href).toMatch(/\.js$/);
    }
  });

  test("the expose is fetched once per session and reused across navigations", async ({ page }) => {
    const exposeRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("__federation_expose_components")) {
        exposeRequests.push(request.url());
      }
    });

    await page.goto("/docs", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("docs.search")).toBeVisible();
    expect(exposeRequests.length, "the facade fetch starts on the facade page").toBeGreaterThan(0);

    await page.goto("/about", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("about.open-skill-link")).toBeVisible();

    await page.goBack({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("docs.search")).toBeVisible();

    expect(
      new Set(exposeRequests).size,
      "one expose chunk URL per session — the coarse one-request load, browser/module-cached across routes (cache revalidations may repeat the request event)",
    ).toBe(1);
  });
});
