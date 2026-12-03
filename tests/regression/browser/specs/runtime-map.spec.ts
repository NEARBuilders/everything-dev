import { expect, test } from "@playwright/test";
import { collectErrors, expectNoHydrationFailure, waitForApp } from "../helpers/page-ready";
import { injectCookies } from "../helpers/seeded";

test.describe("Runtime map", () => {
  let pageErrors: string[];

  test.beforeEach(async ({ page }) => {
    pageErrors = collectErrors(page);
  });

  test("the console renders live generation, parity, and remote rows", async ({ page }) => {
    await injectCookies(page);
    await page.goto("/runtime-map", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    await expect(page.getByTestId("runtime-map.generation")).toBeVisible();
    await expect(page.getByTestId("runtime-map.parity")).toBeVisible();
    await expect(page.getByTestId("runtime-map.remote-row.ui")).toBeVisible();

    expectNoHydrationFailure(pageErrors);
  });

  test("the route is the plugin's own — the sidebar merges its nav item", async ({ page }) => {
    await injectCookies(page);
    await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    await expect(page.getByTestId("sidebar-nav-runtime-map")).toHaveCount(1);

    expectNoHydrationFailure(pageErrors);
  });
});
