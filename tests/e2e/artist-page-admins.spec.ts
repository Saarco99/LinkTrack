import { expect, test } from "@playwright/test";
import { confirmEmail, setPlatformAccess } from "./support/admin";
import { createArtistPage } from "./support/artist-page";
import { signInAsNewMember } from "./support/member";

// The second instance runs with ARTIST_PAGES=admins: the maintainer tries the
// pages on the live server before artists and search engines see them.

test("only the page of an admin is there, and no search engine may list it", async ({
  request,
}) => {
  const artist = await createArtistPage({ secondInstance: true });
  const admin = await createArtistPage({ secondInstance: true, admin: true });
  expect((await request.get(artist.path)).status()).toBe(404);

  const response = await request.get(admin.path);
  expect(response.status()).toBe(200);
  expect(response.headers()["x-robots-tag"]).toContain("noindex");
  expect(await response.text()).toContain('name="robots" content="noindex"');
});

test("an artist sees nothing of it in the app", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  await expect(page.getByRole("link", { name: "Profile", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Artist page" })).toHaveCount(0);
  await page.goto("/settings/artist-page");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  const answer = await page.request.get("/api/artist-page/address?name=nova");
  expect(answer.status()).toBe(404);
});

test("an admin makes a page, and turns it on once the email address is confirmed", async ({
  page,
}) => {
  const { userId } = await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  await setPlatformAccess(userId, { admin: true, twoFactor: false, secondInstance: true });
  await page.goto("/settings/artist-page");
  await page.getByRole("button", { name: "Make my page" }).click();
  await expect(page.getByText("First confirm the email address of your account.")).toBeVisible();
  const turnOn = page.getByRole("button", { name: "Turn on my page" });
  await expect(turnOn).toBeDisabled();

  await confirmEmail(userId, { secondInstance: true });
  await page.reload();
  await turnOn.click();
  await expect(page.getByRole("heading", { name: "Your page is on" })).toBeVisible();
});
