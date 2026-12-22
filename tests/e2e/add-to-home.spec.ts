import { expect, test } from "@playwright/test";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to sign in",
);

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";

test.use({
  viewport: { width: 390, height: 844 },
  userAgent: IPHONE_SAFARI,
  hasTouch: true,
  isMobile: true,
});

test("an iPhone gets the two Share menu steps from Home", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/dashboard");

  const card = page.getByTestId("add-to-home-card");
  await expect(card).toBeVisible();
  const button = card.getByRole("button", { name: "Add to Home Screen" });
  await button.click();

  const steps = page.getByRole("dialog", { name: "Add to your Home Screen" });
  await expect(steps).toBeVisible();
  await expect(steps.getByRole("listitem")).toHaveCount(2);
  await expect(steps).toContainText("Tap the Share button");
  await expect(steps).toContainText("Open as Web App");

  await page.keyboard.press("Escape");
  await expect(steps).toBeHidden();
  await expect(button).toBeFocused();

  // "Not now" hides the card for good; Account, then Profile keeps the button.
  await card.getByRole("button", { name: "Not now" }).click();
  await expect(card).toBeHidden();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Hi," })).toBeVisible();
  await expect(card).toBeHidden();
  await page.goto("/settings/profile");
  await expect(page.getByRole("button", { name: "Add to Home Screen" })).toBeVisible();
});

test("no button once opened from the home screen", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
  });
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Hi," })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to Home Screen" })).toHaveCount(0);
  await page.goto("/settings/profile");
  await expect(page.getByRole("heading", { name: "Profile" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to Home Screen" })).toHaveCount(0);
});
