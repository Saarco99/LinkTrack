import { expect, test, type Browser, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_MAIL_DATABASE_URL } from "./config";
import { seedListenLinkForTrack } from "./support/listening";
import { signInAsNewMember } from "./support/member";
import { unreadableText } from "./support/readable";

// Runs against the second instance, where plans are on. Fictional data only.

const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 360, height: 740 };
const second = { secondInstance: true } as const;
const SHOTS = process.env.PRO_EXTRAS_SHOTS;

async function query<Row extends object>(text: string, values: unknown[]): Promise<Row[]> {
  const pool = new Pool({ connectionString: E2E_MAIL_DATABASE_URL, max: 1 });
  try {
    return (await pool.query<Row>(text, values)).rows;
  } finally {
    await pool.end();
  }
}

async function newArtist(page: Page) {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true, ...second });
  await query(
    `insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')`,
    [workspaceId],
  );
  const [track] = await query<{ id: string }>(
    `with t as (insert into track (workspace_id, title) values ($1, 'Night Drive') returning id)
     insert into track_audio
       (workspace_id, track_id, storage_key, original_name, content_type, size_bytes, duration_ms)
     select $1, id, $1 || '/' || gen_random_uuid() || '.mp3', 'a.mp3', 'audio/mpeg', 1000, 390000
     from t returning track_id as id`,
    [workspaceId],
  );
  if (!track) throw new Error("could not create the track");
  const { token, linkId } = await seedListenLinkForTrack(workspaceId, track.id, {}, second);
  return { workspaceId, token, linkId };
}

const givePro = (workspaceId: string) =>
  query(
    `insert into workspace_plan_grant (workspace_id, plan, note) values ($1, 'pro', 'Beta tester')`,
    [workspaceId],
  );
const endPlan = (workspaceId: string) =>
  query(
    `update workspace_plan_grant set ends_at = now() - interval '1 minute' where workspace_id = $1`,
    [workspaceId],
  );
const restartPlan = (workspaceId: string) =>
  query(`update workspace_plan_grant set ends_at = null where workspace_id = $1`, [workspaceId]);
const savedExtras = (workspaceId: string) =>
  query<{ questions: unknown[]; press_kit_url: string | null }>(
    `select questions, press_kit_url from listening_extras where workspace_id = $1`,
    [workspaceId],
  );

/** A colourful photo, as a phone would give one. */
async function drawnPhoto(page: Page) {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 800;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    const gradient = context.createLinearGradient(0, 0, 1200, 800);
    gradient.addColorStop(0, "#ffffff");
    gradient.addColorStop(0.5, "#ff7a59");
    gradient.addColorStop(1, "#000000");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 1200, 800);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("no image");
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return { name: "studio.png", mimeType: "image/png", buffer: Buffer.from(bytes) };
}

async function openAsRecipient(browser: Browser, viewport = PHONE) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const refused: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) refused.push(message.text());
  });
  return { page, refused, close: () => context.close() };
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const shot = async (page: Page, name: string) => {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({
    path: SHOTS ? `${SHOTS}/${name}.png` : test.info().outputPath(`${name}.png`),
    fullPage: true,
    animations: "disabled",
  });
};

const headingFont = (page: Page) =>
  page
    .getByRole("heading", { level: 1 })
    .evaluate((element) => getComputedStyle(element).fontFamily);

async function fillExtras(page: Page) {
  await page.getByText("Classic", { exact: true }).click();
  await page.getByLabel("My own picture").check();
  await page.getByLabel("Choose a background picture").setInputFiles(await drawnPhoto(page));
  await expect(page.getByRole("img", { name: "Your background picture" })).toBeVisible();

  await page.getByRole("button", { name: "Add a question" }).click();
  await page.getByLabel("Question 1", { exact: true }).fill("Which radio show would play it?");
  await page.getByRole("button", { name: "Add a question" }).click();
  await page.getByLabel("Question 2", { exact: true }).fill("Which mix?");
  await page.getByLabel("How people answer").nth(1).selectOption("choice");
  await page.getByLabel("Button 1", { exact: true }).fill("Club");
  await page.getByLabel("Button 2", { exact: true }).fill("Radio");

  await page.getByLabel("Press kit link").fill("example.com/press");
  await page.getByRole("button", { name: "Add a released track" }).click();
  await page.getByLabel("Title of track 1").fill("Harbour Lights");
  await page.getByLabel("Link to track 1").fill("https://example.com/harbour");
}

const save = async (page: Page) => {
  await page.getByRole("button", { name: "Save my look" }).click();
  await expect(page.getByText("Saved. All your listening pages use it now")).toBeVisible();
};

test("an artist on Pro adds a font, a picture, questions and links; recipients see them, and they go with the plan", async ({
  page,
  browser,
}) => {
  const { workspaceId, token, linkId } = await newArtist(page);
  await givePro(workspaceId);
  const recipient = await openAsRecipient(browser);
  await recipient.page.goto(`/l/${token}`);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  const pixelFont = await headingFont(recipient.page);

  await page.goto("/settings/look");
  // A link that is not https is caught before anything is sent.
  await page.getByLabel("Press kit link").fill("http://example.com/press");
  await page.getByRole("button", { name: "Save my look" }).click();
  await expect(page.getByText("Enter a full link that starts with https://.")).toBeVisible();
  expect(await savedExtras(workspaceId)).toEqual([]);

  await fillExtras(page);
  const preview = page.getByRole("group", { name: /Preview of your listening page/ });
  await expect(preview.getByText("Which radio show would play it?")).toBeVisible();
  await expect(preview.getByRole("link", { name: "Press kit" })).toBeVisible();
  await shot(page, "editor-desktop");
  await save(page);
  const [saved] = await savedExtras(workspaceId);
  expect(saved?.questions).toHaveLength(2);
  expect(saved?.press_kit_url).toBe("https://example.com/press");

  // The recipient's page, under its own strict CSP.
  await recipient.page.reload();
  expect(await headingFont(recipient.page)).not.toBe(pixelFont);
  const backdrop = recipient.page.locator('img[src^="/artist-background/"]');
  await expect(backdrop).toHaveCount(1);
  await expect
    .poll(() => backdrop.evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  const pressKit = recipient.page.getByRole("link", { name: "Press kit" });
  await expect(pressKit).toHaveAttribute("href", "https://example.com/press");
  await expect(pressKit).toHaveAttribute("target", "_blank");
  await expect(pressKit).toHaveAttribute("rel", "noopener noreferrer");
  await expect(recipient.page.getByRole("link", { name: "Harbour Lights" })).toBeVisible();
  // The usual feedback is still all there, for everyone.
  await expect(recipient.page.getByRole("button", { name: "Send feedback" })).toBeVisible();
  await expect(recipient.page.getByText("Will you play it?")).toBeVisible();

  await recipient.page.getByLabel("Which radio show would play it?").fill("Late Night Drive");
  await recipient.page.getByText("Radio", { exact: true }).click();
  await recipient.page.getByRole("button", { name: "Send answers" }).click();
  await expect(recipient.page.getByText("Thanks, the artist will see your answers.")).toBeVisible();
  expect(await unreadableText(recipient.page)).toEqual([]);
  await expectNoSidewaysScroll(recipient.page);
  await shot(recipient.page, "recipient-extras-phone");
  expect(recipient.refused).toEqual([]);

  // The artist sees the answers in the results and the CSV.
  const [campaign] = await query<{ campaign_id: string; recipient_id: string }>(
    `select r.campaign_id, r.id as recipient_id from listen_link l
       join campaign_recipient r on r.id = l.campaign_recipient_id where l.id = $1`,
    [linkId],
  );
  if (!campaign) throw new Error("no campaign");
  await query(
    `insert into message (workspace_id, campaign_recipient_id, state, sent_at) values ($1, $2, 'sent', now())`,
    [workspaceId, campaign.recipient_id],
  );
  await query(
    `update campaign set subject_template = 'Night Drive', body_template = 'Hi {{first_name}}' where id = $1`,
    [campaign.campaign_id],
  );
  await page.goto(`/campaigns/${campaign.campaign_id}/review`);
  const answers = page.getByRole("region", { name: "Answers to your questions" });
  await expect(answers).toContainText("Which mix?");
  await expect(answers).toContainText("Avery Quinn: Radio");
  await expect(answers).toContainText("Late Night Drive");
  const csv = await (
    await page.request.get(`/api/campaigns/${campaign.campaign_id}/report`)
  ).text();
  const [header = "", row = ""] = csv.split("\r\n");
  expect(header).toContain('"Which radio show would play it?","Which mix?"');
  expect(row).toContain('"Late Night Drive","Radio"');

  // The plan ends: everything extra is gone at once. It comes back with the plan.
  await endPlan(workspaceId);
  await recipient.page.reload();
  await expect(recipient.page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  expect(await headingFont(recipient.page)).toBe(pixelFont);
  await expect(recipient.page.locator('img[src^="/artist-background/"]')).toHaveCount(0);
  await expect(recipient.page.getByRole("button", { name: "Send answers" })).toHaveCount(0);
  await expect(recipient.page.getByRole("link", { name: "Press kit" })).toHaveCount(0);
  await expect(recipient.page.getByRole("button", { name: "Send feedback" })).toBeVisible();
  await page.goto("/settings/look");
  await expect(page.getByText(/They come back when you are on Pro again/)).toBeVisible();
  await expect(page.getByLabel("Question 1", { exact: true })).toHaveValue(
    "Which radio show would play it?",
  );

  await restartPlan(workspaceId);
  await recipient.page.reload();
  await expect(recipient.page.getByRole("button", { name: "Save changes" })).toBeVisible();
  await expect(recipient.page.getByLabel("Which radio show would play it?")).toHaveValue(
    "Late Night Drive",
  );
  await recipient.close();

  // The editor on a small phone.
  await page.setViewportSize(SMALL_PHONE);
  await page.reload();
  await expect(page.getByRole("button", { name: "Save my look" })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await shot(page, "editor-phone");
});

test("on Basic the extras can be tried, saving says it is part of Pro, and a replayed request saves nothing", async ({
  page,
  browser,
}) => {
  await page.setViewportSize(SMALL_PHONE);
  const { workspaceId, token } = await newArtist(page);
  await page.goto("/settings/look");
  await fillExtras(page);
  await page.getByRole("button", { name: "Save my look" }).click();
  const note = page.getByRole("group", { name: "This is part of Pro" });
  await expect(note).toBeFocused();
  await expect(note).toContainText("Nothing was saved");
  await expectNoSidewaysScroll(page);
  await shot(page, "editor-basic-phone");
  expect(await savedExtras(workspaceId)).toEqual([]);

  // The request that works on Pro does nothing with a Basic session.
  const proPage = await (await browser.newContext()).newPage();
  const pro = await newArtist(proPage);
  await givePro(pro.workspaceId);
  await proPage.goto("/settings/look");
  await proPage.getByRole("button", { name: "Add a question" }).click();
  await proPage.getByLabel("Question 1", { exact: true }).fill("Which show?");
  await proPage.getByLabel("Press kit link").fill("https://example.com/press");
  const request = proPage.waitForRequest((sent) => sent.headers()["next-action"] !== undefined);
  await save(proPage);
  const sent = await request;
  expect(await savedExtras(pro.workspaceId)).toHaveLength(1);
  const { "next-action": action = "", "content-type": contentType = "" } = sent.headers();
  const forged = await page.request.post("/settings/look", {
    headers: {
      "next-action": action,
      "content-type": contentType,
      accept: "text/x-component",
      origin: new URL(page.url()).origin,
    },
    data: sent.postDataBuffer() ?? Buffer.alloc(0),
  });
  expect(await forged.text()).toContain("plan_needed");
  expect(await savedExtras(workspaceId)).toEqual([]);
  await proPage.context().close();

  // Extras in the database anyway are not shown either, and answers are not taken.
  await query(
    `insert into listening_extras (workspace_id, questions, press_kit_url) values ($1, $2, 'https://example.com/press')`,
    [
      workspaceId,
      JSON.stringify([
        { id: "0f8fad5b-d9cb-469f-a165-70867728950e", kind: "text", text: "Hidden?" },
      ]),
    ],
  );
  const recipient = await openAsRecipient(browser, SMALL_PHONE);
  await recipient.page.goto(`/l/${token}`);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  await expect(recipient.page.getByText("Hidden?")).toHaveCount(0);
  await expect(recipient.page.getByRole("link", { name: "Press kit" })).toHaveCount(0);
  await expectNoSidewaysScroll(recipient.page);
  await recipient.close();

  await note.getByRole("link", { name: "See the plans" }).click();
  for (const line of [
    "A heading font and a background picture",
    "Up to 3 questions of your own",
    "with your press kit and released tracks",
  ]) {
    await expect(page.getByRole("listitem", { name: "Pro" })).toContainText(line);
    await expect(page.getByRole("listitem", { name: "Basic" })).not.toContainText(line);
  }
});
