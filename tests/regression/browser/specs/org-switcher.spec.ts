import { expect, test } from "@playwright/test";
import { collectErrors, expectNoHydrationFailure } from "../helpers/page-ready";
import { injectAdminCookies, loadAdminSeedData, verifyAuthenticated } from "../helpers/seeded";

// KEEP: the org switcher's home is the AppSidebar, which the HostSurface spike
// removes from signed-in routes until route-local layouts land (verdict 076).
// Re-enable when the orgs local layout restores the subject.
test.describe
  .skip("orgSwitcher", () => {
    let pageErrors: string[];

    test.beforeEach(async ({ page }) => {
      pageErrors = collectErrors(page);
      await injectAdminCookies(page);
    });

    test("renders seeded organizations in the switcher", async ({ page }) => {
      const { orgAName, orgBName } = loadAdminSeedData();

      await verifyAuthenticated(page);

      const orgSwitcher = page.getByTestId("org-switcher");
      await expect(orgSwitcher).toBeVisible({ timeout: 10000 });

      await orgSwitcher.click();

      await expect(page.getByRole("menuitem").filter({ hasText: orgAName })).toBeVisible({
        timeout: 5000,
      });
      await expect(page.getByRole("menuitem").filter({ hasText: orgBName })).toBeVisible({
        timeout: 5000,
      });

      expectNoHydrationFailure(pageErrors);
    });

    test("keeps the active organization and membership visible across repeated reloads", async ({
      page,
    }) => {
      const { orgAName, orgBName } = loadAdminSeedData();

      await verifyAuthenticated(page);

      const orgSwitcher = page.getByTestId("org-switcher");
      await expect(orgSwitcher).toBeVisible({ timeout: 10000 });
      const activeLabel = (await orgSwitcher.textContent()) ?? "";

      for (let reload = 0; reload < 3; reload++) {
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle");

        await expect(orgSwitcher).toBeVisible({ timeout: 10000 });
        const label = ((await orgSwitcher.textContent()) ?? "").trim();
        expect(label, `reload ${reload + 1}: the active org must stay visible`).toBe(
          activeLabel.trim(),
        );
        expect(label.length, "the switcher must not fall back to an empty label").toBeGreaterThan(
          0,
        );

        await orgSwitcher.click();
        await expect(page.getByRole("menuitem").filter({ hasText: orgAName })).toBeVisible({
          timeout: 5000,
        });
        await expect(page.getByRole("menuitem").filter({ hasText: orgBName })).toBeVisible({
          timeout: 5000,
        });
        await page.keyboard.press("Escape");
      }

      expectNoHydrationFailure(pageErrors);
    });

    test("shows a retryable failure instead of an empty organization list", async ({ page }) => {
      const { orgAName, orgBName } = loadAdminSeedData();

      await page.route("**/api/rpc/auth/listOrganizations**", (route) => route.abort("failed"));

      await verifyAuthenticated(page);

      const orgSwitcher = page.getByTestId("org-switcher");
      await expect(orgSwitcher).toBeVisible({ timeout: 10000 });
      await orgSwitcher.click();

      const retry = page.getByTestId("org-switcher-retry");
      await expect(retry).toBeVisible({ timeout: 5000 });

      const emptyState = page.getByRole("menuitem").filter({ hasText: "No organizations yet" });
      await expect(emptyState).toHaveCount(0);

      await page.unroute("**/api/rpc/auth/listOrganizations**");
      await retry.click();

      await expect(page.getByRole("menuitem").filter({ hasText: orgAName })).toBeVisible({
        timeout: 10000,
      });
      await expect(page.getByRole("menuitem").filter({ hasText: orgBName })).toBeVisible({
        timeout: 5000,
      });
      await expect(retry).toHaveCount(0);

      expectNoHydrationFailure(pageErrors);
    });
  });
