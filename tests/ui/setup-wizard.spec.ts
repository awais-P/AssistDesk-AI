import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { testClientIp, waitForHydration } from "./helpers";

// A brand-new account goes through verification and then the onboarding wizard (SEC-21).
test.use({ storageState: { cookies: [], origins: [] } });

async function signUpVerifiedAccount(page: Page, fullName: string, email: string, password: string) {
  const signupResponse = await page.request.post("/api/auth/signup", {
    headers: { "x-forwarded-for": testClientIp() },
    data: { fullName, email, password },
  });
  expect(signupResponse.ok()).toBeTruthy();

  const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  try {
    await db.query(
      'update "User" set "isEmailVerified" = true, "emailVerified" = now(), "emailVerificationToken" = null, "emailVerificationExpiresAt" = null where email = $1',
      [email],
    );
  } finally {
    await db.end();
  }

  const loginResponse = await page.request.post("/api/auth/login", {
    headers: { "x-forwarded-for": testClientIp() },
    data: { email, password },
  });
  expect(loginResponse.ok()).toBeTruthy();
}

test("UI-SETUP-01 onboarding wizard creates inbox, agent, knowledge and chatbot - FR-2.1–2.5, FR-3.1–3.6, FR-4.1–4.6", async ({ page }) => {
  const stamp = Date.now().toString(36);
  await signUpVerifiedAccount(page, "Wizard Tester", `ui-wizard-${stamp}@example.com`, "UiTest-Pass-2026");

  await page.goto("/setup");
  await waitForHydration(page, "h1");
  await expect(page.getByText("Step 1 of 4")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Create Your Inbox" })).toBeVisible();

  // Step 1: inbox name and email prefix with an availability check.
  await page.getByPlaceholder("Support, Sales, General").fill("Support");
  await page.getByPlaceholder("company", { exact: true }).fill(`wizard${stamp}`);
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.getByText(/available/i)).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 2: AI agent.
  await expect(page.getByText("Step 2 of 4")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Create AI Agent" })).toBeVisible();
  await page.getByPlaceholder("Support Assistant").fill("Wizard Assistant");
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 3: knowledge is required (FR-3.6); Back keeps the agent name (FR-3.5 / FR-4.5).
  await expect(page.getByRole("heading", { name: "Add Knowledge Base" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Skip for now" })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText(/Add at least one website URL or manual knowledge text/i)).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByPlaceholder("Support Assistant")).toHaveValue("Wizard Assistant");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "TEXT", exact: true }).click();
  await page.getByPlaceholder(/Paste your FAQs/).fill("Our store is open Monday to Friday, 9am to 6pm. Delivery takes 3 to 5 working days.");
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 4: chatbot widget.
  await expect(page.getByText("Step 4 of 4")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Create Chatbot Widget" })).toBeVisible();
  await page.getByPlaceholder("Website Support Bot").fill("Wizard Bot");
  await page.getByPlaceholder("https://example.com").fill("https://wizard-shop.example.com");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("wizard-shop.example.com")).toBeVisible();
  await page.getByRole("button", { name: "Complete Setup" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
});

test("UI-SETUP-02 the inbox step requires a name - FR-2.4", async ({ page }) => {
  await signUpVerifiedAccount(page, "Wizard Tester", `ui-wizard-empty-${Date.now()}@example.com`, "UiTest-Pass-2026");

  await page.goto("/setup");
  await waitForHydration(page, "h1");
  await page.getByPlaceholder("Support, Sales, General").fill("");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Step 1 of 4")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Create Your Inbox" })).toBeVisible();
});
