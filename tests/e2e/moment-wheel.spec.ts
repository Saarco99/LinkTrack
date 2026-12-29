import { expect, test, type Page } from "@playwright/test";
import { openDisclosure } from "./support/disclosure";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

const highlight = (page: Page) => page.getByRole("button", { name: /^Highlight: / });
const wheel = (page: Page, name: "Minutes" | "Seconds") => page.getByRole("slider", { name });

async function openWheel(page: Page, length = "") {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill("Night Drive");
  await page.getByLabel("Length").fill(length);
  await expect(highlight(page)).toHaveAccessibleName("Highlight: Not set");
  await expect(async () => {
    await highlight(page).click({ timeout: 1000 });
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 1000 });
  }).toPass();
}

/** The number drawn in the middle of a wheel, which has to match what its slider says. */
const inTheMiddle = (page: Page, name: "Minutes" | "Seconds") =>
  wheel(page, name).evaluate((slider) => {
    const list = slider.nextElementSibling;
    if (!list) return null;
    const box = list.getBoundingClientRect();
    return [...list.querySelectorAll("span")]
      .find((row) => {
        const { top, bottom } = row.getBoundingClientRect();
        const middle = box.top + box.height / 2;
        return top < middle && bottom > middle;
      })
      ?.textContent?.trim();
  });

test("the best moment is picked with the keyboard, inside the track, and removed", async ({
  page,
}) => {
  await openWheel(page, "6:30");
  await expect(page.getByText("The track is 6:30 long.", { exact: false })).toBeVisible();

  await wheel(page, "Minutes").focus();
  await page.keyboard.press("2");
  await page.keyboard.press("Tab");
  await expect(wheel(page, "Seconds")).toBeFocused();
  await page.keyboard.type("15");
  await expect(wheel(page, "Seconds")).toHaveAttribute("aria-valuetext", "15 seconds");
  await expect.poll(() => inTheMiddle(page, "Minutes")).toBe("2");
  await expect.poll(() => inTheMiddle(page, "Seconds")).toBe("15");

  // The last minute of the track is a short one, and the other wheel follows.
  await page.keyboard.type("45");
  await wheel(page, "Minutes").press("End");
  await expect(wheel(page, "Minutes")).toHaveAttribute("aria-valuetext", "6 minutes");
  await expect(wheel(page, "Seconds")).toHaveAttribute("aria-valuetext", "29 seconds");
  await expect.poll(() => inTheMiddle(page, "Seconds")).toBe("29");
  await page.getByRole("button", { name: "Use 6:29" }).click();
  await expect(highlight(page)).toHaveAccessibleName("Highlight: 6:29");
  await expect(highlight(page)).toBeFocused();

  // Cancel changes nothing.
  await highlight(page).click();
  await wheel(page, "Minutes").press("Home");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(highlight(page)).toHaveAccessibleName("Highlight: 6:29");

  // It is saved with the track, and can be taken off again.
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  await openDisclosure(page, "Details");
  await expect(highlight(page)).toHaveAccessibleName("Highlight: 6:29");
  await highlight(page).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(highlight(page)).toHaveAccessibleName("Highlight: Not set");
});

test("two wheels that turn at the same moment both keep their number", async ({ page }) => {
  await openWheel(page);
  const turn = (minutes: number, seconds: number) =>
    page.getByRole("group", { name: "Pick the best moment" }).evaluate(
      (group, rows) => {
        const lists = [...group.querySelectorAll("input")].map((one) => one.nextElementSibling!);
        lists.forEach((list, at) => list.scrollTo({ top: (rows[at]! * list.clientHeight) / 5 }));
      },
      [minutes, seconds],
    );
  await turn(3, 20);
  await expect(page.getByRole("button", { name: "Use 3:20" })).toBeVisible();
  await expect(wheel(page, "Minutes")).toHaveAttribute("aria-valuetext", "3 minutes");
  await expect(wheel(page, "Seconds")).toHaveAttribute("aria-valuetext", "20 seconds");
  await turn(1, 45);
  await expect(page.getByRole("button", { name: "Use 1:45" })).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test("the wheel turns with a finger and by pressing a row", async ({ page }, testInfo) => {
    await openWheel(page);
    const box = await page.getByRole("group", { name: "Pick the best moment" }).boundingBox();
    if (!box) throw new Error("no wheel");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);

    const rows = wheel(page, "Seconds").locator("xpath=following-sibling::*[1]");
    const list = await rows.boundingBox();
    if (!list) throw new Error("no rows");
    const x = list.x + list.width / 2;
    const y = list.y + list.height / 2;
    // Finger by finger event: Chromium on Linux scrolls nothing with its ready-made
    // scroll gesture (Input.synthesizeScrollGesture), not even a plain list.
    const cdp = await page.context().newCDPSession(page);
    const finger = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: at === undefined ? [] : [{ x, y: at }],
      });
    await finger("touchStart", y + 90);
    for (let up = 10; up <= 180; up += 10) {
      await finger("touchMove", y + 90 - up);
      await page.waitForTimeout(16);
    }
    await finger("touchEnd");
    await expect.poll(async () => Number(await inTheMiddle(page, "Seconds"))).toBeGreaterThan(3);
    // Once it rests, the row in the middle is the picked one.
    await expect(async () => {
      const middle = Number(await inTheMiddle(page, "Seconds"));
      await expect(wheel(page, "Seconds")).toHaveAttribute("aria-valuetext", `${middle} seconds`, {
        timeout: 300,
      });
    }).toPass();

    const before = Number(await inTheMiddle(page, "Seconds"));
    await page.touchscreen.tap(x, y + list.height / 5);
    await expect(wheel(page, "Seconds")).toHaveAttribute("aria-valuetext", `${before + 1} seconds`);
    await expect.poll(() => inTheMiddle(page, "Seconds")).toBe(String(before + 1).padStart(2, "0"));

    // Right-to-left, nothing sticks out either.
    await page.evaluate(() => document.documentElement.setAttribute("dir", "rtl"));
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath("wheel-right-to-left.png") });
  });
});
