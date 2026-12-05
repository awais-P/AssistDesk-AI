import { expect, test } from "@playwright/test";
import pg from "pg";
import { openDashboardPage, testClientIp } from "./helpers";

/**
 * UI-BIL-01..03 inspect the shared demo workspace without changing its plan.
 * UI-BIL-04 creates its own isolated workspace so plan selection, upgrades,
 * cancellation and resume are exercised end-to-end without affecting other tests.
 */
test.describe("Subscription & payment (M3)", () => {
  test("UI-BIL-01 the billing page shows the plan, usage against limits and the four plans - M3 FE-1, FE-5", async ({ page }) => {
    await openDashboardPage(page, "/dashboard/billing", "Billing");
    await expect(page.getByRole("heading", { name: "Current plan" })).toBeVisible();
    await expect(page.getByRole("meter", { name: "AI replies this month" })).toBeVisible();
    await expect(page.getByRole("meter", { name: "Team members" })).toBeVisible();
    for (const plan of ["Free", "Starter", "Growth", "Business"]) {
      await expect(page.getByRole("article", { name: `${plan} plan` })).toBeVisible();
    }
    await expect(page.getByRole("heading", { name: "Invoices" })).toBeVisible();
  });

  test("UI-BIL-02 yearly billing shows the yearly prices and the saving - M3 FE-1", async ({ page }) => {
    await openDashboardPage(page, "/dashboard/billing", "Billing");
    const growth = page.getByRole("article", { name: "Growth plan" });
    await expect(growth.getByText("$49")).toBeVisible();
    await page.getByRole("radio", { name: /Yearly/ }).click();
    await expect(growth.getByText("$490")).toBeVisible();
    await expect(growth.getByText("Save $98 a year")).toBeVisible();
  });

  test("UI-BIL-03 a forged Stripe webhook is refused - M3 FE-2", async ({ page }) => {
    const response = await page.request.post("/api/billing/webhook", { data: { id: "evt_forged", type: "checkout.session.completed", data: { object: {} } } });
    expect(response.status()).toBe(400);
  });

  test("UI-BIL-04 isolated workspace upgrades, cancels and resumes a plan without altering demo limits - M3 FE-1, FE-4", async ({ browser }) => {
    const email = `ui-billing-${Date.now().toString(36)}@example.com`;
    const password = "UiTest-Pass-2026";
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
    await db.connect();

    try {
      const signup = await page.request.post("/api/auth/signup", {
        headers: { "x-forwarded-for": testClientIp() },
        data: { fullName: "Billing Isolation Tester", email, password },
      });
      expect(signup.ok()).toBeTruthy();

      await db.query(
        'update "User" set "isEmailVerified" = true, "emailVerified" = now(), "emailVerificationToken" = null, "emailVerificationExpiresAt" = null where email = $1',
        [email],
      );

      const login = await page.request.post("/api/auth/login", {
        headers: { "x-forwarded-for": testClientIp() },
        data: { email, password },
      });
      expect(login.ok()).toBeTruthy();

      await openDashboardPage(page, "/dashboard/billing", "Billing");
      await page.getByRole("article", { name: "Growth plan" }).getByRole("button", { name: "Choose Growth" }).click();
      await expect(page.getByText("You're on the Growth plan.")).toBeVisible();

      await page.getByRole("article", { name: "Business plan" }).getByRole("button", { name: "Upgrade" }).click();
      await expect(page.getByText(/Upgraded to Business/)).toBeVisible();

      await page.getByRole("button", { name: "Cancel plan" }).click();
      await expect(page.getByText(/Cancelled\. You keep the plan/)).toBeVisible();
      await page.getByRole("button", { name: "Keep my plan" }).click();
      await expect(page.getByText("Your plan will continue.")).toBeVisible();
    } finally {
      await db.query('delete from "Workspace" where id in (select "workspaceId" from "User" where email = $1)', [email]).catch(() => {});
      await db.end();
      await context.close();
    }
  });
});
