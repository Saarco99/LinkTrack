import { expect, test } from "@playwright/test";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

test("an artist saves the profile with links typed the way people copy them", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/settings/profile");
  await expect(page.getByRole("heading", { level: 1, name: "Artist profile" })).toBeVisible();

  await page.getByLabel("Artist name").fill("Nova Lights");
  await page.getByLabel("SoundCloud").fill("soundcloud.com/nova-lights");

  // Error state: a handle is not a link. The page explains it instead of crashing.
  await page.getByLabel("Instagram").fill("@novalights");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Enter a full link that starts with https://.")).toBeVisible();
  await expect(page.getByLabel("SoundCloud")).toHaveValue("soundcloud.com/nova-lights");

  await page.getByLabel("Instagram").fill("");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Artist name")).toHaveValue("Nova Lights");
  await expect(page.getByLabel("SoundCloud")).toHaveValue("https://soundcloud.com/nova-lights");

  // The new artist name is what Home calls the artist.
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: "Hi, Nova Lights" })).toBeVisible();
});
