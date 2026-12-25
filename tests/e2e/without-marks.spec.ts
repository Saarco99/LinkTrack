import { expect, test } from "@playwright/test";
import { signInAsNewMember } from "./support/member";

// Runs against the second instance, which has no marking programs and has plans on.

test("a server that cannot mark downloads never says it does", async ({ page }) => {
  for (const path of [
    "/",
    "/features",
    "/guide",
    "/privacy",
    "/send-tracks-to-djs",
    "/see-who-listened",
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: /leak|marks in downloads/i })).toHaveCount(0);
  }
  // The page about leaks is not there, not linked and not in the sitemap.
  await page.goto("/");
  await expect(
    page.getByRole("region", { name: "Questions artists ask" }).getByRole("link"),
  ).toHaveCount(2);
  await page.goto("/find-who-leaked-a-track");
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  const sitemap = await (await page.request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("/see-who-listened</loc>");
  expect(sitemap).not.toContain("leaked");
  await page.goto("/features");
  await expect(
    page.getByText("No hidden mark in downloads to trace leaks on this server."),
  ).toBeVisible();
});

test("a server that cannot mark downloads has no way to the leak finder", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["/dashboard", "/tracks"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      // The menu arrives with the signed-in member, after the page's first bytes.
      await expect(
        page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Contacts" }),
      ).toBeVisible();
      await expect(page.locator('a[href="/leaks"]')).toHaveCount(0);
    }
  }
  await page.goto("/help");
  const contents = page.getByRole("navigation", { name: "In this guide" });
  await expect(contents.getByRole("link", { name: "Find out whose copy leaked" })).toHaveCount(0);
  // Where plans are on, the guide explains them, and says that nothing is on sale.
  await contents.getByRole("link", { name: "Your plan and storage" }).click();
  const plan = page.getByRole("region", { name: /Your plan and storage/ });
  await expect(plan).toBeInViewport();
  await expect(plan).toContainText("not on sale yet");
  expect(await plan.innerText()).not.toMatch(/[$€£]|per month/i);
});
