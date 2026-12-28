import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { Pool } from "pg";
import { generateListenToken } from "@/server/crypto/tokens";
import { E2E_MAIL_DATABASE_URL } from "./config";
import { seedListenLinkForRelease, seedListenLinkForTrack } from "./support/listening";
import { hidePreview, showPreview } from "./support/phone-preview";
import { signInAsNewMember } from "./support/member";
import { unreadableText } from "./support/readable";

// Runs against the second instance, where plans are on.

const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 360, height: 740 };
const second = { secondInstance: true } as const;

async function query<Row extends object>(text: string, values: unknown[]): Promise<Row[]> {
  const pool = new Pool({ connectionString: E2E_MAIL_DATABASE_URL, max: 1 });
  try {
    return (await pool.query<Row>(text, values)).rows;
  } finally {
    await pool.end();
  }
}

async function addTrack(workspaceId: string, title: string): Promise<string> {
  const peaks = Array.from({ length: 800 }, (_, index) =>
    Number((0.55 + 0.4 * Math.sin(index / 7) * Math.cos(index / 41)).toFixed(3)),
  );
  // The row only: the page draws the waveform, and nothing here plays the file.
  const [row] = await query<{ id: string }>(
    `with t as (insert into track (workspace_id, title, version, bpm, musical_key)
                values ($1, $2, 'Extended Mix', 124, '8A') returning id)
     insert into track_audio
       (workspace_id, track_id, storage_key, original_name, content_type, size_bytes, duration_ms, peaks)
     select $1, id, $1 || '/' || gen_random_uuid() || '.mp3', 'a.mp3', 'audio/mpeg', 1000, 390000, $3
     from t returning track_id as id`,
    [workspaceId, title, JSON.stringify(peaks)],
  );
  if (!row) throw new Error("could not create the track");
  return row.id;
}

/** An artist with a name, a track and a listening link for somebody. */
async function newArtist(page: Page) {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true, ...second });
  await query(
    `insert into artist_profile (workspace_id, display_name, bio) values ($1, 'Nova Lights', $2)`,
    [workspaceId, "Melodic house from Haifa."],
  );
  const trackId = await addTrack(workspaceId, "Night Drive");
  const { token } = await seedListenLinkForTrack(
    workspaceId,
    trackId,
    { allowDownload: true },
    second,
  );
  return { workspaceId, trackId, token };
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
const savedLooks = (workspaceId: string) =>
  query<{ accent: string; background: string; logo_tone: string | null }>(
    `select accent, background, logo_tone from listening_look where workspace_id = $1`,
    [workspaceId],
  );

/** White words on nothing, with a wide empty edge, as many logo files are. */
async function drawnLogo(
  page: Page,
  { width, height, color }: { width: number; height: number; color: string },
): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const bytes = await page.evaluate(
    async ({ width, height, color }) => {
      const canvas = document.createElement("canvas");
      canvas.width = width + 400;
      canvas.height = height + 400;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no canvas");
      context.fillStyle = color;
      const bar = width / 11;
      for (let index = 0; index < 6; index += 1) {
        const tall = height * (index % 2 === 0 ? 1 : 0.6);
        context.fillRect(200 + index * 2 * bar, 200 + height - tall, bar, tall);
      }
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("no image");
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    { width, height, color },
  );
  return { name: "logo.png", mimeType: "image/png", buffer: Buffer.from(bytes) };
}

/** A recipient's phone that reports anything the page's CSP refused. */
async function openAsRecipient(browser: Browser, viewport = PHONE) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const refused: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) refused.push(message.text());
  });
  return { page, refused, close: () => context.close() };
}

const backgroundOf = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);
// The LinkTrack look is written in oklch, an artist's own look always as plain rgb.
const LINKTRACK_BACKGROUND = /^(?:lab|oklch)\(/;

const loaded = (image: Locator) =>
  image.evaluate((element) => element instanceof HTMLImageElement && element.naturalWidth > 0);

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** The whole page from its top, with bars that stick to the screen in their place. */
const shot = async (page: Page, name: string) => {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
};

const save = async (page: Page) => {
  await page.getByRole("button", { name: "Save my look" }).click();
  await expect(page.getByText("Saved. All your listening pages use it now")).toBeVisible();
};

test("an artist on Pro gives their pages a look, recipients see it, and it goes with the plan", async ({
  page,
  browser,
}) => {
  const { workspaceId, trackId, token } = await newArtist(page);
  await givePro(workspaceId);
  const recipient = await openAsRecipient(browser);
  await recipient.page.goto(`/l/${token}`);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  expect(await backgroundOf(recipient.page)).toMatch(LINKTRACK_BACKGROUND);

  await page.getByRole("link", { name: "Listening page", exact: true }).click();
  const preview = page.getByRole("group", { name: /Preview of your listening page/ });
  await expect(preview).toContainText("Nova Lights");
  await page.getByRole("button", { name: "Ice" }).click();
  await expect(page.getByRole("button", { name: "Ice" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Easy to read.")).toBeVisible();

  // A wrong file is explained; a white logo is trimmed to its own shape.
  const choose = page.getByLabel("Choose a logo");
  await choose.setInputFiles({
    name: "logo.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"),
  });
  await expect(page.getByText("SVG files can’t be used here.")).toBeVisible();
  await choose.setInputFiles(await drawnLogo(page, { width: 1200, height: 300, color: "#ffffff" }));
  const previewLogo = preview.locator("img");
  await expect(previewLogo).toHaveAttribute("width", "960");
  await expect(previewLogo).toHaveAttribute("height", "240");
  await shot(page, "editor-desktop");
  await save(page);
  expect(await savedLooks(workspaceId)).toEqual([
    { accent: "#5ad1ff", background: "night", logo_tone: "light" },
  ]);

  // The recipient sees exactly that, under the page's own strict CSP.
  await recipient.page.reload();
  expect(await backgroundOf(recipient.page)).toBe("rgb(10, 16, 32)");
  const logo = recipient.page.getByRole("img", { name: "Nova Lights logo" });
  await expect(logo).toHaveAttribute("src", /^\/artist-logo\/[A-Za-z0-9_-]{22}$/);
  await expect.poll(() => loaded(logo)).toBe(true);
  expect(
    await recipient.page
      .getByRole("button", { name: "Send feedback" })
      .evaluate((element) => getComputedStyle(element).backgroundColor),
  ).toBe("rgb(90, 209, 255)");
  await recipient.page.getByRole("button", { name: "Maybe" }).click();
  await expect(recipient.page.getByText("Thanks, the artist will see your answer.")).toBeVisible();
  expect(await unreadableText(recipient.page)).toEqual([]);
  await expectNoSidewaysScroll(recipient.page);
  await expect(recipient.page.getByText("This page records listening activity")).toBeVisible();
  await expect(recipient.page.getByRole("link", { name: "Do not contact me again" })).toBeVisible();
  await expect(recipient.page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    "#0a1020",
  );
  expect(await recipient.page.content()).not.toContain(workspaceId);
  await shot(recipient.page, "recipient-dark");

  // Every other page of the link, and a shared report.
  const report = generateListenToken();
  await query(
    `insert into track_report_link (workspace_id, track_id, token_hash) values ($1, $2, $3)`,
    [workspaceId, trackId, report.hash],
  );
  for (const [name, path] of [
    ["retry", `/l/${token}/download/retry`],
    ["privacy", `/l/${token}/privacy`],
    ["opt-out", `/l/${token}/opt-out`],
    ["report", `/r/${report.token}`],
  ] as const) {
    await recipient.page.goto(path);
    await expect(recipient.page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await backgroundOf(recipient.page), path).toBe("rgb(10, 16, 32)");
    expect(await unreadableText(recipient.page), path).toEqual([]);
    await shot(recipient.page, `recipient-${name}`);
  }
  await expect(recipient.page.getByRole("img", { name: "Nova Lights logo" })).toBeVisible();
  expect(recipient.refused).toEqual([]);

  // A closed link looks like any wrong address, whoever the artist is.
  const revoked = await seedListenLinkForTrack(
    workspaceId,
    trackId,
    {},
    { ...second, state: "revoked" },
  );
  for (const path of [revoked.token, "not-a-real-token-aaaaaa"]) {
    await recipient.page.goto(`/l/${path}`);
    await expect(
      recipient.page.getByRole("heading", { name: "This link is not available" }),
    ).toBeVisible();
    expect(await backgroundOf(recipient.page)).toMatch(LINKTRACK_BACKGROUND);
    const html = await recipient.page.content();
    expect(html).not.toContain("--primary-ink:#");
    expect(html).not.toContain("artist-logo");
  }

  // The plan ends: LinkTrack's look at once. It starts again: the artist's look is back.
  await endPlan(workspaceId);
  await recipient.page.goto(`/l/${token}`);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  expect(await backgroundOf(recipient.page)).toMatch(LINKTRACK_BACKGROUND);
  await expect(recipient.page.getByRole("img", { name: "Nova Lights logo" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(/Yours come back when you are on Pro or Max again/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Ice" })).toHaveAttribute("aria-pressed", "true");

  await query(`update workspace_plan_grant set ends_at = null where workspace_id = $1`, [
    workspaceId,
  ]);
  await recipient.page.reload();
  expect(await backgroundOf(recipient.page)).toBe("rgb(10, 16, 32)");

  // Back to the LinkTrack look: a quick press explains, holding does it.
  await page.reload();
  const back = page.getByRole("button", { name: "Back to the LinkTrack look" });
  await back.click();
  await expect(page.getByRole("status").filter({ hasText: "Hold the button" })).toBeVisible();
  await back.click({ delay: 1200 });
  await expect(page.getByText("Your listening pages use the LinkTrack look again.")).toBeVisible();
  expect(await savedLooks(workspaceId)).toEqual([]);
  await recipient.page.reload();
  expect(await backgroundOf(recipient.page)).toMatch(LINKTRACK_BACKGROUND);
  await recipient.close();
});

test("light pages and difficult colours stay readable, also for a release", async ({
  page,
  browser,
}) => {
  const { workspaceId, trackId, token } = await newArtist(page);
  await givePro(workspaceId);
  const recipient = await openAsRecipient(browser);
  await page.goto("/settings/look");

  await page.getByRole("button", { name: "Rose" }).click();
  await page
    .getByLabel("Choose a logo")
    .setInputFiles(await drawnLogo(page, { width: 300, height: 900, color: "#be0a4c" }));
  await save(page);
  await recipient.page.goto(`/l/${token}`);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  expect(await backgroundOf(recipient.page)).toBe("rgb(255, 255, 255)");
  expect(await unreadableText(recipient.page)).toEqual([]);
  await shot(recipient.page, "recipient-light");

  // Yellow on cream: the button stays yellow, words get a darker shade, and the artist is told.
  await page.getByText("Cream", { exact: true }).click();
  await expect(page.getByRole("radio", { name: "Cream" })).toBeChecked();
  await page.getByLabel("Your colour").fill("#ffd400");
  await expect(page.getByText("Your colour would disappear on this background")).toBeVisible();
  // A white logo would vanish here, so it gets a dark plate.
  await page
    .getByLabel("Choose a logo")
    .setInputFiles(await drawnLogo(page, { width: 400, height: 400, color: "#ffffff" }));
  await save(page);
  await shot(page, "editor-yellow-desktop");
  await recipient.page.reload();
  await recipient.page.getByRole("button", { name: "Maybe" }).click();
  await expect(recipient.page.getByText("Thanks, the artist will see your answer.")).toBeVisible();
  expect(await unreadableText(recipient.page)).toEqual([]);
  await shot(recipient.page, "recipient-yellow-on-cream");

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
  await expect(recipient.page.getByRole("img", { name: "Nova Lights logo" })).toBeVisible();
  expect(await unreadableText(recipient.page)).toEqual([]);
  await expectNoSidewaysScroll(recipient.page);
  await shot(recipient.page, "recipient-release");
  expect(recipient.refused).toEqual([]);
  await recipient.close();

  // The editor on a small phone, and the artist's own check of a report.
  await page.setViewportSize(SMALL_PHONE);
  await page.reload();
  await expect(page.getByRole("button", { name: "Save my look" })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await shot(page, "editor-phone");
  await page.goto(`/tracks/${trackId}/report`);
  await expect(page.getByRole("img", { name: "Nova Lights logo" })).toBeVisible();
  await shot(page, "report-preview-phone");
});

test("a plan that ends while Look is open: saving says so, and saves nothing", async ({ page }) => {
  const { workspaceId } = await newArtist(page);
  await givePro(workspaceId);
  await page.goto("/settings/look");
  await page.getByRole("button", { name: "Sunset" }).click();

  await endPlan(workspaceId);
  await page.getByRole("button", { name: "Save my look" }).click();
  const note = page.getByRole("group", { name: "Available on Pro and Max" });
  await expect(note).toBeFocused();
  await expect(note).toContainText("Nothing was saved");
  await expect(page.getByRole("button", { name: "Sunset" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(await savedLooks(workspaceId)).toEqual([]);
});

test("on Basic everything can be tried, and a note says that saving is available on Pro", async ({
  page,
  browser,
}) => {
  await page.setViewportSize(SMALL_PHONE);
  const { workspaceId, token } = await newArtist(page);
  await page.goto("/settings/look");
  const preview = page.getByRole("group", { name: /Preview of your listening page/ });
  await page.getByRole("button", { name: "Sunset" }).click();
  await page
    .getByLabel("Choose a logo")
    .setInputFiles(await drawnLogo(page, { width: 1200, height: 300, color: "#ff7a59" }));
  // Their own logo, in their own browser: nothing was sent.
  await showPreview(page);
  await expect(preview.locator("img")).toHaveAttribute("src", /^blob:/);
  await expect(preview).toBeInViewport({ ratio: 0.9 });
  await shot(page, "preview-open-phone");
  await hidePreview(page);
  // No button that would only refuse: a note in its place says what saving needs.
  await expect(page.getByRole("button", { name: "Save my look" })).toHaveCount(0);
  const note = page.getByRole("group", { name: "Available on Pro and Max" });
  await expect(note).toContainText("What you change here is only a preview.");
  await expect(page.getByRole("button", { name: "Sunset" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expectNoSidewaysScroll(page);
  await shot(page, "editor-basic-phone");
  expect(await savedLooks(workspaceId)).toEqual([]);

  // The same request that works for an artist on Pro does nothing with a Basic session.
  const proPage = await (await browser.newContext()).newPage();
  const pro = await newArtist(proPage);
  await givePro(pro.workspaceId);
  await proPage.goto("/settings/look");
  await proPage.getByRole("button", { name: "Lagoon" }).click();
  const request = proPage.waitForRequest((sent) => sent.headers()["next-action"] !== undefined);
  await save(proPage);
  const sent = await request;
  expect(await savedLooks(pro.workspaceId)).toHaveLength(1);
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
  expect(await savedLooks(workspaceId)).toEqual([]);
  await proPage.context().close();

  // A look that is in the database anyway is not shown either.
  await query(
    `insert into listening_look (workspace_id, accent, background) values ($1, '#00776b', 'mist')`,
    [workspaceId],
  );
  const recipient = await openAsRecipient(browser);
  await recipient.page.goto(`/l/${token}`);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  expect(await backgroundOf(recipient.page)).toMatch(LINKTRACK_BACKGROUND);
  await recipient.close();

  await note.getByRole("link", { name: "See the plans" }).click();
  const own = "Your own colours and logo on your listening pages";
  await expect(page.getByRole("listitem", { name: "Pro" })).toContainText(own);
  await expect(page.getByRole("listitem", { name: "Max" })).toContainText(own);
  await expect(page.getByRole("listitem", { name: "Basic" })).not.toContainText(own);
  await expectNoSidewaysScroll(page);
  await shot(page, "plan-phone");
  await page.goto("/plans");
  await expect(page.getByRole("listitem", { name: "Pro" })).toContainText(own);
});

for (const [device, viewport] of [
  ["phone", PHONE],
  ["computer", { width: 1280, height: 900 }],
] as const) {
  test(`the Look page says first that it needs Pro or Max, on a ${device}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const { workspaceId } = await newArtist(page);
    await page.goto("/settings/look");
    const note = page.getByRole("region", { name: "Changing your look needs Pro or Max" });
    await expect(note).toContainText("You can try everything here for free.");
    await expect(note.getByRole("link", { name: "See the plans" })).toHaveAttribute(
      "href",
      "/settings/plan",
    );
    const bottomOf = async (locator: Locator) => {
      const box = await locator.boundingBox();
      if (!box) throw new Error("not on the page");
      return box.y + box.height;
    };
    // On a phone the preview opens with a button, so the first choice is next.
    const choices = page.getByRole("group", { name: "Pick a look" });
    const choicesStart = (await choices.boundingBox())?.y ?? 0;
    const noteEnds = await bottomOf(note);
    expect(choicesStart).toBeGreaterThan(noteEnds);
    expect(noteEnds).toBeLessThan(viewport.height);
    await expectNoSidewaysScroll(page);
    await shot(page, `look-note-${device}`);

    await givePro(workspaceId);
    await page.reload();
    await expect(page.getByRole("button", { name: "Save my look" })).toBeVisible();
    await expect(note).toHaveCount(0);
  });
}

test("words that are saved without a look are kept too, and the note says so", async ({ page }) => {
  const { workspaceId } = await newArtist(page);
  await query(`insert into listening_words (workspace_id, words) values ($1, $2)`, [
    workspaceId,
    JSON.stringify({ yes: "Spinning it" }),
  ]);
  await page.goto("/settings/look");
  await expect(
    page.getByRole("region", { name: "Changing your look needs Pro or Max" }),
  ).toContainText("What you saved is kept");
});
