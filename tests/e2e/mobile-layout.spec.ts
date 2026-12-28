import { expect, test, type Locator, type Page } from "@playwright/test";
import { Pool } from "pg";
import { paletteOf } from "@/server/domain/app-theme";
import { E2E_DATABASE_URL } from "./config";
import { query } from "./support/campaign-message";
import { disclosure, openDisclosure } from "./support/disclosure";
import { seedListenLinkForTrack } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedSentDashboard } from "./support/sent";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to seed lists",
);

// An iPhone 13/14 screen. Lists must fit it without scrolling sideways, the
// page or a table inside it (maintainer request, 2026-12-17).
const PHONE = { width: 390, height: 844 };

/** Elements that stick out of the screen or scroll sideways inside it. */
async function sidewaysOverflow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const viewport = window.innerWidth;
    const found: string[] = [];
    if (document.documentElement.scrollWidth > viewport) {
      found.push(`page ${document.documentElement.scrollWidth}px > ${viewport}px`);
    }
    for (const element of document.querySelectorAll<HTMLElement>("main *")) {
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const scrolls =
        (style.overflowX === "auto" || style.overflowX === "scroll") &&
        element.scrollWidth > element.clientWidth + 1 &&
        // The campaign step tabs scroll on purpose.
        element.closest("nav") === null;
      if (scrolls || element.tagName === "TABLE") {
        const rect = element.getBoundingClientRect();
        if (scrolls || rect.right > viewport + 1) {
          found.push(
            `${element.tagName.toLowerCase()}.${element.className.toString().slice(0, 60)}`,
          );
        }
      }
    }
    return found;
  });
}

async function seedLongNames(workspaceId: string): Promise<{ contactId: string }> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    const { rows } = await pool.query<{ id: string }>(
      `insert into contact (workspace_id, name, alias, email, email_normalized, tags, genres)
       values ($1, 'Maximiliana Longname-Example', 'DJ Maximiliana', $2, $2,
         $3, $4) returning id`,
      [
        workspaceId,
        "maximiliana.longname@example.com",
        ["radio", "festival", "label-owner", "tastemaker"],
        ["Melodic house", "Progressive house", "Organic house"],
      ],
    );
    const contactId = rows[0]?.id;
    if (!contactId) throw new Error("contact insert returned no row");
    return { contactId };
  } finally {
    await pool.end();
  }
}

test("lists fit an iPhone screen without sideways scrolling", async ({ page }) => {
  await page.setViewportSize(PHONE);
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  const { contactId } = await seedLongNames(workspaceId);

  await page.goto("/campaigns");
  const campaignLink = page.getByRole("link", { name: "Night Drive promo" });
  await expect(campaignLink).toBeVisible();
  const campaignHref = await campaignLink.getAttribute("href");
  if (!campaignHref) throw new Error("campaign link has no href");

  const pages = [
    "/campaigns",
    "/contacts",
    "/tracks",
    "/sent",
    "/sent/queue",
    "/dashboard",
    "/help/report",
    `${campaignHref}/recipients`,
    `${campaignHref}/message`,
    `${campaignHref}/review`,
    `/contacts/${contactId}`,
    "/contacts/lists",
    "/contacts/lists/view?name=label-owner",
  ];
  for (const path of pages) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);
    expect.soft(await sidewaysOverflow(page), path).toEqual([]);
  }
});

const SMALL_PHONE = { width: 360, height: 740 };
// No spaces or hyphens to break at: the hardest case for a narrow screen.
const LONG_NAME = "Maximiliana".repeat(6).slice(0, 60);
/** The sections of a track page that start closed. */
const FOLDED = ["Release day", "Where it was played", "Share a report", "Details"];
const LONG_EMAIL = `${"maximiliana".repeat(5).slice(0, 48)}@example.com`;

test("a name and an address of 60 characters fit a small phone", async ({ page }) => {
  // It opens every page of the app, which takes most of half a minute.
  test.setTimeout(90_000);
  await page.setViewportSize(SMALL_PHONE);
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  const { contactId } = await seedLongNames(workspaceId);
  await query(
    `update contact set name = $2, email = $3, email_normalized = $3, tags = $4
     where workspace_id = $1 and id = $5`,
    [workspaceId, LONG_NAME, LONG_EMAIL, [LONG_NAME.toLowerCase()], contactId],
  );
  // One who is on the campaign already, so their name is in its lists and on Sent.
  await query(`update contact set name = $2 where workspace_id = $1 and name = 'Mara Example'`, [
    workspaceId,
    LONG_NAME,
  ]);
  const [track] = await query<{ id: string }>(
    `update track set title = $2 where workspace_id = $1 returning id`,
    [workspaceId, LONG_NAME],
  );
  const [campaign] = await query<{ id: string }>(
    `update campaign set name = $2 where workspace_id = $1 returning id`,
    [workspaceId, LONG_NAME],
  );
  if (!track || !campaign) throw new Error("the seeded track or campaign is missing");
  await query("insert into artist_profile (workspace_id, display_name) values ($1, $2)", [
    workspaceId,
    LONG_NAME,
  ]);
  await query("insert into release (workspace_id, title) values ($1, $2)", [
    workspaceId,
    LONG_NAME,
  ]);
  // One message to send by hand, so that page has a card.
  await query(
    `update contact set soundcloud_url = $2, soundcloud_url_normalized = $2 where id = $1`,
    [contactId, `https://soundcloud.com/${LONG_NAME.toLowerCase()}`],
  );
  await query(
    `with recipient as (
       insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel,
         display_name_snapshot)
       values ($1, $2, $3, 'soundcloud', $4) returning id
     )
     insert into message (workspace_id, campaign_recipient_id, to_address, body, state, approved_at)
     select $1, id, $5, 'Hi {{listen_link}}', 'awaiting_manual', now() from recipient`,
    [
      workspaceId,
      campaign.id,
      contactId,
      LONG_NAME,
      `https://soundcloud.com/${LONG_NAME.toLowerCase()}`,
    ],
  );
  const { token } = await seedListenLinkForTrack(workspaceId, track.id, { allowDownload: true });

  const pages = [
    "/dashboard",
    "/tracks",
    `/tracks/${track.id}`,
    `/tracks/${track.id}/release-day`,
    "/tracks/releases",
    "/campaigns",
    "/campaigns/new",
    `/campaigns/${campaign.id}/recipients`,
    `/campaigns/${campaign.id}/message`,
    `/campaigns/${campaign.id}/review`,
    "/sent",
    "/sent/queue",
    "/contacts",
    `/contacts/${contactId}`,
    "/contacts/duplicates",
    "/contacts/import",
    "/contacts/lists",
    "/contacts/lists/new",
    "/settings/profile",
    "/settings/look",
    "/settings/look/versions",
    "/settings/email",
    "/settings/security",
    "/settings/appearance",
    `/l/${token}`,
  ];
  for (const path of pages) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    if (path === `/tracks/${track.id}`) {
      for (const section of FOLDED) await openDisclosure(page, section);
    }
    await page.evaluate(() => document.fonts.ready);
    expect.soft(await sidewaysOverflow(page), path).toEqual([]);
  }
});

/** How far up and down from its middle a finger still presses this, in pixels. */
async function pressHeight(target: Locator): Promise<number> {
  await target.evaluate((element) => element.scrollIntoView({ block: "center" }));
  return target.evaluate((element) => {
    const box = element.getBoundingClientRect();
    // A tick box counts with the words beside it, which press it too.
    const parts = [element, ...((element as HTMLInputElement).labels ?? [])];
    const x = box.left + Math.min(box.width / 2, 40);
    const middle = box.top + box.height / 2;
    const presses = (y: number) => {
      const hit = document.elementFromPoint(x, y);
      return hit !== null && parts.some((part) => part.contains(hit));
    };
    let height = 0;
    for (let y = middle; presses(y); y -= 0.5) height += 0.5;
    for (let y = middle + 0.5; presses(y); y += 0.5) height += 0.5;
    return height;
  });
}

test("small links and buttons are 44 px high to a finger", async ({ browser }) => {
  const phone = await browser.newPage({ viewport: PHONE, isMobile: true, hasTouch: true });
  // Half a pixel at each end is lost to rounding.
  const enough = 43;
  const check = async (target: Locator, name: string) =>
    expect.soft(await pressHeight(target), name).toBeGreaterThanOrEqual(enough);
  try {
    await phone.goto("/sign-in");
    await check(phone.getByRole("link", { name: "Privacy" }).first(), "sign-in, Privacy");

    const { workspaceId } = await signInAsNewMember(phone, { ownWorkspace: true });
    await seedSentDashboard(workspaceId);
    const [track] = await query<{ id: string }>("select id from track where workspace_id = $1", [
      workspaceId,
    ]);
    if (!track) throw new Error("the seeded track is missing");

    await phone.goto("/tracks");
    await check(phone.getByRole("link", { name: "Show archived tracks" }), "Show archived tracks");
    await check(phone.getByRole("main").getByRole("link", { name: /^Night Drive/ }), "track name");
    await check(phone.getByRole("link", { name: "Add audio" }), "Add audio, under the track name");
    const bar = phone.getByRole("navigation", { name: "Main" });
    await check(bar.getByRole("link", { name: "Tracks" }), "tab bar");

    await phone.goto(`/tracks/${track.id}`);
    await check(phone.getByRole("link", { name: "All tracks" }), "back link");
    await check(phone.getByRole("link", { name: "Send this track" }), "Send this track");

    await phone.goto(`/tracks/${track.id}/release-day`);
    await check(phone.getByRole("link", { name: "← Night Drive" }), "release day, back link");

    // The same name in other letters: a possible duplicate of the seeded Mara Example.
    await query("insert into contact (workspace_id, name) values ($1, 'mara example')", [
      workspaceId,
    ]);
    await phone.goto("/contacts");
    await check(
      phone.getByRole("link", { name: "Show archived contacts" }),
      "Show archived contacts",
    );
    await check(phone.getByRole("link", { name: "Ines Example" }), "contact name");
    await phone.goto("/contacts/duplicates");
    await check(phone.getByRole("link", { name: "All contacts" }), "duplicates, back link");
    await check(phone.getByRole("link", { name: "Mara Example", exact: true }), "duplicate name");
    await check(phone.getByRole("radio", { name: /^Keep Mara Example/ }), "duplicate to keep");
    for (const path of ["/contacts/import", "/contacts/lists"]) {
      await phone.goto(path);
      await check(phone.getByRole("link", { name: "All contacts" }), `${path}, back link`);
    }

    await phone.goto("/campaigns");
    await check(phone.getByRole("button", { name: /^Use again/ }).first(), "Use again");

    await phone.goto("/settings/appearance");
    const settings = phone.getByRole("navigation", { name: "Account" });
    await check(settings.getByRole("link", { name: "Email" }), "settings menu");
    await check(
      phone.getByRole("checkbox", { name: "Pixel font for titles and buttons" }),
      "tick box",
    );

    // As the recipient: signed in as the artist, the form is off.
    await phone.context().clearCookies();
    const { token } = await seedListenLinkForTrack(workspaceId, track.id);
    await phone.goto(`/l/${token}`);
    // The answers are labels: their radio buttons are for screen readers only.
    const rating = phone.getByRole("group", { name: "Rating" });
    await check(rating.locator("label").first(), "listening page, a rating");
    const credit = phone.getByRole("checkbox", { name: "Credit me in the artist's support list" });
    await check(credit, "listening page, Credit me");
    await check(phone.getByRole("button", { name: "Send feedback" }), "listening page, Send");
  } finally {
    await phone.close();
  }
});

test("App theme leaves the screen of a phone to the choices", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await signInAsNewMember(page);
  await page.goto("/settings/appearance");
  const gold = page.locator("label").filter({ hasText: "Gold" });
  await gold.evaluate((element) => element.scrollIntoView({ block: "center" }));

  // What stays in place while the choices scroll: the header and the tab bar.
  const held = await page.evaluate(() => {
    const middle = window.innerWidth / 2;
    let height = 0;
    for (let y = 0; y < window.innerHeight; y += 1) {
      let at = document.elementFromPoint(middle, y);
      while (at && !["fixed", "sticky"].includes(getComputedStyle(at).position)) {
        at = at.parentElement;
      }
      if (at) height += 1;
    }
    return height;
  });
  expect(PHONE.height - held).toBeGreaterThan(PHONE.height / 2);
  await expect(page.getByRole("navigation", { name: "Account" })).not.toBeInViewport();

  await gold.click();
  await expect(page.getByRole("radio", { name: "Gold" })).toBeChecked();
});

test("the track page starts with its one main button, and folds what is used now and then", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  const [track] = await query<{ id: string }>("select id from track where workspace_id = $1", [
    workspaceId,
  ]);
  if (!track) throw new Error("the seeded track is missing");
  await page.goto(`/tracks/${track.id}`);

  const send = page.getByRole("link", { name: "Send this track" });
  await expect(send).toBeInViewport();
  const orange = paletteOf({ theme: "studio", accent: null }).primary;
  await expect(send).toHaveCSS("background-color", orange);
  const mainButtons = () =>
    page.getByRole("main").evaluate(
      (main, color) =>
        [...main.querySelectorAll<HTMLElement>("a, button")]
          .filter((element) => element.checkVisibility())
          .filter((element) => getComputedStyle(element).backgroundColor === color)
          .map((element) => element.textContent),
      orange,
    );
  expect(await mainButtons()).toEqual(["Send this track"]);
  for (const name of FOLDED) {
    await expect(disclosure(page, name), name).not.toHaveAttribute("open");
  }
  // Nor does an open section bring a second one, such as "Save changes".
  for (const name of FOLDED) await openDisclosure(page, name);
  await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
  expect(await mainButtons()).toEqual(["Send this track"]);

  // The campaign starts with this track picked.
  await send.click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/new\\?send=${track.id}$`));
  await expect(page.getByRole("combobox", { name: "Track" })).toHaveValue(track.id);
});

test("Contacts keeps its main button beside the title, and clears filters that match nobody", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedLongNames(workspaceId);
  await page.goto("/contacts?q=nobody");

  const title = await page.getByRole("heading", { name: "Contacts", exact: true }).boundingBox();
  const add = await page.getByRole("link", { name: "New contact" }).boundingBox();
  const spreadsheet = await page
    .getByRole("link", { name: "Import contacts (CSV file)" })
    .boundingBox();
  if (!title || !add || !spreadsheet) throw new Error("the header of Contacts is not visible");
  expect(add.x).toBeGreaterThanOrEqual(title.x + title.width);
  expect(spreadsheet.y).toBeGreaterThanOrEqual(add.y + add.height);

  await expect(page.getByText("No contacts match these filters.")).toBeVisible();
  const clear = page.getByRole("link", { name: "Clear filters" });
  await expect(clear).toBeInViewport();
  await clear.click();
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(page.getByRole("link", { name: "Maximiliana Longname-Example" })).toBeVisible();
});

/** Everyday words in the tables that go on in the next line, such as "requ ired". */
async function brokenWords(page: Page): Promise<string[]> {
  return page.getByRole("table").evaluateAll((tables) => {
    const broken: string[] = [];
    for (const table of tables) {
      const texts = document.createTreeWalker(table, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const text = texts.currentNode;
        for (const { 0: word, index } of (text.textContent ?? "").matchAll(/\S+/g)) {
          // A longer word, or an address, may not fit any other way.
          if (word.length > 12 || word.includes("@")) continue;
          const range = document.createRange();
          range.setStart(text, index);
          range.setEnd(text, index + word.length);
          if (new Set([...range.getClientRects()].map((box) => box.top)).size > 1) {
            broken.push(word);
          }
        }
      }
    }
    return broken;
  });
}

test("the preview of an import breaks between words on a small phone", async ({ page }) => {
  await page.setViewportSize(SMALL_PHONE);
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/contacts/import");
  await page.getByLabel("CSV file").setInputFiles({
    name: "promo-list.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "Name,Email",
        "Ines Example,ines@example.com",
        `${LONG_NAME},${LONG_EMAIL}`,
        "Kai Example,not an address",
        "Nobody Example,",
        ",theo@example.com",
      ].join("\n"),
    ),
  });
  await page.getByRole("button", { name: "Check file" }).click();
  await expect(page.getByRole("table", { name: "To be added" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Not added" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await brokenWords(page)).toEqual([]);
  expect(await sidewaysOverflow(page)).toEqual([]);
});

test("the people step leads to who is in the campaign, above everyone who can be added", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  await query(
    `insert into contact (workspace_id, name, email, email_normalized)
     select $1, 'Guest ' || n || ' Example', 'guest' || n || '@example.com',
       'guest' || n || '@example.com'
     from generate_series(1, 15) n`,
    [workspaceId],
  );
  const [campaign] = await query<{ id: string }>(
    "select id from campaign where workspace_id = $1",
    [workspaceId],
  );
  if (!campaign) throw new Error("the seeded campaign is missing");
  await page.goto(`/campaigns/${campaign.id}/recipients`);

  const jump = page.getByRole("link", { name: "In this campaign (3)" });
  const list = page.getByRole("heading", { name: "In this campaign (3)" });
  const add = await page.getByRole("heading", { name: "Add contacts" }).boundingBox();
  const line = await jump.boundingBox();
  if (!add || !line) throw new Error("the top of the people step is not visible");
  expect(line.y + line.height).toBeLessThanOrEqual(add.y);
  expect(line.height).toBeGreaterThanOrEqual(44);
  await expect(list).not.toBeInViewport();

  await jump.click();
  await expect(list).toBeInViewport();
  const people = page.getByRole("region", { name: "In this campaign (3)" });
  await expect(people.getByText("Ines Example")).toBeInViewport();

  // Back still works after the jump, also from the next step.
  await page.goto(`/campaigns/${campaign.id}/recipients`);
  await jump.click();
  await expect(page).toHaveURL(/#current-heading$/);
  await page.getByRole("button", { name: "Next: check the message" }).click();
  await expect(page).toHaveURL(/\/message$/);
  await page.goBack();
  await expect(list).toBeVisible();

  // Sent offers the way out when its filters match nothing, as Contacts does.
  await page.goto("/sent?state=cancelled");
  await expect(page.getByText("No messages match these filters.")).toBeVisible();
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/sent$/);
});
