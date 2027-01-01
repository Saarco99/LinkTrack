import { mkdirSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

export const PHONE = { width: 390, height: 844 };
export const SMALL_PHONE = { width: 320, height: 700 };
export const COMPUTER = { width: 1280, height: 900 };
/** Set to a folder to keep pictures of the screens. */
const SHOTS = process.env.POOL_SCREENSHOTS;

/** The whole page on a phone and a computer. */
export async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [size, viewport] of Object.entries({ phone: PHONE, computer: COMPUTER })) {
    await page.setViewportSize(viewport);
    await page.screenshot({ path: `${SHOTS}/${name}-${size}.png`, fullPage: true });
  }
  await page.setViewportSize(PHONE);
}

/** Nothing goes sideways on a small phone, in both reading directions. */
export async function fitsSmallPhone(page: Page, name: string): Promise<void> {
  await page.setViewportSize(SMALL_PHONE);
  for (const dir of ["ltr", "rtl"]) {
    await page.evaluate((value) => (document.documentElement.dir = value), dir);
    const wider = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wider, dir).toBeLessThanOrEqual(0);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: `${SHOTS}/${name}-320-${dir}.png`, fullPage: true });
    }
  }
  await page.evaluate(() => (document.documentElement.dir = "ltr"));
  await page.setViewportSize(PHONE);
}
