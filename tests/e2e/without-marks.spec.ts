import { expect, test } from "@playwright/test";

// Runs against the second instance, which has no marking programs.

test("a server that cannot mark downloads never says it does", async ({ page }) => {
  for (const path of ["/", "/features", "/guide", "/privacy"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: /leak|marks in downloads/i })).toHaveCount(0);
  }
  await page.goto("/features");
  await expect(
    page.getByText("No hidden mark in downloads to trace leaks on this server."),
  ).toBeVisible();
});
