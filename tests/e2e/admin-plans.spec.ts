import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_MAIL_DATABASE_URL } from "./config";
import { clearPlanSettings, emailOf, setPlatformAccess } from "./support/admin";
import { signInAsNewMember } from "./support/member";

// Runs against the second instance, where plans are on.

const PRICE = /[$€£]|a month|a year/i;

test.beforeEach(clearPlanSettings);
test.afterEach(clearPlanSettings);

async function signInAsAdmin(page: Page) {
  const { userId } = await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  await setPlatformAccess(userId, { admin: true, twoFactor: true, secondInstance: true });
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });

test("artists cannot open the plans editor", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  await page.goto("/admin/plans");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByLabel("Upload storage (GB)")).toHaveCount(0);
});

test("an admin changes a plan, with a preview first, and shows prices only when ready", async ({
  page,
  browser,
}) => {
  const artistPage = await (await browser.newContext()).newPage();
  const artist = await signInAsNewMember(artistPage, { ownWorkspace: true, secondInstance: true });
  const artistEmail = await emailOf(artist.userId, { secondInstance: true });
  const visitor = await (await browser.newContext()).newPage();

  await signInAsAdmin(page);
  await page.goto("/admin");
  await page.getByRole("link", { name: "Plans", exact: true }).click();
  const basic = page.getByRole("group", { name: "Plan 1: for everyone" });
  const pro = page.getByRole("group", { name: "Plan 2" });
  const max = page.getByRole("group", { name: "Plan 3" });
  const preview = page.getByRole("button", { name: "Preview changes" });
  await expect(basic.getByLabel("Upload storage (GB)")).toHaveValue("1");
  await expect(basic.getByLabel("Price per month")).toHaveCount(0);
  await expect(page.getByLabel("Show prices")).not.toBeChecked();
  await shot(page, "edit-desktop");

  // A mistake is explained and nothing typed is lost.
  await basic.getByLabel("Name").fill("Starter");
  await pro.getByLabel("Name").fill("Studio");
  await pro.getByLabel("Upload storage (GB)").fill("15");
  await pro.getByLabel("Price per month").fill("cheap");
  await preview.click();
  await expect(pro.getByText("Write a price above 0")).toBeVisible();
  await expect(pro.getByLabel("Name")).toHaveValue("Studio");
  await shot(page, "error-desktop");

  await pro.getByLabel("Price per month").fill("8.37");
  await page.getByLabel("Currency").selectOption("EUR");
  await preview.click();
  await expect(page.getByRole("heading", { name: "Check before you save" })).toBeFocused();
  const shown = page.getByRole("list", { name: "Preview of the plans" });
  await expect(shown.getByRole("listitem", { name: "Studio" })).toContainText("15 GB");
  expect(await shown.innerText()).not.toMatch(PRICE);
  await expect(page.getByText("Studio, upload storage: 10 GB → 15 GB")).toBeVisible();
  await expect(page.getByText("Studio, price per month: no price → €8.37")).toBeVisible();
  await expect(page.getByText("None. Every account fits.")).toBeVisible();
  await shot(page, "preview-desktop");

  // Nothing counts before the second step, and going back keeps the values.
  await visitor.goto("/plans");
  await expect(visitor.getByRole("listitem", { name: "Pro" })).toContainText("10 GB");
  await page.getByRole("button", { name: "Back to editing" }).click();
  await expect(pro.getByLabel("Price per month")).toHaveValue("8.37");
  await expect(page.getByLabel("Currency")).toHaveValue("EUR");
  await preview.click();
  await page.getByRole("button", { name: "Save and use now" }).click();
  await expect(page.getByText("Saved. Artists see this now.")).toBeVisible();

  // Every screen reads the new settings, and none names a price.
  await visitor.reload();
  await expect(visitor.getByRole("listitem", { name: "Studio" })).toContainText("15 GB");
  // Not in the page source either.
  expect((await visitor.content()).match(/.{0,40}(?:8\.37|\b837\b).{0,40}/g) ?? []).toEqual([]);
  await artistPage.goto("/settings/plan");
  await expect(artistPage.getByRole("heading", { name: "You are on Starter" })).toBeVisible();
  await expect(artistPage.getByText("Every account starts on Starter.")).toBeVisible();
  expect(await artistPage.getByRole("main").innerText()).not.toMatch(PRICE);

  // Showing prices needs one for each paid plan.
  await page.getByLabel("Show prices").check();
  await preview.click();
  await expect(max.getByText("Write a monthly price")).toBeVisible();
  await expect(page.getByLabel("Show prices")).toBeChecked();
  await max.getByLabel("Price per month").fill("19");
  await max.getByLabel("Price per year").fill("190");
  await preview.click();
  await expect(shown.getByRole("listitem", { name: "Max" })).toContainText("€19 a month");
  await shot(page, "preview-prices-desktop");
  await page.getByRole("button", { name: "Save and use now" }).click();
  await expect(page.getByText("Saved. Artists see this now.")).toBeVisible();

  await visitor.reload();
  await expect(visitor.getByRole("listitem", { name: "Starter" })).toContainText("Free");
  await expect(visitor.getByRole("listitem", { name: "Studio" })).toContainText("€8.37 a month");
  await expect(visitor.getByRole("listitem", { name: "Max" })).toContainText("or €190 a year");
  await expect(visitor.getByRole("listitem", { name: "Max" }).getByRole("link")).toHaveCount(0);
  await expect(visitor.getByRole("main").getByRole("button")).toHaveCount(0);
  await shot(visitor, "public-prices-desktop");
  await artistPage.reload();
  await expect(artistPage.getByRole("listitem", { name: "Studio" })).toContainText("€8.37");
  await shot(artistPage, "artist-plan-desktop");
  await artistPage.context().close();
  await visitor.context().close();

  await page.goto(`/admin/users?q=${artistEmail}`);
  await expect(
    page.getByRole("listitem").filter({ hasText: artistEmail }).getByText("Starter"),
  ).toBeVisible();
  await page.getByRole("link", { name: "Log", exact: true }).click();
  await expect(page.getByText("Plans changed").first()).toBeVisible();
  await expect(page.getByText("Show prices: off → on")).toBeVisible();
  await expect(page.getByText("Studio, name: Pro → Studio")).toBeVisible();
  await shot(page, "log-desktop");
});

/** An account on a given Pro plan that stores 1.5 GB. */
async function createProAccount(): Promise<void> {
  const pool = new Pool({ connectionString: E2E_MAIL_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `with w as (insert into workspace (name) values ('Large workspace') returning id),
            g as (insert into workspace_plan_grant (workspace_id, plan, note) select id, 'pro', 'Beta' from w),
            t as (insert into track (workspace_id, title) select id, 'Long Set' from w returning id, workspace_id)
       insert into track_audio (workspace_id, track_id, storage_key, original_name, content_type, size_bytes)
       select workspace_id, id, workspace_id || '/long-set.wav', 'long-set.wav', 'audio/wav', 1610612736 from t`,
    );
  } finally {
    await pool.end();
  }
}

test("on a phone, lowering a limit says who would be over it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProAccount();
  await signInAsAdmin(page);
  await page.goto("/admin/plans");
  const pro = page.getByRole("group", { name: "Plan 2" });
  await expect(pro).toBeVisible();
  await expectNoSidewaysScroll(page);
  await shot(page, "edit-phone");
  await pro.getByLabel("Name").fill("Studio");
  await pro.getByLabel("Upload storage (GB)").fill("1");
  await page.getByRole("button", { name: "Preview changes" }).click();
  await expect(page.getByRole("heading", { name: "Check before you save" })).toBeInViewport();
  await expect(page.getByText("Studio: 1 account stores more than the new limit.")).toBeVisible();
  await expect(page.getByText("They keep everything")).toBeVisible();
  await expectNoSidewaysScroll(page);
  await shot(page, "preview-phone");
  await page.goto("/plans");
  await expectNoSidewaysScroll(page);
});
