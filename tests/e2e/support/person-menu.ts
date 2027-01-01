import { expect, type Locator, type Page } from "@playwright/test";

/** The button with somebody's picture: last in the top bar of a phone, at the end of the sidebar. */
export const menuButton = (page: Page) =>
  page.getByRole("button", { name: /^Menu for / }).filter({ visible: true });

/** Opens the menu behind the picture. */
export async function openMenu(page: Page): Promise<Locator> {
  await menuButton(page).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}

/** Presses "Sign out" in the menu. It may ask something first. */
export async function signOut(page: Page): Promise<void> {
  await (await openMenu(page)).getByRole("menuitem", { name: "Sign out" }).click();
}
