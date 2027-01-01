import { expect, test } from "@playwright/test";
import { setPlatformAccess } from "./support/admin";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { PHONE } from "./support/screens";

// The first instance has no track pool, and private pools for admins and
// testers only (playwright.config.ts). Fictional people and example.com addresses.

test.skip(!canReachDatabase, "needs the suite's isolated database to seed accounts");

test("an artist who tries private pools has them without the pool for everybody", async ({
  page,
  browser,
}) => {
  const maker = await signInAsNewMember(page, { ownWorkspace: true, emailVerified: true });
  await setPlatformAccess(maker.userId, { admin: true, twoFactor: false });
  await page.setViewportSize(PHONE);
  await page.goto("/dashboard");
  await page.getByRole("banner").getByRole("link", { name: "Private pools" }).click();
  await expect(page.getByRole("heading", { name: "Tell us who you are" })).toBeVisible();
  await page.getByLabel("I am a").selectOption({ label: "Producer" });
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Private pools", level: 1 })).toBeVisible();
  // Nothing of the pool is there.
  const places = page.getByRole("navigation", { name: "Pool" });
  await expect(places.getByRole("link", { name: "Private" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(places.getByRole("link", { name: /Feed|Saved/ })).toHaveCount(0);
  await page.goto("/pool");
  await expect(page).toHaveURL(/\/pool\/private$/);

  await page.getByRole("link", { name: "New private pool" }).click();
  await page.getByLabel("Name of the pool").fill("Test Crew");
  await page.getByRole("button", { name: "Make the pool" }).click();
  await page.getByRole("button", { name: "Make an invitation link" }).click();
  const url = await page.getByLabel("Invitation link").inputValue();

  // Somebody who is not on the list reads why the link does nothing for them.
  const context = await browser.newContext({ viewport: PHONE });
  const stranger = await context.newPage();
  await stranger.goto(url);
  await expect(stranger.getByText("Private pools are still being tried out.")).toBeVisible();
  const { email } = await signInAsNewMember(stranger, { ownWorkspace: true, emailVerified: true });
  await expect(stranger.getByRole("button", { name: /^Menu for/ })).toBeVisible();
  await expect(stranger.getByRole("link", { name: "Private pools" })).toHaveCount(0);
  await stranger.goto(url);
  await expect(
    stranger.getByRole("heading", { name: "You cannot join with this account" }),
  ).toBeVisible();
  await expect(stranger.getByText(`${email}, is not on the list`)).toBeVisible();
  await expect(stranger.getByRole("button", { name: "Join the pool" })).toHaveCount(0);
  for (const path of ["/pool/private", "/pool/private/new"]) {
    await stranger.goto(path);
    await expect(stranger.getByText("Page not found").first(), path).toBeVisible();
  }
  // Signed out, they are back at the invitation, for another account.
  await stranger.goto(url);
  await stranger.getByRole("button", { name: "Sign out" }).click();
  await expect(stranger.getByRole("button", { name: "I have an account" })).toBeVisible();
  await expect(stranger).toHaveURL(url);
  await context.close();
});
