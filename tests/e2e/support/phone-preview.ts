import { expect, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** Opens the preview of a phone screen from the keyboard. */
export async function showPreview(page: Page): Promise<void> {
  await button(page, "Show preview").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Hide preview")).toBeFocused();
}

/** Closes it with Escape: the artist is back at the button, where they were. */
export async function hidePreview(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(button(page, "Hide preview")).toBeHidden();
  await expect(button(page, "Show preview")).toBeFocused();
}
