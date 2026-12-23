import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { E2E_DATABASE_URL, E2E_UPLOADS_DIR } from "./config";
import { pulseWav } from "./support/audio";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's own server and database to look at what was stored",
);

const PHONE = { width: 360, height: 640 };
// About 1.4 MB: long enough to watch at a slow connection, quick without one.
const SECONDS = 90;

async function createTrack(page: Page, title: string): Promise<string> {
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  return page.url().split("/").at(-1) ?? "";
}

async function pickFile(page: Page, seconds = SECONDS) {
  await page
    .locator('input[type="file"]:visible')
    .setInputFiles({ name: "master.wav", mimeType: "audio/wav", buffer: pulseWav(seconds) });
}

/** A slow home connection for what the page sends; returns how to speed it up again. */
async function slowUploads(page: Page, bytesPerSecond = 60_000): Promise<() => Promise<void>> {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("Network.enable");
  const limit = (uploadThroughput: number) =>
    devtools.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput,
    });
  await limit(bytesPerSecond);
  return async () => {
    await limit(-1);
  };
}

async function storedAudio(workspaceId: string): Promise<{ rows: number; files: string[] }> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    const { rows } = await pool.query("select id from track_audio where workspace_id = $1", [
      workspaceId,
    ]);
    const files = await readdir(path.join(E2E_UPLOADS_DIR, workspaceId)).catch(() => []);
    return { rows: rows.length, files };
  } finally {
    await pool.end();
  }
}

/** The sender a new campaign asks for; nothing is sent here. */
async function seedSender(workspaceId: string) {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host,
         smtp_port, smtp_security, smtp_username, credentials_encrypted)
       values ($1, 'Studio', 'Robin', 'robin@example.com', 'smtp.example.com', 587,
         'starttls', 'robin@example.com', 'not-used-by-this-spec')`,
      [workspaceId],
    );
  } finally {
    await pool.end();
  }
}

const widgetOf = (page: Page) => page.getByRole("complementary", { name: "Uploads" });
const newsOf = (page: Page, text: string) =>
  page.locator('[aria-live="polite"]').filter({ hasText: text });

test("an upload goes on while the artist uses other pages", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const firstId = await createTrack(page, "Slow Tide");
  const fullSpeed = await slowUploads(page);
  await pickFile(page);
  const widget = widgetOf(page);
  await expect(widget.getByRole("link", { name: "Slow Tide" })).toBeVisible();
  await expect(widget).toContainText("Keep this tab open until it’s done.");
  await expect(newsOf(page, "Uploading Slow Tide.")).toBeAttached();

  // Other pages, and a second file that waits for the first.
  await page.getByRole("link", { name: "Contacts", exact: true }).click();
  await expect(page).toHaveURL(/\/contacts$/);
  const progress = widget.getByRole("progressbar", { name: "Upload of Slow Tide" });
  const before = Number(await progress.getAttribute("aria-valuenow"));
  await expect
    .poll(async () => Number(await progress.getAttribute("aria-valuenow")))
    .toBeGreaterThan(before);
  await page.getByRole("link", { name: "Tracks", exact: true }).click();
  await page.getByRole("link", { name: "New track" }).first().click();
  // Earlier pages stay in the document, hidden, so wait for the new one.
  await expect(page).toHaveURL(/\/tracks\/new$/);
  await page.locator("#title:visible").fill("Second Tide");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  await pickFile(page, 4);
  await expect(page.getByText("Waiting for the other upload to finish…")).toBeVisible();
  await expect(widget.getByRole("listitem").filter({ hasText: "Second Tide" })).toContainText(
    "Waiting",
  );

  // Closing or reloading the tab warns while something is uploading.
  const warnings: string[] = [];
  page.on("dialog", (dialog) => {
    warnings.push(dialog.type());
    void dialog.dismiss();
  });
  await page.reload({ timeout: 2000 }).catch(() => undefined);
  expect(warnings).toEqual(["beforeunload"]);
  await expect(widget).toBeVisible();

  // The second track's page is open: it shows its player by itself when done.
  await fullSpeed();
  await expect(newsOf(page, "Second Tide is uploaded.")).toBeAttached();
  await expect(page.getByRole("slider", { name: "Position in Second Tide" })).toHaveAttribute(
    "aria-valuetext",
    "0:00 of 0:04",
  );
  const first = widget.getByRole("listitem").filter({ hasText: "Slow Tide" });
  await expect(first).toContainText("Uploaded");
  await first.getByRole("link", { name: "Slow Tide" }).click();
  await expect(page).toHaveURL(new RegExp(`/tracks/${firstId}$`));
  await expect(page.getByRole("slider", { name: "Position in Slow Tide" })).toHaveAttribute(
    "aria-valuetext",
    "0:00 of 1:30",
  );
  expect((await storedAudio(workspaceId)).rows).toBe(2);

  // "Uploaded" leaves by itself once nobody points at it, and nothing warns any more.
  await page.mouse.move(600, 10);
  await page.getByRole("heading", { level: 1 }).click();
  await expect(widget).toHaveCount(0, { timeout: 20_000 });
  await page.reload();
  expect(warnings).toEqual(["beforeunload"]);
});

test("a cancelled upload leaves nothing behind", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await createTrack(page, "Never Mind");
  await slowUploads(page);
  await pickFile(page);
  const widget = widgetOf(page);
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect
    .poll(async () => (await storedAudio(workspaceId)).files.filter((name) => /part$/.test(name)))
    .toHaveLength(1);
  await widget.getByRole("button", { name: "Cancel the upload of Never Mind" }).click();
  await expect(widget).toHaveCount(0);
  await expect.poll(() => storedAudio(workspaceId)).toEqual({ rows: 0, files: [] });

  await page.goBack();
  await expect(page.getByText("Choose a file or drop it here")).toBeVisible();
});

test("a failed upload says why, and trying again sends the same file", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  const trackId = await createTrack(page, "Bad Line");
  const fullSpeed = await slowUploads(page);
  await page.route("**/api/tracks/*/audio", (route) => route.abort("connectionreset"));
  await pickFile(page, 4);

  // The track's own page says it under its upload box, and only there.
  const reason = "The upload did not finish. Check your connection and try again.";
  await expect(page.getByRole("alert").filter({ hasText: reason })).toBeVisible();
  const widget = widgetOf(page);
  await expect(widget).toHaveCount(0);

  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(widget).toContainText(reason);
  await page.unroute("**/api/tracks/*/audio");
  await fullSpeed();
  await widget.getByRole("button", { name: "Try to upload Bad Line again" }).press("Enter");
  await expect(newsOf(page, "Bad Line is uploaded.")).toBeAttached();
  await widget.getByRole("link", { name: "Bad Line" }).click();
  await expect(page).toHaveURL(new RegExp(`/tracks/${trackId}$`));
  await expect(page.getByRole("slider", { name: "Position in Bad Line" })).toBeVisible();
});

test("signing out asks before it stops an upload", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await createTrack(page, "Last Call");
  await slowUploads(page);
  await pickFile(page);
  await expect(widgetOf(page)).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  const question = page.getByRole("alertdialog", { name: "Stop the upload?" });
  await question.getByRole("button", { name: "Stay signed in" }).click();
  await expect(question).toHaveCount(0);
  await expect(widgetOf(page)).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await question.getByRole("button", { name: "Stop and sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect.poll(() => storedAudio(workspaceId)).toEqual({ rows: 0, files: [] });
});

test("on a small phone the uploads cover neither the player nor the bars", async ({
  page,
}, testInfo: TestInfo) => {
  const shot = async (name: string) => {
    if (process.env.CAPTURE_SCREENSHOTS === "1") {
      await page.waitForTimeout(800);
      await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
    }
  };
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSender(workspaceId);
  await createTrack(page, "Player Echo");
  await pickFile(page, 20);
  await expect(page.getByRole("slider", { name: "Position in Player Echo" })).toBeVisible();
  await createTrack(page, "A Rather Long Track Title For A Small Phone (Extended Mix)");
  await slowUploads(page, 12_000);
  await pickFile(page);
  const widget = widgetOf(page);
  await expect(widget).toContainText(/[1-9]\d?%/, { timeout: 15_000 });
  await shot("desktop-track-page");

  // Wide screens: in the sidebar's free part, clear of the links and of "Sign out".
  await page.getByRole("link", { name: "Tracks", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await shot("desktop");
  await page.getByRole("button", { name: "Play Player Echo" }).click();
  const mini = page.getByRole("region", { name: "Mini player" });
  await expect(mini).toBeVisible();
  await shot("desktop-mini-player");
  const box = async (target: ReturnType<Page["locator"]>) => {
    const found = await target.boundingBox();
    if (!found) throw new Error("not on the screen");
    return {
      top: found.y,
      bottom: found.y + found.height,
      start: found.x,
      end: found.x + found.width,
    };
  };
  expect((await box(widget)).end).toBeLessThan((await box(mini)).start);
  expect((await box(widget)).bottom).toBeLessThan(
    (await box(page.getByRole("button", { name: "Sign out" }))).top,
  );

  await page.getByRole("link", { name: "Campaigns", exact: true }).click();
  await page.getByRole("link", { name: "New campaign" }).first().click();
  const stepBar = page.locator("[data-step-bar]:visible");
  await expect(stepBar).toBeVisible();
  await shot("desktop-step-bar");

  await page.setViewportSize(PHONE);
  const tabBar = page.getByRole("navigation", { name: "Main" }).last();
  await expect
    .poll(async () => (await box(stepBar)).bottom - (await box(widget)).top)
    .toBeLessThanOrEqual(0);
  expect((await box(widget)).bottom).toBeLessThanOrEqual((await box(mini)).top);
  expect((await box(mini)).bottom).toBeLessThanOrEqual((await box(tabBar)).top);
  expect((await box(widget)).start).toBeGreaterThanOrEqual(0);
  expect((await box(widget)).end).toBeLessThanOrEqual(PHONE.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(PHONE.width);
  await shot("phone-step-bar-mini-player");

  await page.getByRole("link", { name: "Tracks", exact: true }).click();
  await shot("phone-mini-player");
  await mini.getByRole("button", { name: "Close mini player" }).click();
  await expect(mini).toHaveCount(0);
  await expect
    .poll(async () => (await box(widget)).bottom - (await box(tabBar)).top)
    .toBeLessThanOrEqual(0);
  await shot("phone");
});
