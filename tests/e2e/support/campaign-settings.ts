import type { Page } from "@playwright/test";

/**
 * The line that sums up a campaign's or a preset's link settings. Next.js keeps
 * the page before in the document, hidden, and it can have a line too.
 */
export function settingsLine(page: Page) {
  return page.getByTestId("settings-line").filter({ visible: true });
}

async function setSettingsOpen(page: Page, open: boolean): Promise<void> {
  const row = page
    .locator("details")
    .filter({ has: page.getByTestId("settings-line") })
    .filter({ visible: true });
  if (((await row.getAttribute("open")) !== null) !== open) {
    await row.locator(":scope > summary").click();
  }
}

/** Opens the link settings, unless they are open already. */
export const openSettings = (page: Page) => setSettingsOpen(page, true);
export const closeSettings = (page: Page) => setSettingsOpen(page, false);
