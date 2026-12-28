import { expect, test, type Browser, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_MAIL_DATABASE_URL } from "./config";
import { seedListenLinkForRelease, seedListenLinkForTrack } from "./support/listening";
import { hidePreview, showPreview } from "./support/phone-preview";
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

async function addTrack(workspaceId: string, title: string): Promise<string> {
  const [track] = await query<{ id: string }>(
    `with t as (insert into track (workspace_id, title) values ($1, $2) returning id)
     insert into track_audio
       (workspace_id, track_id, storage_key, original_name, content_type, size_bytes, duration_ms)
     select $1, id, $1 || '/' || gen_random_uuid() || '.mp3', 'a.mp3', 'audio/mpeg', 1000, 390000
     from t returning track_id as id`,
    [workspaceId, title],
  );
  if (!track) throw new Error("could not create the track");
  return track.id;
}

async function newArtist(page: Page) {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true, ...second });
  await query(
    `insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')`,
    [workspaceId],
  );
  const trackId = await addTrack(workspaceId, "Night Drive");
  const { token, linkId } = await seedListenLinkForTrack(workspaceId, trackId, {}, second);
  return { workspaceId, trackId, token, linkId };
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
const savedWords = (workspaceId: string) =>
  query<{ words: Record<string, string> }>(
    `select words from listening_words where workspace_id = $1`,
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

const WORDS = {
  "The question": "Gonna spin it?",
  "The “yes” button": "Spinning it",
  "The “maybe” button": "Later",
  "The “no” button": "Pass",
  "The feedback heading": "Tell me more",
  "The comment label": "Notes",
};

async function fillExtras(page: Page) {
  await page.getByText("Classic", { exact: true }).click();
  await page.getByLabel("My own picture").check();
  await page.getByLabel("Choose a background picture").setInputFiles(await drawnPhoto(page));
  await expect(page.getByRole("img", { name: "Your background picture" })).toBeVisible();
  for (const [label, word] of Object.entries(WORDS)) await page.getByLabel(label).fill(word);
}

const save = async (page: Page) => {
  await page.getByRole("button", { name: "Save my look" }).click();
  await expect(page.getByText("Saved. All your listening pages use it now")).toBeVisible();
};

test("an artist on Pro adds a font, a picture and their own words; recipients see them, the meaning stays, and they go with the plan", async ({
  page,
  browser,
}) => {
  const { workspaceId, trackId, token, linkId } = await newArtist(page);
  await givePro(workspaceId);
  const recipient = await openAsRecipient(browser);
  await recipient.page.goto(`/l/${token}`);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  const pixelFont = await headingFont(recipient.page);

  await page.goto("/settings/look");
  // Each empty box shows the page's own words.
  await expect(page.getByLabel("The “yes” button")).toHaveAttribute("placeholder", "I'll play it");
  await expect(page.getByLabel("The question")).toHaveAttribute("maxlength", "80");
  // Markup is caught before anything is sent.
  await page.getByLabel("The “yes” button").fill("<b>Yes</b>");
  await page.getByRole("button", { name: "Save my look" }).click();
  await expect(page.getByText("Use plain words on one line, without < or >.")).toBeVisible();
  expect(await savedWords(workspaceId)).toEqual([]);

  await fillExtras(page);
  const preview = page.getByRole("group", { name: /Preview of your listening page/ });
  await expect(preview.getByText("Gonna spin it?")).toBeVisible();
  await expect(preview.getByRole("button", { name: "Spinning it" })).toBeVisible();
  await expect(preview.getByRole("heading", { name: "Tell me more" })).toBeVisible();
  await expect(preview.getByLabel("Notes")).toBeVisible();
  // A box left empty keeps the usual words.
  await expect(preview.getByText("Rating", { exact: true })).toBeVisible();
  await shot(page, "editor-desktop");
  await save(page);
  const [saved] = await savedWords(workspaceId);
  expect(saved?.words).toEqual({
    question: "Gonna spin it?",
    yes: "Spinning it",
    maybe: "Later",
    no: "Pass",
    feedbackHeading: "Tell me more",
    comment: "Notes",
  });

  // The recipient's page, under its own strict CSP.
  await recipient.page.reload();
  expect(await headingFont(recipient.page)).not.toBe(pixelFont);
  const backdrop = recipient.page.locator('img[src^="/artist-background/"]');
  await expect(backdrop).toHaveCount(1);
  await expect
    .poll(() => backdrop.evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await expect(recipient.page.getByText("Gonna spin it?")).toBeVisible();
  await expect(recipient.page.getByText("Will you play it?")).toHaveCount(0);
  await expect(recipient.page.getByRole("heading", { name: "Tell me more" })).toBeVisible();
  for (const name of ["Later", "Pass"]) {
    await expect(recipient.page.getByRole("button", { name })).toBeVisible();
  }

  // Only the words changed: the button still means yes.
  await recipient.page.getByRole("button", { name: "Spinning it" }).click();
  await expect(recipient.page.getByText("Thanks, the artist will see your answer.")).toBeVisible();
  await recipient.page.getByLabel("Notes").fill("Big room weapon");
  await recipient.page.getByRole("button", { name: "Send feedback" }).click();
  await expect(recipient.page.getByText("Thank you. Your feedback was saved.")).toBeVisible();
  const [feedback] = await query<{ will_play: string; comment: string }>(
    `select will_play, comment from feedback where listen_link_id = $1`,
    [linkId],
  );
  expect(feedback).toEqual({ will_play: "yes", comment: "Big room weapon" });
  expect(await unreadableText(recipient.page)).toEqual([]);
  await expectNoSidewaysScroll(recipient.page);
  await shot(recipient.page, "recipient-words-phone");
  expect(recipient.refused).toEqual([]);

  // The results keep the usual words for the meaning.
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
  const csv = await (
    await page.request.get(`/api/campaigns/${campaign.campaign_id}/report`)
  ).text();
  const [header = "", row = ""] = csv.split("\r\n");
  const willPlayAt = header.split(",").indexOf('"Will play"');
  expect(willPlayAt).toBeGreaterThan(-1);
  expect(row.split(",")[willPlayAt]).toBe('"Yes"');
  expect(csv).not.toContain("Spinning it");

  // An EP page uses the same words on every track's buttons.
  const [release] = await query<{ id: string }>(
    `insert into release (workspace_id, title) values ($1, 'Harbour Lights EP') returning id`,
    [workspaceId],
  );
  if (!release) throw new Error("could not create the release");
  for (const [index, id] of [trackId, await addTrack(workspaceId, "Slow Tide")].entries()) {
    await query(
      `insert into release_track (workspace_id, release_id, track_id, position) values ($1, $2, $3, $4)`,
      [workspaceId, release.id, id, index + 1],
    );
  }
  const ep = await seedListenLinkForRelease(workspaceId, release.id, {}, second);
  await recipient.page.goto(`/l/${ep.token}`);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toHaveText("Harbour Lights EP");
  await expect(recipient.page.getByRole("button", { name: "Spinning it" })).toHaveCount(2);
  await expect(recipient.page.getByRole("heading", { name: "Tell me more" })).toBeVisible();
  await expectNoSidewaysScroll(recipient.page);
  await shot(recipient.page, "recipient-words-ep-phone");

  // The plan ends: the usual words are back at once. Saved words return with the plan.
  await endPlan(workspaceId);
  await recipient.page.goto(`/l/${token}`);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  expect(await headingFont(recipient.page)).toBe(pixelFont);
  await expect(recipient.page.locator('img[src^="/artist-background/"]')).toHaveCount(0);
  await expect(recipient.page.getByText("Will you play it?")).toBeVisible();
  await expect(recipient.page.getByRole("button", { name: "I'll play it" })).toBeVisible();
  await expect(recipient.page.getByRole("heading", { name: "Your feedback" })).toBeVisible();
  await expect(recipient.page.getByText("Gonna spin it?")).toHaveCount(0);
  await page.goto("/settings/look");
  await expect(page.getByText(/Yours come back when you are on Pro or Max again/)).toBeVisible();
  await expect(page.getByLabel("The “yes” button")).toHaveValue("Spinning it");

  await restartPlan(workspaceId);
  await recipient.page.reload();
  await expect(recipient.page.getByRole("button", { name: "Spinning it" })).toBeVisible();
  // A closed link always has the usual words.
  await query(`update listen_link set revoked_at = now() where id = $1`, [linkId]);
  await recipient.page.reload();
  await expect(recipient.page.getByText("Gonna spin it?")).toHaveCount(0);
  await recipient.close();

  // The editor on a small phone.
  await page.setViewportSize(SMALL_PHONE);
  await page.reload();
  await expect(page.getByRole("button", { name: "Save my look" })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await shot(page, "editor-phone");
  await page.getByRole("group", { name: "Words on your page" }).screenshot({
    path: SHOTS
      ? `${SHOTS}/editor-words-phone.png`
      : test.info().outputPath("editor-words-phone.png"),
    animations: "disabled",
  });
});

test("on Basic the words can be tried, a note says that saving is available on Pro, and a replayed request saves nothing", async ({
  page,
  browser,
}) => {
  await page.setViewportSize(SMALL_PHONE);
  const { workspaceId, token } = await newArtist(page);
  await page.goto("/settings/look");
  await page.getByLabel("The “no” button").fill("Pass");
  const preview = page.getByRole("group", { name: /Preview of your listening page/ });
  await showPreview(page);
  await expect(preview.getByRole("button", { name: "Pass" })).toBeVisible();
  await hidePreview(page);
  await expect(page.getByLabel("The “no” button")).toHaveValue("Pass");
  // No button that would only refuse: a note in its place says what saving needs.
  await expect(page.getByRole("button", { name: "Save my look" })).toHaveCount(0);
  const note = page.getByRole("group", { name: "Available on Pro and Max" });
  await expect(note).toContainText("What you change here is only a preview.");
  await expectNoSidewaysScroll(page);
  await shot(page, "editor-basic-phone");
  expect(await savedWords(workspaceId)).toEqual([]);

  // The request that works on Pro does nothing with a Basic session.
  const proPage = await (await browser.newContext()).newPage();
  const pro = await newArtist(proPage);
  await givePro(pro.workspaceId);
  await proPage.goto("/settings/look");
  await proPage.getByLabel("The “no” button").fill("Pass");
  const request = proPage.waitForRequest((sent) => sent.headers()["next-action"] !== undefined);
  await save(proPage);
  const sent = await request;
  expect(await savedWords(pro.workspaceId)).toHaveLength(1);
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
  expect(await savedWords(workspaceId)).toEqual([]);
  await proPage.context().close();

  // Words in the database anyway are not shown either.
  await query(`insert into listening_words (workspace_id, words) values ($1, $2)`, [
    workspaceId,
    JSON.stringify({ no: "Hidden pass" }),
  ]);
  const recipient = await openAsRecipient(browser, SMALL_PHONE);
  await recipient.page.goto(`/l/${token}`);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  await expect(recipient.page.getByRole("button", { name: "Not for me" })).toBeVisible();
  await expect(recipient.page.getByText("Hidden pass")).toHaveCount(0);
  await expectNoSidewaysScroll(recipient.page);
  await recipient.close();

  await note.getByRole("link", { name: "See the plans" }).click();
  for (const line of [
    "A heading font and a background picture",
    "Your own words for the question, the buttons and the feedback labels",
  ]) {
    await expect(page.getByRole("listitem", { name: "Pro" })).toContainText(line);
    await expect(page.getByRole("listitem", { name: "Basic" })).not.toContainText(line);
  }
});
