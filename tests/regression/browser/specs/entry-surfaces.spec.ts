import { expect, test } from "@playwright/test";
import { collectErrors, expectNoHydrationFailure, waitForApp } from "../helpers/page-ready";

test.describe("Entry surfaces", () => {
  let pageErrors: string[];

  test.beforeEach(async ({ page }) => {
    pageErrors = collectErrors(page);
  });

  test("the landing renders the agent prompt, concept index, and customization cliffhanger", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    await expect(page.getByTestId("landing-agent-prompt")).toBeVisible();
    await expect(page.getByTestId("landing-copy-agent")).toBeVisible();
    await expect(page.getByTestId("landing-features")).toBeVisible();
    await expect(page.getByTestId("landing-steps")).toBeVisible();
    await expect(page.getByTestId("landing-customize")).toBeVisible();

    expectNoHydrationFailure(pageErrors);
  });

  test("the customization surface lists the three ways to change a runtime", async ({ page }) => {
    await page.goto("/customize", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    await expect(page.getByTestId("customize.heading")).toBeVisible();
    await expect(page.getByTestId("customize.change-page.copy")).toBeVisible();
    await expect(page.getByTestId("customize.swap-capability.copy")).toBeVisible();
    await expect(page.getByTestId("customize.tenant-variant.copy")).toBeVisible();

    expectNoHydrationFailure(pageErrors);
  });

  test("the connect surface shows the MCP endpoint, config, and auth handoff", async ({ page }) => {
    await page.goto("/connect", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    await expect(page.getByTestId("connect.heading")).toBeVisible();
    await expect(page.getByTestId("connect.endpoint")).toContainText("/api/mcp");
    await expect(page.getByTestId("connect.config")).toBeVisible();
    await expect(page.getByTestId("connect.auth-api-key")).toBeVisible();
    await expect(page.getByTestId("connect.bos-login")).toBeVisible();

    expectNoHydrationFailure(pageErrors);
  });

  test("the skill surface routes four tasks and keeps the raw skill link", async ({ page }) => {
    await page.goto("/skill", { waitUntil: "domcontentloaded" });
    await waitForApp(page);

    await expect(page.getByTestId("skill.copy")).toBeVisible();
    await expect(page.getByTestId("skill.task-explore")).toBeVisible();
    await expect(page.getByTestId("skill.task-change")).toBeVisible();
    await expect(page.getByTestId("skill.task-create")).toBeVisible();
    await expect(page.getByTestId("skill.task-publish")).toBeVisible();
    await expect(page.getByTestId("skill.raw-link")).toBeVisible();
    await expect(page.getByTestId("skill.family")).toBeVisible();

    expectNoHydrationFailure(pageErrors);
  });
});
