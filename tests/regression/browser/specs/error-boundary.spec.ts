import { expect, test } from "@playwright/test";
import { collectErrors, expectNoHydrationFailure, waitForApp } from "../helpers/page-ready";
import { injectCookies } from "../helpers/seeded";

test.describe("Error boundary", () => {
  let pageErrors: string[];

  test.beforeEach(async ({ page }) => {
    pageErrors = collectErrors(page);
  });

  test("UI survives injected 500 API responses without an uncaught error", async ({ page }) => {
    await injectCookies(page);
    void page.route("**/api/rpc/**", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ ok: false }),
      }),
    );
    await page.goto("/things", { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    await page.waitForTimeout(2500);

    await expect(page.locator("#root")).toBeAttached({ timeout: 15000 });

    expect(pageErrors, "an injected 500 must not produce an uncaught page error").toEqual([]);
    expectNoHydrationFailure(pageErrors);
  });
});
