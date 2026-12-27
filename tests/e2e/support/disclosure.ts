import type { Locator, Page } from "@playwright/test";

/** One open/close row of a page, by its heading. */
export function disclosure(page: Page, heading: string): Locator {
  return page
    .locator("details")
    .filter({ has: page.locator("summary").getByRole("heading", { name: heading, exact: true }) });
}

/** Opens the row unless it is open already, and returns it. */
export async function openDisclosure(page: Page, heading: string): Promise<Locator> {
  const row = disclosure(page, heading);
  if ((await row.getAttribute("open")) === null) await row.locator(":scope > summary").click();
  return row;
}
