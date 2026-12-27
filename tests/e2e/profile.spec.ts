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

test.describe("the artist's time zone", () => {
  test.use({ timezoneId: "America/New_York" });

  test("is suggested from the browser and saved only when the artist presses save", async ({
    page,
  }) => {
    await signInAsNewMember(page, { ownWorkspace: true });
    await page.goto("/settings/profile");
    const zone = page.getByLabel("Your time zone");
    const suggestion = page.getByText("This device is set to America/New York.");
    await expect(suggestion).toBeVisible();
    await expect(zone).toHaveValue("America/New_York");

    // Looking at it, and saving the rest of the profile, changes nothing.
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(suggestion).toBeVisible();

    await zone.selectOption({ label: "Berlin" });
    await page.getByRole("button", { name: "Save time zone" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await expect(zone).toHaveValue("Europe/Berlin");
    await expect(suggestion).toHaveCount(0);

    await page.reload();
    await expect(zone).toHaveValue("Europe/Berlin");
    await expect(suggestion).toHaveCount(0);
  });

  test("asks before it puts a track out", async ({ page }) => {
    const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
    // Kiritimati is 25 hours ahead of Pago Pago, so its today never has begun there.
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Pacific/Kiritimati",
      dateStyle: "short",
    }).format(new Date());
    const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
    const savedZone = async () =>
      (
        await pool.query<{ timezone: string }>("select timezone from workspace where id = $1", [
          workspaceId,
        ])
      ).rows[0]?.timezone;
    try {
      await pool.query("update workspace set timezone = 'Pacific/Pago_Pago' where id = $1", [
        workspaceId,
      ]);
      await pool.query(
        `insert into track (workspace_id, title, status, release_date, release_day_set_at)
         values ($1, 'Night Drive', 'scheduled', $2, now())`,
        [workspaceId, today],
      );
      await page.goto("/settings/profile");
      const zone = page.getByLabel("Your time zone");
      const save = page.getByRole("button", { name: "Save time zone" });
      const question = page.getByRole("group", { name: /This puts Night Drive out now/ });
      await zone.selectOption("Pacific/Kiritimati");
      await save.click();
      await expect(question).toContainText("has already begun in Pacific/Kiritimati");
      await expect(question.getByRole("button", { name: "Not yet" })).toBeInViewport({ ratio: 1 });
      await expect(save).toBeDisabled();
      await question.getByRole("button", { name: "Not yet" }).click();
      await expect(question).toHaveCount(0);
      expect(await savedZone()).toBe("Pacific/Pago_Pago");

      // Picking another zone takes the question away too.
      await save.click();
      await expect(question).toBeVisible();
      await zone.selectOption("Pacific/Honolulu");
      await expect(question).toHaveCount(0);

      await zone.selectOption("Pacific/Kiritimati");
      await save.click();
      await question.getByRole("button", { name: "Yes, change it" }).click();
      await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
      await expect(zone).toHaveValue("Pacific/Kiritimati");
      expect(await savedZone()).toBe("Pacific/Kiritimati");
    } finally {
      await pool.end();
    }
  });
});
