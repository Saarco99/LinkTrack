import { expect, test, type Page } from "@playwright/test";
import { KICK_LINE } from "@/lib/brand-mark";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(!canReachDatabase, "needs the e2e database");

const logoLine = (page: Page) => page.locator("aside svg path").first();
const bars = (page: Page) => page.locator("main .animate-eq-relay");

/** Opens Tracks, whose list does not come until the answer is called. */
async function openSlowTracks(page: Page): Promise<() => void> {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.waitForLoadState("networkidle");
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/tracks\?.*_rsc=/, async (route) => {
    if (!route.request().headers()["next-router-prefetch"]) await released;
    await route.continue();
  });
  await page.getByRole("link", { name: "Tracks", exact: true }).first().click();
  await expect(bars(page).first()).toBeVisible();
  return release;
}

test("the logo moves with the purple bars until the page is there", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const release = await openSlowTracks(page);
  await expect(logoLine(page)).not.toHaveAttribute("d", KICK_LINE);

  // The string is out of the tile when the bars jump.
  const heights = await page.evaluate(async () => {
    const line = document.querySelector("aside svg path");
    const first = document.querySelector("main .animate-eq-relay");
    if (!line || !first) throw new Error("nothing is loading");
    const seen: { out: boolean; bar: number }[] = [];
    const until = performance.now() + 3000;
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame);
      const x = Number(/^M(-?[\d.]+)/.exec(line.getAttribute("d") ?? "")?.[1]);
      const bar = new DOMMatrix(getComputedStyle(first).transform).d;
      seen.push({ out: x > 40 || x < -40, bar });
    }
    return seen;
  });
  const jumping = heights.filter(({ bar }) => bar > 0.9);
  expect(jumping.length).toBeGreaterThan(0);
  expect(jumping.filter(({ out }) => out).length / jumping.length).toBeGreaterThan(0.6);

  release();
  await expect(bars(page)).toHaveCount(0);
  await expect(logoLine(page)).toHaveAttribute("d", KICK_LINE);
});

test("nothing moves for people who ask for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 800 });
  const release = await openSlowTracks(page);
  await page.waitForTimeout(1000);
  await expect(logoLine(page)).toHaveAttribute("d", KICK_LINE);
  expect(
    await bars(page)
      .first()
      .evaluate((bar) => bar.getAnimations().length),
  ).toBe(0);
  release();
  await expect(bars(page)).toHaveCount(0);
});
