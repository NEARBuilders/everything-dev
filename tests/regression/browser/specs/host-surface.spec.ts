import { expect, test } from "@playwright/test";
import { collectErrors, expectNoHydrationFailure, waitForApp } from "../helpers/page-ready";
import { injectCookies } from "../helpers/seeded";

test.describe("Host surface", () => {
  let pageErrors: string[];

  test.beforeEach(async ({ page }) => {
    pageErrors = collectErrors(page);
  });

  test("public routes render exactly one host surface, header, and window sphere", async ({
    page,
  }) => {
    for (const path of ["/", "/about", "/docs"]) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await waitForApp(page);

      await expect(page.locator("[data-host-surface]")).toHaveCount(1);
      await expect(page.getByTestId("host-surface.sphere")).toHaveCount(1);
      await expect(page.getByTestId("host-surface.toolbar")).toHaveCount(1);
      await expect(page.getByTestId("public-header")).toHaveCount(1);
      await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(0);

      expectNoHydrationFailure(pageErrors);
    }
  });

  test("signed-in docs shows one docs sidebar and no global app sidebar", async ({ page }) => {
    await injectCookies(page);
    await page.goto("/docs", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    await expect(page.getByTestId("docs.sidebar")).toHaveCount(1);
    await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(0);
    await expect(page.getByTestId("app-shell-main")).toHaveCount(0);
    await expect(page.getByTestId("public-header")).toHaveCount(1);
    await expect(page.getByTestId("host-surface.sphere")).toHaveCount(1);

    expectNoHydrationFailure(pageErrors);
  });

  for (const width of [390, 768, 1024, 1280]) {
    test(`no horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });

      for (const path of ["/", "/docs"]) {
        await page.goto(path, { waitUntil: "domcontentloaded" });
        await waitForApp(page);

        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${path} overflows horizontally at ${width}px`).toBeLessThanOrEqual(1);
      }

      expectNoHydrationFailure(pageErrors);
    });
  }

  test("the sphere opens the menu, inspect swaps the view, escape restores it and focus", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    const sphere = page.getByTestId("host-surface.sphere");

    await sphere.click();
    const menu = page.getByTestId("host-surface.menu");
    await expect(menu).toBeVisible();

    await page.getByTestId("host-surface.inspect-item").click();
    const panel = page.getByTestId("inspect.panel");
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("inspect.summary.path")).toHaveText("/");
    await expect(page.getByTestId("inspect.summary.owner")).toHaveText("core ui");

    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(sphere).toBeFocused();

    await sphere.click();
    await expect(menu).toBeVisible();
    await sphere.click();
    await expect(menu).toBeHidden();

    expectNoHydrationFailure(pageErrors);
  });

  test("the inspector opens over the window on mobile and closes on escape", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    const sphere = page.getByTestId("host-surface.sphere");
    await sphere.click();
    await page.getByTestId("host-surface.inspect-item").click();

    const panel = page.getByTestId("inspect.panel");
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("inspect.summary")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(sphere).toBeFocused();

    expectNoHydrationFailure(pageErrors);
  });

  test("inspect opens over a plugin route — the owner is the docs plugin, and escape returns", async ({
    page,
  }) => {
    await page.goto("/docs", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    const sphere = page.getByTestId("host-surface.sphere");
    await sphere.click();
    await page.getByTestId("host-surface.inspect-item").click();
    const panel = page.getByTestId("inspect.panel");
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("inspect.summary.path")).toHaveText("/docs");
    await expect(page.getByTestId("inspect.summary.owner")).toHaveText("docs (public) — /docs");

    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(sphere).toBeFocused();

    expectNoHydrationFailure(pageErrors);
  });

  test("forward navigation resets scroll and back navigation restores it", async ({ page }) => {
    await page.goto("/docs", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    await page.getByTestId("docs.list").getByTestId("docs.item").first().click();
    await expect(page.getByTestId("docs.reader-title")).toBeVisible({ timeout: 15000 });

    await page.evaluate(() => window.scrollTo({ top: 800, behavior: "instant" }));
    await expect
      .poll(() => page.evaluate(() => window.scrollY), { timeout: 10000 })
      .toBeGreaterThan(400);

    await page.getByTestId("docs.next").click();
    await expect(page.getByTestId("docs.reader-title")).toBeVisible({ timeout: 15000 });
    await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 10000 }).toBe(0);

    await page.goBack();
    await expect(page.getByTestId("docs.reader-title")).toBeVisible({ timeout: 15000 });
    await expect
      .poll(() => page.evaluate(() => window.scrollY), { timeout: 10000 })
      .toBeGreaterThan(400);

    expectNoHydrationFailure(pageErrors);
  });

  test("deep-linked heading anchors land below the sticky header", async ({ page }) => {
    await page.goto("/docs/plugins/docs-plugin", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    const href = await page.getByTestId("docs.heading-anchor").first().getAttribute("href");
    expect(href).toMatch(/^#/);

    await page.goto("/about", { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    await page.goto(`/docs/plugins/docs-plugin${href}`, { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    const headingId = (href ?? "").slice(1);
    await expect
      .poll(
        async () =>
          page.evaluate(
            (id) => document.getElementById(id)?.getBoundingClientRect().top ?? -1,
            headingId,
          ),
        { timeout: 15000 },
      )
      .toBeLessThan(200);
    const settledTop = await page.evaluate(
      (id) => document.getElementById(id)?.getBoundingClientRect().top ?? -1,
      headingId,
    );
    expect(settledTop).toBeGreaterThan(64);

    expectNoHydrationFailure(pageErrors);
  });
});
