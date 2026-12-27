import { expect, test, type Page } from "@playwright/test";
import {
  clearBilling,
  clearLegalPages,
  clearPlanSettings,
  setPlatformAccess,
} from "./support/admin";
import { startFakePolar } from "./support/fake-polar";
import { signInAsNewMember } from "./support/member";

// Runs against the second instance, where plans are on and the payment company
// is the pretend one in support/fake-polar.ts. No money and no card is involved.

async function clearSite() {
  await clearBilling();
  await clearPlanSettings();
  await clearLegalPages();
}

let polar: Awaited<ReturnType<typeof startFakePolar>>;
test.beforeEach(async () => {
  await clearSite();
  polar = await startFakePolar();
});
test.afterEach(async () => {
  await polar.stop();
  await clearSite();
});

const shot = async (page: Page, name: string) => {
  for (const [size, width, height] of [
    ["phone", 360, 740],
    ["desktop", 1280, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${name} on ${size}`).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: test.info().outputPath(`${name}-${size}.png`),
      fullPage: true,
    });
  }
};

async function publishLegalPages(page: Page) {
  for (const slug of ["terms", "privacy", "refunds"]) {
    await page.goto(`/admin/legal/${slug}`);
    await page.getByLabel("Page text").fill("# Our text\n\nWords for buyers.");
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Published." })).toBeVisible();
  }
}

test("an admin opens the sale, and an artist buys, changes and ends a plan", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const admin = await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  await setPlatformAccess(admin.userId, { admin: true, twoFactor: true, secondInstance: true });

  // Before anything is set up: a list of what is missing, and nothing to press.
  await page.goto("/admin/plans");
  const payments = page.getByRole("region", { name: "Payments" });
  await expect(payments.getByText("Artists can’t buy a plan yet.")).toBeVisible();
  await expect(payments.getByRole("button", { name: "Send plans to Polar" })).toHaveCount(0);
  await shot(page, "admin-off");

  await page.getByRole("group", { name: "Plan 2" }).getByLabel("Price per month").fill("9");
  await page.getByRole("group", { name: "Plan 2" }).getByLabel("Price per year").fill("90");
  await page.getByRole("group", { name: "Plan 3" }).getByLabel("Price per month").fill("19");
  await page.getByLabel("Show prices").check();
  await page.getByRole("button", { name: "Preview changes" }).click();
  await page.getByRole("button", { name: "Save and use now" }).click();
  await expect(payments.getByRole("button", { name: "Send plans to Polar" })).toBeVisible();
  await publishLegalPages(page);

  await page.goto("/admin/plans");
  await payments.getByRole("button", { name: "Send plans to Polar" }).click();
  await expect(payments.getByText("Artists can buy a plan.")).toBeVisible();
  await shot(page, "admin-on");
  expect(
    polar
      .products()
      .map(({ name, recurring_interval, prices }) => [
        name,
        recurring_interval,
        prices[0]?.price_amount,
        prices[0]?.price_currency,
      ]),
  ).toEqual([
    ["LinkTrack Pro, monthly", "month", 900, "usd"],
    ["LinkTrack Pro, yearly", "year", 9000, "usd"],
    ["LinkTrack Max, monthly", "month", 1900, "usd"],
  ]);

  const artistPage = await (await browser.newContext()).newPage();
  const { workspaceId } = await signInAsNewMember(artistPage, {
    ownWorkspace: true,
    secondInstance: true,
  });
  await artistPage.goto("/settings/plan");
  await expect(artistPage.getByRole("heading", { name: "You are on Basic" })).toBeVisible();
  await expect(artistPage.getByRole("button", { name: "Get Max, pay yearly" })).toHaveCount(0);
  await shot(artistPage, "artist-buy");

  // Coming back without paying changes nothing.
  await artistPage.getByRole("button", { name: "Get Pro, pay monthly" }).click();
  await expect(artistPage.getByRole("link", { name: "Pay now" })).toBeVisible();
  await artistPage.goto("/settings/plan");
  await expect(artistPage.getByRole("heading", { name: "You are on Basic" })).toBeVisible();

  await artistPage.getByRole("button", { name: "Get Pro, pay monthly" }).click();
  await expect(artistPage.getByRole("link", { name: "Pay now" })).toBeVisible();
  polar.pay(workspaceId);
  await artistPage.getByRole("link", { name: "Pay now" }).click();
  await expect(artistPage.getByText("Thank you! You are on Pro now.")).toBeVisible();
  await expect(artistPage.getByRole("heading", { name: "You are on Pro" })).toBeVisible();
  await expect(artistPage.getByText("Pro renews on Jan 31, 2099.")).toBeVisible();
  // One plan at a time: from here on, changes go through the portal.
  await expect(artistPage.getByRole("button", { name: /^Get / })).toHaveCount(0);
  await shot(artistPage, "artist-paid");

  await artistPage.getByRole("button", { name: "Manage billing" }).click();
  await expect(artistPage.getByRole("heading", { name: "Your invoices" })).toBeVisible();

  polar.change(workspaceId, { cancel_at_period_end: true });
  expect(await polar.report(workspaceId, { secret: "whsec_c29tZWJvZHkgZWxzZQ==" })).toBe(403);
  await artistPage.goto("/settings/plan");
  await expect(artistPage.getByText("Pro renews on Jan 31, 2099.")).toBeVisible();
  expect(await polar.report(workspaceId)).toBe(202);
  await artistPage.reload();
  await expect(artistPage.getByText("Pro is cancelled. It lasts until Jan 31, 2099")).toBeVisible();

  polar.change(workspaceId, { status: "canceled" });
  expect(await polar.report(workspaceId)).toBe(202);
  await artistPage.reload();
  await expect(artistPage.getByRole("heading", { name: "You are on Basic" })).toBeVisible();
  await expect(artistPage.getByRole("button", { name: "Get Pro, pay monthly" })).toBeVisible();
});

test("a payment company that does not answer is explained", async ({ page }) => {
  const admin = await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  await setPlatformAccess(admin.userId, { admin: true, twoFactor: true, secondInstance: true });
  await page.goto("/admin/plans");
  await page.getByRole("group", { name: "Plan 2" }).getByLabel("Price per month").fill("9");
  await page.getByRole("group", { name: "Plan 3" }).getByLabel("Price per month").fill("19");
  await page.getByLabel("Show prices").check();
  await page.getByRole("button", { name: "Preview changes" }).click();
  await page.getByRole("button", { name: "Save and use now" }).click();
  const send = page.getByRole("button", { name: "Send plans to Polar" });
  await expect(send).toBeVisible();
  await polar.stop();
  await send.click();
  await expect(page.getByText("Polar did not answer. Nothing is lost.")).toBeVisible();
});
