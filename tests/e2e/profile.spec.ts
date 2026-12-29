import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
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

test("a bio with text waits until the page is ready, so nothing typed is lost", async ({
  page,
}) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/settings/profile");
  await page.getByLabel("Artist name").fill("Nova Lights");
  await page.getByLabel("Short bio").fill("Deep house from the coast.");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  // Holds the page's scripts back, like a slow phone: the bio is on screen
  // before React takes over, and React would put its starting text back.
  let release = () => {};
  const scriptsHeld = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/_next\/static\/.+\.js(?:\?|$)/, async (route) => {
    await scriptsHeld;
    await route.continue();
  });
  await page.goto("/settings/profile", { waitUntil: "commit" });
  const bio = page.getByLabel("Short bio");
  await expect(bio).toHaveValue("Deep house from the coast.");
  await expect(bio).not.toBeEditable();
  // An empty box keeps what is typed, so it never waits.
  await expect(page.getByLabel("Signature")).toBeEditable();

  release();
  await expect(bio).toBeEditable();
  await bio.fill("Deep house and disco from the coast.");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await page.unroute(/\/_next\/static\/.+\.js(?:\?|$)/);
  await page.reload();
  await expect(bio).toHaveValue("Deep house and disco from the coast.");
});

test.describe("the artist's clock", () => {
  test.use({ timezoneId: "America/New_York" });

  test("follows the device by itself, and no release day moves with it", async ({ page }) => {
    const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
    const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
    const savedZone = async () =>
      (
        await pool.query<{ timezone: string }>("select timezone from workspace where id = $1", [
          workspaceId,
        ])
      ).rows[0]?.timezone;
    const setZone = (zone: string) =>
      pool.query("update workspace set timezone = $2 where id = $1", [workspaceId, zone]);
    try {
      await expect.poll(savedZone).toBe("America/New_York");
      await page.goto("/settings/profile");
      await expect(page.getByLabel("Signature")).toBeVisible();
      await expect(page.getByRole("main")).not.toContainText(/time zone|UTC|New York/i);

      // A trip: the clock moves along.
      await setZone("Europe/Berlin");
      await page.reload();
      await expect.poll(savedZone).toBe("America/New_York");

      // While a release day waits, it keeps the clock the day was set with.
      await setZone("Europe/Berlin");
      await pool.query(
        `insert into track (workspace_id, title, status, release_date, release_day_set_at)
         values ($1, 'Night Drive', 'scheduled', current_date + 30, now())`,
        [workspaceId],
      );
      const told = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" && response.url().endsWith("/settings/profile"),
      );
      await page.reload();
      await told;
      expect(await savedZone()).toBe("Europe/Berlin");
    } finally {
      await pool.end();
    }
  });
});
