import { expect, test } from "@playwright/test";
import { collectErrors, expectNoHydrationFailure, waitForApp } from "../helpers/page-ready";
import { injectCookies } from "../helpers/seeded";

test.describe("Host surface", () => {
  let pageErrors: string[];

  test.beforeEach(async ({ page }) => {
    pageErrors = collectErrors(page);
  });

  test("public routes render exactly one host surface, header, and runtime control", async ({
    page,
  }) => {
    for (const path of ["/", "/about", "/docs"]) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await waitForApp(page);

      await expect(page.locator("[data-host-surface]")).toHaveCount(1);
      await expect(page.getByTestId("runtime-control")).toHaveCount(1);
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
    await expect(page.getByTestId("runtime-control")).toHaveCount(1);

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

  test("the control opens by click and keyboard, closes on escape, and restores focus", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    const trigger = page.getByTestId("runtime-control");

    await trigger.click();
    const panel = page.getByTestId("runtime-control-panel");
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("runtime-control-path")).toHaveText("/");
    await expect(page.getByTestId("runtime-control-owner")).toHaveText("core ui");

    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();

    await trigger.press("Enter");
    await expect(panel).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();

    expectNoHydrationFailure(pageErrors);
  });

  test("the control opens a bottom sheet on mobile and closes on escape", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    const trigger = page.getByTestId("runtime-control");
    await trigger.click();

    const sheet = page.locator('[data-slot="sheet-content"]');
    await expect(sheet).toBeVisible();
    await expect(page.getByTestId("runtime-control-panel")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(trigger).toBeFocused();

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
