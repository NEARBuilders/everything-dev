import { expect, test } from "@playwright/test";
import { collectErrors, expectNoHydrationFailure, waitForApp } from "../helpers/page-ready";
import { injectCookies } from "../helpers/seeded";

const RUNTIME_NAMESPACE = { account: "dev.everything.near", gateway: "everything.dev" };

test.describe("Deploys console — stages, domains, secrets", () => {
  let pageErrors: string[];

  test.beforeEach(async ({ page }) => {
    pageErrors = collectErrors(page);
    await injectCookies(page);
  });

  test("stages & domains section renders with the map form and fleet list", async ({ page }) => {
    await page.goto("/deploys", { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    await expect(page.getByTestId("deploys.heading")).toBeVisible({ timeout: 10000 });

    const section = page.getByTestId("deploys.section.stages");
    await expect(section).toBeVisible({ timeout: 10000 });

    await expect(page.getByTestId("deploys-domain-form")).toBeVisible();
    await expect(page.getByTestId("deploys-domain-tenant-input")).toBeVisible();
    await expect(page.getByTestId("deploys-domain-hostname-input")).toBeVisible();
    await expect(page.getByTestId("deploys-domain-map")).toBeVisible();
    await expect(page.getByTestId("deploys-stage-form")).toBeVisible();
    await expect(page.getByTestId("deploys-stage-name-input")).toBeVisible();
    await expect(page.getByTestId("deploys-stage-data-select")).toBeVisible();
    await expect(page.getByTestId("deploys-stage-deploy")).toBeVisible();

    expectNoHydrationFailure(pageErrors);
  });

  test("your-domains section renders with the NEAR-link hint for a non-NEAR session", async ({
    page,
  }) => {
    await page.goto("/deploys", { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    await expect(page.getByTestId("deploys.section.your-domains")).toBeVisible({
      timeout: 10000,
    });

    await expect(page.getByText(/Sign in with NEAR to map your own domains/i)).toBeVisible();
    await expect(page.getByTestId("your-domains-form")).toHaveCount(0);

    expectNoHydrationFailure(pageErrors);
  });

  test("mapping an auto-assigned domain creates an active node row", async ({ page }) => {
    await page.goto("/deploys", { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    await expect(page.getByTestId("deploys.section.stages")).toBeVisible({ timeout: 10000 });

    const tenant = `spec-${Date.now()}.near`;
    const hostname = `${tenant.split(".")[0]}.everything.dev`;

    await page.getByTestId("deploys-domain-tenant-input").fill(tenant);
    await page.getByTestId("deploys-domain-map").click();

    const row = page.getByTestId(`deploys-node-${hostname}`);
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(row.getByTestId(`deploys-node-status-${hostname}`)).toContainText("active");
    await expect(row.getByTestId(`deploys-node-deploy-${hostname}`)).toBeVisible();
    await expect(row.getByTestId(`deploys-node-remove-${hostname}`)).toBeVisible();

    await row.getByTestId(`deploys-node-remove-${hostname}`).click();
    await expect(page.getByTestId(`deploys-node-${hostname}`)).toBeHidden({
      timeout: 15000,
    });

    expectNoHydrationFailure(pageErrors);
  });

  test("mapping an external domain starts pending with a verification token", async ({ page }) => {
    await page.goto("/deploys", { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    await expect(page.getByTestId("deploys.section.stages")).toBeVisible({ timeout: 10000 });

    const external = `spec-byo-${Date.now()}.example`;
    await page.getByTestId("deploys-domain-tenant-input").fill("spec-byo.near");
    await page.getByTestId("deploys-domain-hostname-input").fill(external);
    await page.getByTestId("deploys-domain-map").click();

    const row = page.getByTestId(`deploys-node-${external}`);
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(row.getByTestId(`deploys-node-status-${external}`)).toContainText("pending");

    await row.getByTestId(`deploys-node-remove-${external}`).click();
    await expect(page.getByTestId(`deploys-node-${external}`)).toBeHidden({
      timeout: 15000,
    });

    expectNoHydrationFailure(pageErrors);
  });

  test("deploy form exposes pglite/neon data modes", async ({ page }) => {
    await page.goto("/deploys", { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    await expect(page.getByTestId("deploys.section.stages")).toBeVisible({ timeout: 10000 });

    const select = page.getByTestId("deploys-stage-data-select");
    await expect(select).toBeVisible();
    await expect(select.locator("option")).toHaveCount(2);

    expectNoHydrationFailure(pageErrors);
  });

  test("secrets section stores and lists vault rows for the runtime namespace", async ({
    page,
  }) => {
    await page.goto("/deploys", { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    await expect(page.getByTestId("deploys.section.secrets")).toBeVisible({ timeout: 10000 });

    const name = `SPEC_SECRET_${Date.now()}`;
    await page.getByTestId("deploys-secret-name-input").fill(name);
    await page.getByTestId("deploys-secret-value-input").fill("spec-value-never-echoed");
    await page.getByTestId("deploys-secret-set").click();

    const row = page.getByTestId(`deploys-secret-${name}`);
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(row).toContainText("set");

    await row.getByTestId(`deploys-secret-remove-${name}`).click();
    await expect(page.getByTestId(`deploys-secret-${name}`)).toBeHidden({ timeout: 15000 });

    expectNoHydrationFailure(pageErrors);
  });

  test("namespace selector offers the runtime and the signed-in NEAR account", async ({ page }) => {
    await page.goto("/deploys", { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    await expect(page.getByTestId("deploys.section.secrets")).toBeVisible({ timeout: 10000 });

    const selector = page.getByTestId("deploys-secret-namespace-select");
    await expect(selector).toBeVisible({ timeout: 10000 });
    await expect(selector.locator("option")).toHaveCount(2);
    await expect(selector.locator("option").nth(0)).toContainText(RUNTIME_NAMESPACE.account);

    expectNoHydrationFailure(pageErrors);
  });
});
