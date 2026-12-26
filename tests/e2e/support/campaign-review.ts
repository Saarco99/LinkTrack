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
 * hold. `byHand`: no email is among them, so the buttons do not say "send".
 */
export async function approveAll(
  page: Page,
  count: number,
  { byHand = false }: { byHand?: boolean } = {},
): Promise<void> {
  const verb = byHand ? "Approve" : "Approve and send";
  const name = count === 1 ? `${verb} 1 message` : `${verb} all ${count} messages`;
  await page.getByRole("button", { name }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", {
      name: `Hold to ${byHand ? "approve" : "send"} ${count} message${count === 1 ? "" : "s"}`,
    })
    .click({ delay: 2300 });
  await expect(page.getByRole("status").filter({ hasText: "approved." })).toHaveText(
    `${count} message${count === 1 ? "" : "s"} approved.`,
  );
}
