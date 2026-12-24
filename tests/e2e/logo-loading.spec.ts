import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { KICK_LINE } from "@/lib/brand-mark";
import { E2E_DATABASE_URL } from "./config";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(!canReachDatabase, "needs the e2e database");

const logoLine = (page: Page) => page.locator("aside svg path").first();
const bars = (page: Page) => page.locator("main .animate-eq-relay");

/** Holds back what the app asks for when `path` is opened, until the answer is called. */
async function holdBack(page: Page, path: string): Promise<() => void> {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(new RegExp(`${path}\\?.*_rsc=`), async (route) => {
    if (!route.request().headers()["next-router-prefetch"]) await released;
    await route.continue();
  });
  return release;
}

async function signIn(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.waitForLoadState("networkidle");
}

/** Watches until the first bar jumped in some frames: was the string out of the tile then? */
const watchJumps = (page: Page) =>
  page.evaluate(async () => {
    const jumps: boolean[] = [];
    const until = performance.now() + 15_000;
    while (performance.now() < until && jumps.length < 6) {
      await new Promise(requestAnimationFrame);
      const line = document.querySelector("aside svg path");
      const bar = document.querySelector("main .animate-eq-relay");
      if (!line || !bar) throw new Error("nothing is loading");
      if (new DOMMatrix(getComputedStyle(bar).transform).d <= 0.9) continue;
      const x = Number(/^M(-?[\d.]+)/.exec(line.getAttribute("d") ?? "")?.[1]);
      jumps.push(x > 40 || x < -40);
    }
    return jumps;
  });

async function expectMovingTogether(page: Page) {
  // The first round may be the logo's own, from a press or before it joined in.
  await expect
    .poll(async () => (await watchJumps(page)).filter(Boolean).length, { timeout: 45_000 })
    .toBeGreaterThanOrEqual(4);
}

async function expectAtRest(page: Page) {
  await expect(bars(page)).toHaveCount(0);
  await expect(logoLine(page)).toHaveAttribute("d", KICK_LINE);
}

test("the logo moves with the purple bars until the page is there", async ({ page }) => {
  await signIn(page);
  const release = await holdBack(page, "/tracks");
  await page.getByRole("link", { name: "Tracks", exact: true }).first().click();
  await expect(bars(page).first()).toBeVisible();
  await expectMovingTogether(page);
  release();
  await expectAtRest(page);
});

test("the logo goes on with the bars after the press that opened the page", async ({ page }) => {
  await signIn(page);
  await page.getByRole("link", { name: "Tracks", exact: true }).first().click();
  await expect(page).toHaveURL(/\/tracks$/);
  await page.waitForLoadState("networkidle");
  const release = await holdBack(page, "/dashboard");
  await page.locator("aside a").first().click();
  await expect(bars(page).first()).toBeVisible();
  await expectMovingTogether(page);
  release();
  await expectAtRest(page);
});

test("the logo moves with bars that came with the page itself", async ({ page }) => {
  await signIn(page);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  const client = await pool.connect();
  try {
    // The list of tracks waits for the table, so the page stays half sent.
    await client.query("begin");
    await client.query("lock table track in access exclusive mode");
    await page.goto("/tracks", { waitUntil: "commit" });
    await expect(bars(page).first()).toBeVisible();
    // The menu is on its way too.
    await expect(logoLine(page)).toBeAttached();
    await expectMovingTogether(page);
  } finally {
    await client.query("rollback");
    client.release();
    await pool.end();
  }
  await expectAtRest(page);
});

test("a page that is there at once moves nothing", async ({ page }) => {
  await signIn(page);
  await page.evaluate(() => {
    const line = document.querySelector("aside svg path");
    if (!line) throw new Error("no logo");
    document.body.dataset.moves = "0";
    new MutationObserver((changes) => {
      document.body.dataset.moves = String(Number(document.body.dataset.moves) + changes.length);
    }).observe(line, { attributes: true, attributeFilter: ["d"] });
  });
  await page.getByRole("link", { name: "Tracks", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Tracks", level: 1 })).toBeVisible();
  await expect(bars(page)).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => document.body.dataset.moves)).toBe("0");
});

test("nothing moves for people who ask for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page);
  const release = await holdBack(page, "/tracks");
  await page.getByRole("link", { name: "Tracks", exact: true }).first().click();
  await expect(bars(page).first()).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(logoLine(page)).toHaveAttribute("d", KICK_LINE);
  expect(
    await bars(page)
      .first()
      .evaluate((bar) => bar.getAnimations().length),
  ).toBe(0);
  release();
  await expectAtRest(page);
});
