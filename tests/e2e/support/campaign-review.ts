import { expect, type Locator, type Page } from "@playwright/test";

/** One person's row on the review step, opened so the whole message shows. */
export async function openMessage(page: Page, name: string): Promise<Locator> {
  const message = page.getByRole("article", { name });
  const row = message.getByRole("heading").getByRole("button");
  if ((await row.getAttribute("aria-expanded")) === "false") await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
  return message;
}

/**
 * Approves everything that is ready, through the question and the 2-second
 * hold. `byHand`: some or all wait for the artist, so the buttons do not say
 * "send".
 */
export async function approveAll(
  page: Page,
  count: number,
  { byHand = false }: { byHand?: boolean } = {},
): Promise<void> {
  const verb = byHand ? "Approve" : "Approve and send";
  const messages = `${count.toLocaleString("en")} message${count === 1 ? "" : "s"}`;
  await page.getByRole("button", { name: `${verb} ${messages}` }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", {
      name: `Hold to ${byHand ? "approve" : "send"} ${messages}`,
    })
    .click({ delay: 2300 });
  await expect(page.getByRole("status").filter({ hasText: "approved." })).toHaveText(
    `${messages} approved.`,
    // A long list takes a slow computer more than the usual five seconds.
    { timeout: 20_000 },
  );
}
