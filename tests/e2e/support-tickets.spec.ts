import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { setPlatformAccess } from "./support/admin";
import { canReachDatabase, signInAsNewMember } from "./support/member";

// Named to sort after auth.spec.ts, which needs an empty instance.

test.skip(!canReachDatabase, "needs the e2e database");

test("an artist reports a problem, an admin answers, the artist reads the answer", async ({
  page,
  browser,
}) => {
  const words = `The campaign page froze ${randomUUID().slice(0, 8)}`;
  const artistContext = await browser.newContext();
  const artistPage = await artistContext.newPage();
  await signInAsNewMember(artistPage, { ownWorkspace: true });

  // Help remembers the page it was opened from, and the form fills it in.
  await artistPage.goto("/campaigns");
  await artistPage.getByRole("link", { name: "Help" }).first().click();
  await expect(artistPage).toHaveURL(/\/help\?from=%2Fcampaigns$/);
  await artistPage.getByRole("link", { name: "Report a problem" }).click();
  await expect(artistPage.getByLabel("Which page were you on?")).toHaveValue("/campaigns");
  await expect(artistPage.getByText("You have not reported a problem yet.")).toBeVisible();

  await artistPage.getByRole("button", { name: "Send report" }).click();
  await expect(artistPage.getByText("Write what happened.")).toBeVisible();

  await artistPage.getByLabel("What happened?").fill(words);
  await artistPage.getByRole("button", { name: "Send report" }).click();
  await expect(artistPage.getByText("Thanks. Your report was sent.")).toBeVisible();
  const report = artistPage.getByRole("listitem").filter({ hasText: words });
  await expect(report.getByText("Open", { exact: true })).toBeVisible();
  await expect(report.getByText("Page: /campaigns")).toBeVisible();

  const { userId } = await signInAsNewMember(page);
  await setPlatformAccess(userId, { admin: true, twoFactor: true });
  await page.goto("/admin");
  await page.getByRole("link", { name: "Problem reports", exact: true }).click();
  await page.getByRole("link", { name: words }).click();
  await expect(page.getByRole("heading", { name: "Problem report" })).toBeVisible();
  await expect(page.getByText("/campaigns", { exact: true })).toBeVisible();

  // "Answered" is picked for an open report; it needs an answer.
  await expect(page.getByLabel("Status")).toHaveValue("answered");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Write an answer before marking it answered.")).toBeVisible();

  await page.getByLabel("Your answer").fill("Thanks! Fixed in today's update.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  await page.getByRole("link", { name: "Problem reports", exact: true }).click();
  await expect(page.getByRole("link", { name: words })).toHaveCount(0);
  await page.getByRole("link", { name: "Answered", exact: true }).click();
  await expect(page.getByRole("link", { name: words })).toBeVisible();

  await page.getByRole("link", { name: "Log", exact: true }).click();
  // The log names the action, never the words of the report or the answer.
  const log = page.getByRole("region", { name: "Log" });
  await expect(log.getByText("Problem report answered").first()).toBeVisible();
  await expect(log.getByText("Fixed in today's update")).toHaveCount(0);

  await artistPage.reload();
  await expect(report.getByText("Answered", { exact: true })).toBeVisible();
  await expect(report.getByText("Thanks! Fixed in today's update.")).toBeVisible();
  await artistContext.close();
});

test("artists cannot open the admin's problem reports", async ({ page }) => {
  await signInAsNewMember(page);
  await page.goto("/admin/tickets");
  await expect(page.getByText("This page could not be found.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Problem reports" })).toHaveCount(0);
});
