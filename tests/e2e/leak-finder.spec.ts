import { readFile } from "node:fs/promises";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { noiseWav } from "../marks/generated-sound";
import { seedWaitingLeakCheck } from "./support/leaks";
import { seedListenLinkForRelease, seedListenLinkForTrack } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { releaseOf, shot } from "./support/releases";

// The suite's own server has stand-ins for the marking programs. Against a
// Docker instance (E2E_EXTERNAL_BASE_URL) the same specs use the real ones,
// which need 30 seconds of real sound and take their time.
test.skip(!canReachDatabase, "needs the e2e database to sign in");
test.setTimeout(240_000);

const external = !!process.env.E2E_EXTERNAL_BASE_URL;
const RESULT = { timeout: 180_000 };

async function addTrack(page: Page, title: string, sound: Buffer): Promise<string> {
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "master.wav", mimeType: "audio/wav", buffer: sound });
  await expect(page.getByRole("slider", { name: `Position in ${title}` })).toBeVisible();
  return page.url().split("/").at(-1) ?? "";
}

/** Presses Download as the recipient and returns what they get. */
async function downloadAsRecipient(browser: Browser, token: string): Promise<Buffer> {
  const context = await browser.newContext();
  const listener = await context.newPage();
  await listener.goto(`/l/${token}`);
  await expect(
    listener.getByText("Your download carries an inaudible mark that is unique to you."),
  ).toBeVisible();
  // The page's first beacon starts the visit that the download counts in.
  await listener.waitForTimeout(1000);
  const [file] = await Promise.all([
    listener.waitForEvent("download", RESULT),
    listener.getByRole("link", { name: "Download" }).click(),
  ]);
  const bytes = await readFile((await file.path()) ?? "");
  await context.close();
  return bytes;
}

/** The page asks for the latest check once its script runs: from then on it takes files. */
async function openLeaks(page: Page) {
  await Promise.all([page.waitForResponse("**/api/leaks"), page.goto("/leaks")]);
}

const dropFile = (page: Page, name: string, buffer: Buffer) =>
  page.locator('input[type="file"]').setInputFiles({ name, mimeType: "audio/wav", buffer });

test("a leaked download names the person whose copy it was, only in that workspace", async ({
  page,
  browser,
}) => {
  const master = noiseWav(30);
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const trackId = await addTrack(page, "Night Ferry", master);
  const { token } = await seedListenLinkForTrack(workspaceId, trackId, { allowDownload: true });
  const leaked = await downloadAsRecipient(browser, token);
  expect(leaked.subarray(0, 4).toString()).toBe("RIFF");

  await page.goto("/tracks");
  await page.getByRole("main").getByRole("link", { name: "Find the leak" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Find the leak" })).toBeVisible();
  await dropFile(page, "found-online.wav", leaked);
  await expect(page.getByRole("heading", { name: "Match found" })).toBeVisible(RESULT);
  const result = page.getByRole("region", { name: "Find the leak" });
  await expect(result).toContainText(
    /This file came from Avery Quinn’s copy of Night Ferry, first downloaded on .+ at .+\./,
  );
  await expect(result).toContainText("The link may have been forwarded, so ask before you accuse.");

  // The result is still there after leaving the page.
  await page.goto("/tracks");
  await openLeaks(page);
  await expect(page.getByRole("heading", { name: "Match found" })).toBeVisible();
  await page.getByRole("link", { name: "Avery Quinn" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Avery Quinn" })).toBeVisible();

  // The original carries no mark.
  await openLeaks(page);
  await dropFile(page, "master.wav", master);
  await expect(page.getByRole("heading", { name: "No mark found" })).toBeVisible(RESULT);

  // Another artist who marked files too learns nothing about this one.
  const other = await (await browser.newContext()).newPage();
  const stranger = await signInAsNewMember(other, { ownWorkspace: true });
  const otherTrack = await addTrack(other, "Harbor Glass", noiseWav(30, { seed: 2 }));
  const otherLink = await seedListenLinkForTrack(stranger.workspaceId, otherTrack, {
    allowDownload: true,
  });
  await downloadAsRecipient(browser, otherLink.token);
  await openLeaks(other);
  await dropFile(other, "found-online.wav", leaked);
  await expect(other.getByRole("heading", { name: "No mark found" })).toBeVisible(RESULT);
  await expect(other.getByText("Avery Quinn")).toHaveCount(0);
  await other.context().close();
});

test("a leaked track of a release names the person and the right track", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const trackIds = [
    await addTrack(page, "Night Ferry", noiseWav(30)),
    await addTrack(page, "Harbor Glass", noiseWav(30, { seed: 2 })),
  ];
  const releaseId = await releaseOf(workspaceId, "Harbour Lights EP", trackIds);
  const { token } = await seedListenLinkForRelease(workspaceId, releaseId, {
    allowDownload: true,
  });

  const context = await browser.newContext();
  const listener = await context.newPage();
  await listener.goto(`/l/${token}`);
  await expect(
    listener.getByText("Your downloads carry an inaudible mark that is unique to you."),
  ).toBeVisible();
  const [file] = await Promise.all([
    listener.waitForEvent("download", RESULT),
    listener.getByRole("link", { name: "Download Harbor Glass" }).click(),
  ]);
  const leaked = await readFile((await file.path()) ?? "");
  await context.close();

  await openLeaks(page);
  await dropFile(page, "found-online.wav", leaked);
  await expect(page.getByRole("heading", { name: "Match found" })).toBeVisible(RESULT);
  await expect(page.getByRole("region", { name: "Find the leak" })).toContainText(
    /This file came from Avery Quinn’s copy of Harbor Glass, first downloaded on .+ at .+\./,
  );
  await shot(page, "11-leak-names-person-and-track");
});

test("the leak finder is in the side menu, and on Home on phones", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  const menu = page.getByRole("navigation", { name: "Main" });
  const entry = menu.getByRole("link", { name: "Find the leak" });
  const onHome = page.getByRole("main").getByRole("link", { name: /^Find the leak/ });
  await expect(onHome).toBeHidden();
  await entry.click();
  await expect(page).toHaveURL(/\/leaks$/);
  await expect(page.getByRole("heading", { level: 1, name: "Find the leak" })).toBeVisible();
  await expect(entry).toHaveAttribute("aria-current", "page");
  await page.screenshot({ path: test.info().outputPath("menu-desktop.png") });

  // The narrowest common phone: the tab bar keeps its six tabs.
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/dashboard");
  await expect(menu.getByRole("link")).toHaveCount(6);
  await expect(onHome).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: test.info().outputPath("home-phone.png"), fullPage: true });
  await onHome.click();
  await expect(page).toHaveURL(/\/leaks$/);
});

test("a check that stopped halfway says so, and asks for the file again", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const check = await seedWaitingLeakCheck(workspaceId, "found-online.wav");
  await openLeaks(page);
  await expect(page.getByText("Looking for a mark…")).toBeVisible();
  await check.giveUp();
  await expect(
    page.getByText(
      "The check was interrupted, so there is no answer. Please drop the file in again.",
    ),
  ).toBeVisible();
  await expect(page.getByText("found-online.wav")).toBeVisible();
  await expect(page.getByLabel("Choose the leaked file or drop it here")).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath("interrupted.png") });
});

test("a page that cannot get the check's answer stops asking, and says so", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const check = await seedWaitingLeakCheck(workspaceId, "found-online.wav");
  try {
    let asked = 0;
    // As when the server breaks, the artist is signed out or marks were turned off.
    await page.route("**/api/leaks?check=*", (route) => {
      asked += 1;
      return route.fulfill({ status: 500, json: {} });
    });
    await openLeaks(page);
    await expect(
      page.getByText("This page lost touch with the check, so it stopped waiting for it."),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Looking for a mark…")).toBeHidden();
    const stoppedAt = asked;
    await page.waitForTimeout(5_000);
    expect(asked).toBe(stoppedAt);
  } finally {
    await check.giveUp();
  }
});

test("a file that is not audio is refused with a way forward", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await openLeaks(page);
  await dropFile(page, "notes.wav", Buffer.from("These are my notes, not a song."));
  await expect(page.getByText(/This file is not a WAV, MP3, FLAC, AIFF or OGG\./)).toBeVisible();
});

test("when a copy cannot be made, the recipient is asked to try again and gets no file", async ({
  page,
  browser,
}) => {
  test.skip(external, "only the stand-in program can be made to fail");
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const sound = noiseWav(2);
  sound.write("BROKEN-SOUND", 400);
  const trackId = await addTrack(page, "Salt Road", sound);
  const { token } = await seedListenLinkForTrack(workspaceId, trackId, { allowDownload: true });
  const context = await browser.newContext();
  const listener = await context.newPage();
  await listener.goto(`/l/${token}`);
  await listener.getByRole("link", { name: "Download" }).click();
  await expect(listener.getByRole("heading", { name: "Your download is not ready" })).toBeVisible();
  await expect(listener.getByText("Please try again in a minute.")).toBeVisible();
  await listener.getByRole("link", { name: "Back to the listening page" }).click();
  await expect(listener.getByRole("heading", { name: "Salt Road" })).toBeVisible();
  // A program that resumes a download gets a refusal it understands.
  const resumed = await listener.request.get(`/l/${token}/download`, {
    headers: { accept: "*/*" },
    maxRedirects: 0,
  });
  expect(resumed.status()).toBe(503);
  expect(resumed.headers()["retry-after"]).toBe("60");
  await context.close();

  // The same trouble while looking for a mark never reads as "no mark".
  await openLeaks(page);
  const other = noiseWav(2);
  other.write("BROKEN-SOUND", 400);
  await dropFile(page, "broken.wav", other);
  await expect(
    page.getByText(/This file could not be read, so there is no answer\./),
  ).toBeVisible();
});
