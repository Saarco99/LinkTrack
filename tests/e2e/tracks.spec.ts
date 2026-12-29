import { expect, test } from "@playwright/test";
import { seedHeatMap, seedWaveform } from "./support/heat-map";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { pickMoment } from "./support/wheel";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

const DROPBOX_LINK =
  "https://www.dropbox.com/scl/fi/e2e123/night-drive.wav?rlkey=e2e-secret-rlkey&dl=0";

test("an artist adds a track and a private Dropbox link", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.getByRole("link", { name: "Tracks", exact: true }).click();
  // The list arriving replaces the page's first paint, and a click aimed at the
  // old "New track" button would wait for it forever.
  await expect(page.getByText("No tracks yet.", { exact: false })).toBeVisible();
  await page.getByRole("link", { name: "New track" }).click();

  // Error states: the server refuses a missing title, then a highlight past the
  // end, and the form keeps what was typed.
  // The wheel stops at the length, so the length comes after the highlight here.
  await pickMoment(page, "7:00");
  await page.getByLabel("Length").fill("6:30");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page.getByText("This field is required.")).toBeVisible();
  await expect(page.getByLabel("Length")).toHaveValue("6:30");

  await page.getByLabel("Title", { exact: true }).fill("Night Drive");
  await page.getByLabel("Version").fill("Extended Mix");
  await page.getByLabel("BPM").fill("124");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page.getByText("The highlight must be before the end of the track.")).toBeVisible();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Night Drive");

  await pickMoment(page, "2:15");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Night Drive");

  // A SoundCloud profile is not a track; refused before any request to SoundCloud.
  await page.getByLabel("Link", { exact: true }).fill("https://soundcloud.com/nova-lights");
  await page.getByRole("button", { name: "Add link" }).click();
  await expect(
    page.getByText("This SoundCloud link does not point to a single track."),
  ).toBeVisible();

  await page.getByLabel("Link", { exact: true }).fill(DROPBOX_LINK);
  await page.getByRole("button", { name: "Add link" }).click();
  await expect(page.getByText("Link added.")).toBeVisible();
  await expect(page.getByText("dropbox.com/…/night-drive.wav")).toBeVisible();
  await expect(page.getByText("Plays on the listening page")).toBeVisible();
  // The rlkey is as sensitive as the audio: it must never reach the browser.
  expect(await page.content()).not.toContain("e2e-secret-rlkey");

  // An AIFF link gets a warning, but only while it is the one people hear.
  const aiffNote = page.getByText("Many people cannot hear this link.", { exact: false });
  await page.getByLabel("Link", { exact: true }).fill(DROPBOX_LINK.replace(".wav", ".aiff"));
  await page.getByRole("button", { name: "Add link" }).click();
  await expect(page.getByText("dropbox.com/…/night-drive.aiff")).toBeVisible();
  await expect(aiffNote).toHaveCount(0);
  await page.getByRole("button", { name: "Play dropbox.com/…/night-drive.aiff" }).click();
  await expect(aiffNote).toBeVisible();
  await page.getByRole("button", { name: "Remove dropbox.com/…/night-drive.aiff" }).click();
  await expect(aiffNote).toHaveCount(0);

  await page.getByRole("link", { name: "All tracks" }).click();
  const card = page.getByRole("listitem").filter({ hasText: "Night Drive" });
  await expect(card).toContainText("Extended Mix");
  await expect(card).toContainText("1 link");

  await card.getByRole("link", { name: /Night Drive/ }).click();
  await page.getByRole("button", { name: "Archive track" }).click();
  await expect(page.getByText("This track is archived.")).toBeVisible();
  await page.getByRole("link", { name: "All tracks" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Night Drive" })).toHaveCount(0);
  await page.getByRole("link", { name: "Show archived tracks" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Night Drive" })).toBeVisible();
});

test("an AIFF link needs no warning once an uploaded file plays instead", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { trackId } = await seedHeatMap(workspaceId, []);
  await page.goto(`/tracks/${trackId}`);
  await page.getByLabel("Link", { exact: true }).fill(DROPBOX_LINK.replace(".wav", ".aiff"));
  await page.getByRole("button", { name: "Add link" }).click();
  const aiffNote = page.getByText("Many people cannot hear this link.", { exact: false });
  await expect(aiffNote).toBeVisible();

  await seedWaveform(workspaceId, trackId);
  await page.reload();
  await expect(page.getByText("dropbox.com/…/night-drive.aiff")).toBeVisible();
  await expect(aiffNote).toHaveCount(0);
});

test("an artist saves the profile used in messages", async ({ page }) => {
  await signInAsNewMember(page);
  await page.getByRole("link", { name: "Profile", exact: true }).click();

  await page.getByLabel("Artist name").fill("Nova Lights");
  await page.getByLabel("SoundCloud").fill("https://www.instagram.com/nova.lights");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(
    page.getByText("This link points to a different site than the field's name."),
  ).toBeVisible();

  await page.getByLabel("SoundCloud").fill("https://soundcloud.com/nova-lights");
  await page.getByLabel("Signature").fill("Nova");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("SoundCloud")).toHaveValue("https://soundcloud.com/nova-lights");
  await expect(page.getByLabel("Signature")).toHaveValue("Nova");
});
