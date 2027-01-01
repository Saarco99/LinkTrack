import { expect, test, type Locator, type Page } from "@playwright/test";
import { giveStarterTemplates, query, seedCampaign } from "./support/campaign-message";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

const PHONE = { width: 390, height: 844 };

async function draft(page: Page): Promise<string> {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Mara" }, { name: "Theo" }]);
  await query(
    `update campaign set subject_template = 'A track for you',
       body_template = E'Hi {{first_name}},\n\n{{listen_link}}' where id = $1`,
    [campaignId],
  );
  return campaignId;
}

/** In sight without scrolling, and not under the bar with the next step. */
async function expectInSight(page: Page, thing: Locator, what: string): Promise<void> {
  await expect(thing, what).toBeVisible();
  const box = await thing.boundingBox();
  const bar = await page.locator("[data-step-bar]").boundingBox();
  expect(box?.y, what).toBeLessThan((bar?.y ?? PHONE.height) - 44);
}

test.describe("a draft campaign on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("every step starts with its own content, and the details open", async ({
    page,
  }, testInfo) => {
    const campaignId = await draft(page);
    for (const [step, thing] of [
      ["recipients", page.getByLabel("Mara", { exact: true })],
      ["message", page.getByRole("textbox", { name: "Message" })],
      ["review", page.getByRole("article").first()],
    ] as const) {
      await page.goto(`/campaigns/${campaignId}/${step}`);
      await expect(thing).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`${step}.png`) });
      await expectInSight(page, thing, step);
    }

    const line = page.getByText("Night Drive (Extended Mix) · 30 days · Downloads off");
    await expect(line).toBeVisible();
    await expect(page.getByRole("button", { name: "Use again", exact: true })).toHaveCount(0);
    // The steps come first, right under the name.
    const steps = await page.getByRole("navigation", { name: "Campaign steps" }).boundingBox();
    expect((await line.boundingBox())?.y).toBeGreaterThan(steps?.y ?? Infinity);

    await line.tap();
    await expect(page.getByText("no limit", { exact: true }).filter({ visible: true })).toHaveCount(
      1,
    );
    await expect(page.getByRole("button", { name: "Use again", exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("details.png") });

    // The same with a keyboard, on the smallest phone and right-to-left.
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(() => document.documentElement.setAttribute("dir", "rtl"));
    await page.locator("summary", { hasText: "Close" }).press("Enter");
    await expect(line).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath("small-right-to-left.png") });
  });
});

test.describe("the templates on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("stay open for a first message, and take one line after that", async ({
    page,
  }, testInfo) => {
    const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
    const campaignId = await seedCampaign(workspaceId, [{ name: "Mara" }]);
    await giveStarterTemplates(workspaceId);
    const templates = page.getByRole("region", { name: "Your templates" });
    const line = page.getByRole("button", { name: "Templates", exact: true });

    await query("update campaign set subject_template = null, body_template = '' where id = $1", [
      campaignId,
    ]);
    await page.goto(`/campaigns/${campaignId}/message`);
    await expect(templates).toBeVisible();
    await expect(line).toHaveCount(0);
    const title = page.getByRole("heading", { level: 2, name: "Write your message" });
    await expect.poll(async () => (await title.boundingBox())?.height).toBeGreaterThan(10);

    // Away and back before anything is saved: that is not coming back to a message.
    await page
      .getByRole("link", { name: /People/ })
      .first()
      .tap();
    await expect(page).toHaveURL(/\/recipients/);
    await page
      .getByRole("link", { name: /Message/ })
      .first()
      .tap();
    await expect(page).toHaveURL(/\/message/);
    await expect(templates).toBeVisible();

    // A first save moves nothing; coming back from the next step does.
    await templates.getByRole("combobox", { name: "Pick a template" }).selectOption("A label");
    await templates.getByRole("button", { name: "Use template" }).tap();
    const place = (await templates.boundingBox())?.y;
    await page.getByRole("button", { name: "Save", exact: true }).tap();
    await expect(page.getByRole("status").filter({ hasText: "Message saved." })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(line).toHaveCount(0);
    expect((await templates.boundingBox())?.y).toBe(place);
    await page.getByRole("button", { name: /^Next: review/ }).tap();
    await expect(page).toHaveURL(/\/review/);
    await page
      .getByRole("link", { name: /Message/ })
      .first()
      .tap();
    await expect(page).toHaveURL(/\/message/);
    await expect(line).toHaveAttribute("aria-expanded", "false");
    await expect(templates).toBeHidden();

    await query(
      `update campaign set subject_template = 'A track for you',
         body_template = E'Hi {{first_name}}, my own words.\n\n{{listen_link}}' where id = $1`,
      [campaignId],
    );
    await page.goto(`/campaigns/${campaignId}/message`);
    await expect(line).toHaveAttribute("aria-expanded", "false");
    await expect(templates).toBeHidden();
    await line.tap();
    await expect(templates).toBeVisible();

    // The artist's own words are still asked about first.
    await templates.getByRole("combobox", { name: "Pick a template" }).selectOption("A label");
    await templates.getByRole("button", { name: "Use template" }).tap();
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep my text" }).tap();
    await expect(page.getByRole("textbox", { name: "Message" })).toContainText("my own words");

    // The keyboard closes it, on the smallest phone and right-to-left.
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(() => document.documentElement.setAttribute("dir", "rtl"));
    await page.screenshot({ path: testInfo.outputPath("open-right-to-left.png"), fullPage: true });
    await line.press("Enter");
    await expect(templates).toBeHidden();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath("closed-right-to-left.png") });
  });
});

test("a wide screen keeps the details in the open", async ({ page }) => {
  const campaignId = await draft(page);
  await page.goto(`/campaigns/${campaignId}/review`);
  await expect(page.getByRole("button", { name: "Use again", exact: true })).toBeVisible();
  await expect(page.getByText("no limit", { exact: true }).filter({ visible: true })).toHaveCount(
    1,
  );
  await expect(page.getByText("· 30 days ·", { exact: false })).toBeHidden();
});
