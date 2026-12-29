import { expect, type Page } from "@playwright/test";

/** Picks the best moment, like "2:15", on the wheel of the track form. */
export async function pickMoment(page: Page, time: string): Promise<void> {
  const [minutes = "", seconds = ""] = time.split(":");
  // A press before the page is ready does nothing, so it is repeated.
  await expect(async () => {
    await page.getByRole("button", { name: /^Highlight: / }).click({ timeout: 1000 });
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.getByRole("slider", { name: "Minutes" }).fill(minutes);
  await page.getByRole("slider", { name: "Seconds" }).fill(String(Number(seconds)));
  await page.getByRole("button", { name: `Use ${time}` }).click();
  await expect(page.getByRole("button", { name: `Highlight: ${time}` })).toBeVisible();
}
