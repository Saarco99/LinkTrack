import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { pulseWav } from "./support/audio";
import { readListenLink, seedListenLink, seedListenLinkForTrack } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's own server: the spec seeds links for files that server stored",
);

test("a recipient gives feedback to unlock a tagged download of the upload", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill("Tide Line");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  const trackId = page.url().split("/").at(-1) ?? "";
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "tide.wav", mimeType: "audio/wav", buffer: pulseWav(2) });
  await expect(page.getByRole("slider", { name: "Position in Tide Line" })).toBeVisible();

  const { token, linkId } = await seedListenLinkForTrack(workspaceId, trackId, {
    allowDownload: true,
    feedbackBeforeDownload: true,
  });
  const recipient = await browser.newContext();
  const listener = await recipient.newPage();
  await listener.goto(`/l/${token}`);

  // Locked until the recipient rates the track and comments.
  await expect(
    listener.getByText("Rate the track and leave a comment to unlock the download."),
  ).toBeVisible();
  await expect(listener.getByRole("link", { name: "Download" })).toHaveCount(0);

  await listener.locator('label[for="rating-5"]').click();
  await listener.getByLabel("Comment").fill("Lovely pads in the break.");
  await listener.getByRole("button", { name: "Send feedback" }).click();
  await expect(listener.getByText("Thank you. Your feedback was saved.")).toBeVisible();

  const download = listener.getByRole("link", { name: "Download" });
  await expect(download).toBeVisible();
  const [file] = await Promise.all([listener.waitForEvent("download"), download.click()]);
  expect(file.suggestedFilename()).toBe("Tide Line.wav");
  const bytes = await readFile((await file.path()) ?? "");
  expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
  expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8);
  // The tag chunk sits at the end, after the untouched audio.
  expect(bytes.includes(Buffer.from("id3 "))).toBe(true);
  expect(bytes.includes(Buffer.from("Tide Line"))).toBe(true);
  expect(bytes.length).toBeGreaterThan(pulseWav(2).length);

  // Sending feedback renders the page again; the download still belongs to the visit.
  expect((await readListenLink(linkId)).link).toMatchObject({ downloads: 1, sessions: 1 });
  await recipient.close();
});

test("a link whose plays are used up shows a note instead of the player", async ({ page }) => {
  const { token } = await seedListenLink("open", { playLimit: 2, plays: 2 });
  await page.goto(`/l/${token}`);
  await expect(page.getByText("You have used every play of this promo.")).toBeVisible();
  await expect(page.getByRole("slider")).toHaveCount(0);
  // Feedback still works.
  await expect(page.getByRole("button", { name: "Send feedback" })).toBeVisible();
  const audio = await page.request.get(`/l/${token}/audio?copy=1`);
  expect(audio.status()).toBe(404);
});

test("nobody can tell a closed link from one that never was", async ({ request }) => {
  const answer = async (token: string) => {
    const response = await request.get(`/l/${token}`);
    const nonce = /nonce="([^"]+)"/.exec(await response.text())?.[1] ?? "no nonce";
    const html = (await response.text())
      .replaceAll(token, "TOKEN")
      .replaceAll(nonce, "NONCE")
      // Next.js also writes a random name for the request into every page.
      .replaceAll(/\\"[\w-]{21}[vm]\\"/g, "REQUEST");
    expect(html).toContain("This link is not available");
    // The pieces of a page arrive in no fixed order, so what is in it counts.
    return { status: response.status(), words: [...new Set(html.match(/[\w-]{5,}/g))].sort() };
  };
  const never = await answer(randomBytes(16).toString("base64url"));
  expect(await answer((await seedListenLink("revoked")).token)).toEqual(never);
  expect(await answer((await seedListenLink("expired")).token)).toEqual(never);
});
