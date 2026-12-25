import { expect, test } from "@playwright/test";
import { canReachDatabase, signInAsNewMember } from "./support/member";

const MAIN_PATH = [
  ["Add a track", "tracks", "Add a track"],
  ["Add contacts", "contacts", "Add the people you send to"],
  ["Make a campaign", "campaign", "Create a campaign"],
  ["Approve", "review", "Review and approve"],
  ["Send", "sending", "Sending"],
  ["See who listened", "results", "See who listened"],
] as const;

/** Set to a folder to keep pictures of the guide on a phone and a computer. */
const SHOTS = process.env.GUIDE_SHOTS;

test("the guide opens with the main path, and each step jumps to its part", async ({ page }) => {
  await page.goto("/guide");
  const path = page.getByRole("navigation", { name: "Your first promo in six steps" });
  await expect(path.getByRole("link")).toHaveCount(MAIN_PATH.length);
  for (const [step, id, part] of MAIN_PATH) {
    const link = path.getByRole("link", { name: new RegExp(`^\\d\\. ${step}`) });
    await expect(link).toHaveAttribute("href", `#${id}`);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    await expect(page.getByRole("region", { name: new RegExp(part) })).toBeInViewport();
  }
});

test("each part shows short steps and a picture, with the details folded away", async ({
  page,
}) => {
  await page.goto("/guide");
  const part = page.getByRole("region", { name: /Review and approve/ });
  await expect(
    part.getByRole("list", { name: "Steps: Review and approve" }).getByRole("listitem"),
  ).toHaveCount(4);
  await expect(
    part.getByRole("img", { name: "The review step, with one message open and its Inbox check." }),
  ).toBeVisible();
  // Every part has a picture that loads.
  for (const image of await page.getByRole("main").getByRole("img").all()) {
    await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
      .toBeGreaterThan(0);
  }

  const details = part.getByText(/The review step shows every message exactly/);
  await expect(details).toBeHidden();
  await part.locator("summary").click();
  await expect(
    part.getByRole("list", { name: "Steps in detail: Review and approve" }),
  ).toBeVisible();
  await expect(details).toBeVisible();
});

for (const [device, size] of [
  ["phone", { width: 390, height: 844 }],
  ["desktop", { width: 1280, height: 900 }],
] as const) {
  test(`the guide fits a ${device} screen`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/guide");
    await expect(
      page.getByRole("navigation", { name: "Your first promo in six steps" }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    if (SHOTS) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${SHOTS}/guide-top-${device}.png` });
      const review = page.getByRole("region", { name: /Review and approve/ });
      await review.scrollIntoViewIfNeeded();
      await review.screenshot({ path: `${SHOTS}/guide-review-${device}.png` });
      for (const image of await page.getByRole("main").getByRole("img").all()) {
        await image.scrollIntoViewIfNeeded();
        await expect
          .poll(() => image.evaluate((element: HTMLImageElement) => element.complete))
          .toBe(true);
      }
      await page.screenshot({ path: `${SHOTS}/guide-full-${device}.png`, fullPage: true });
    }
  });
}

test.describe("inside the app", () => {
  test.skip(
    !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
    "needs the suite's isolated database to sign in",
  );

  test("a link to one part of the help lands on it", async ({ page }) => {
    await signInAsNewMember(page, { ownWorkspace: true });
    await page.goto("/help#by-hand");
    await expect(
      page.getByRole("region", {
        name: /Send by hand on SoundCloud, Trackstack, Instagram and WhatsApp/,
      }),
    ).toBeInViewport();
    await expect(
      page.getByRole("navigation", { name: "Your first promo in six steps" }),
    ).toBeVisible();
  });
});
