import { expect, test, type Browser, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_MAIL_DATABASE_URL } from "./config";
import { openDisclosure } from "./support/disclosure";
import { seedListenLinkForTrack } from "./support/listening";
import { signInAsNewMember } from "./support/member";
import { unreadableText } from "./support/readable";

// Runs against the second instance, where plans are on. Fictional data only.

const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 320, height: 640 };
const second = { secondInstance: true } as const;
const SHOTS = process.env.PAGE_VERSIONS_SHOTS;

async function query<Row extends object>(text: string, values: unknown[]): Promise<Row[]> {
  const pool = new Pool({ connectionString: E2E_MAIL_DATABASE_URL, max: 1 });
  try {
    return (await pool.query<Row>(text, values)).rows;
  } finally {
    await pool.end();
  }
}

/** An artist with one campaign that went to a DJ, a label and somebody without a role. */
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
  const dj = await seedListenLinkForTrack(workspaceId, track.id, { role: "dj" }, second);
  const more = (role: "label" | "other") =>
    seedListenLinkForTrack(workspaceId, track.id, { role, sameCampaignAs: dj.linkId }, second);
  return { workspaceId, dj, label: await more("label"), other: await more("other") };
}

const givePro = (workspaceId: string) =>
  query(
    `insert into workspace_plan_grant (workspace_id, plan, note) values ($1, 'pro', 'Beta tester')`,
    [workspaceId],
  );
const savedVersions = (workspaceId: string) =>
  query<{ name: string; roles: string }>(
    `select name, roles::text from page_version where workspace_id = $1 order by position`,
    [workspaceId],
  );

async function openAsRecipient(browser: Browser, viewport = PHONE) {
  const context = await browser.newContext({ viewport });
  return { page: await context.newPage(), close: () => context.close() };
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

const previewOf = (page: Page) =>
  page.getByRole("group", { name: /Preview of your listening page/ });
const save = async (page: Page) => {
  await page.getByRole("button", { name: "Save this page" }).click();
  await expect(page.getByText("Saved. Links you already sent show it too.")).toBeVisible();
};

test("a DJ and a label in one campaign get different words; both are asked “Will you play it?”, and it all goes and comes back with the plan", async ({
  page,
  browser,
}) => {
  const { workspaceId, dj, label, other } = await newArtist(page);
  await givePro(workspaceId);
  // The normal page has a question of its own, which no page version takes over.
  await query(`insert into listening_words (workspace_id, words) values ($1, $2)`, [
    workspaceId,
    JSON.stringify({ question: "Gonna spin it?", rating: "Stars" }),
  ]);

  await page.goto("/settings/look");
  await page.getByRole("link", { name: "Page versions" }).click();
  await expect(page.getByRole("heading", { name: "Page versions", level: 1 })).toBeVisible();
  // Next.js keeps the page before this one in the document, hidden, with boxes of the same names.
  await page.goto("/settings/look/versions");
  await expect(page.getByRole("radio", { name: /Normal page/ })).toBeChecked();
  await expect(previewOf(page).getByText("Gonna spin it?")).toBeVisible();

  await page.getByRole("button", { name: "For labels" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
  await expect(page.getByRole("checkbox", { name: "Label" })).toBeChecked();
  const preview = previewOf(page);
  await expect(preview.getByText("I would love to know if this fits your label.")).toBeVisible();
  await expect(preview.getByText("Will you play it?")).toBeVisible();
  await expect(preview.getByText("Gonna spin it?")).toHaveCount(0);
  await expect(preview.getByText("Stars", { exact: true })).toBeVisible();

  // Markup and an empty name are caught before anything is sent.
  await page.getByLabel("Name", { exact: true }).fill("");
  await page.getByLabel("The comment label").fill("<b>Sign it?</b>");
  await page.getByRole("button", { name: "Save this page" }).click();
  await expect(page.getByText("Give it a name.")).toBeVisible();
  await expect(page.getByText("Use plain words on one line, without < or >.")).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
  expect(await savedVersions(workspaceId)).toEqual([]);

  await page.getByLabel("Name", { exact: true }).fill("Harbour A&R people");
  await page.getByLabel("The comment label").fill("Would you like to sign it?");
  await save(page);
  await expect(page.getByRole("radio", { name: /Harbour A&R people/ })).toBeChecked();

  // The second one: its role is ticked, and the label's cannot be.
  await expect(page.getByRole("button", { name: "For labels" })).toHaveCount(0);
  await page.getByRole("button", { name: "For DJs" }).click();
  const taken = page.getByRole("checkbox", { name: /Label.*Already on “Harbour A&R people”/ });
  await expect(taken).toBeDisabled();
  await page.getByLabel("Opening line").fill("Made for your peak time.");
  // Looking at another page keeps what was typed. The pages are one group of radio buttons.
  await page.getByRole("radio", { name: /DJs/ }).focus();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("radio", { name: /Harbour A&R people/ })).toBeChecked();
  await expect(preview.getByText("Would you like to sign it?")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByLabel("Opening line")).toHaveValue("Made for your peak time.");
  await expect(preview.getByText("Made for your peak time.")).toBeVisible();
  await save(page);
  expect(await savedVersions(workspaceId)).toEqual([
    { name: "Harbour A&R people", roles: "{label}" },
    { name: "DJs", roles: "{dj}" },
  ]);
  expect(await unreadableText(page)).toEqual([]);
  await shot(page, "editor-desktop");

  const recipient = await openAsRecipient(browser);
  const pages = [
    { ...dj, name: "dj", opening: "Made for your peak time.", comment: "Where would you play it?" },
    {
      ...label,
      name: "label",
      opening: "Thanks for listening. I would love to know if this fits your label.",
      comment: "Would you like to sign it?",
    },
  ];
  for (const { token, name, opening, comment } of pages) {
    await recipient.page.goto(`/l/${token}`);
    await expect(recipient.page.getByText(opening)).toBeVisible();
    await expect(recipient.page.getByLabel(comment)).toBeVisible();
    await expect(recipient.page.getByText("Will you play it?")).toBeVisible();
    await expect(recipient.page.getByRole("button", { name: "I'll play it" })).toBeVisible();
    await expect(recipient.page.getByText("Gonna spin it?")).toHaveCount(0);
    // Every page keeps the privacy notice and the opt-out.
    for (const part of ["privacy", "opt-out"]) {
      await expect(recipient.page.locator(`footer a[href="/l/${token}/${part}"]`)).toBeVisible();
    }
    // Neither the version's name nor the person's role is in the source.
    const source = await (await recipient.page.request.get(`/l/${token}`)).text();
    expect(source).toContain(opening);
    expect(source).not.toMatch(/Harbour A(&|&amp;|\\u0026)R people/);
    expect(source).not.toMatch(/roles?\\*"\s*:\s*\[?\\*"(dj|label|producer|press|other)\\*"/);
    expect(await unreadableText(recipient.page)).toEqual([]);
    await shot(recipient.page, `listening-${name}-phone`);
    await recipient.page.setViewportSize(SMALL_PHONE);
    await expectNoSidewaysScroll(recipient.page);
    await recipient.page.setViewportSize({ width: 1280, height: 900 });
    await shot(recipient.page, `listening-${name}-desktop`);
    await recipient.page.setViewportSize(PHONE);
  }
  await recipient.page.goto(`/l/${other.token}`);
  await expect(recipient.page.getByText("Gonna spin it?")).toBeVisible();
  await expect(recipient.page.getByText("Made for your peak time.")).toHaveCount(0);

  // The label's wish to sign is a comment. Only the play question fills "will play".
  await recipient.page.goto(`/l/${label.token}`);
  await recipient.page.getByLabel("Would you like to sign it?").fill("Yes, let's talk");
  await recipient.page.getByLabel("Which version would you release?").fill("Dub Mix");
  await recipient.page.getByRole("button", { name: "Send feedback" }).click();
  await expect(recipient.page.getByText("Thank you. Your feedback was saved.")).toBeVisible();
  expect(
    await query(`select will_play, comment from feedback where listen_link_id = $1`, [
      label.linkId,
    ]),
  ).toEqual([{ will_play: null, comment: "Yes, let's talk" }]);

  // The artist reads the answer with its question, also after asking something else.
  await query(
    `update page_version set words = words || '{"comment": "Any changes?"}'
     where workspace_id = $1 and roles = '{label}'`,
    [workspaceId],
  );
  const [person] = await query<{ id: string }>(
    `select r.contact_id as id from listen_link l
       join campaign_recipient r on r.id = l.campaign_recipient_id
     where l.id = $1`,
    [label.linkId],
  );
  const contactPage = await page.context().newPage();
  await contactPage.setViewportSize(PHONE);
  await contactPage.goto(`/contacts/${person?.id}`);
  await openDisclosure(contactPage, "Activity");
  const answered = contactPage.getByRole("listitem").filter({ hasText: "Yes, let's talk" });
  await expect(answered).toContainText("Would you like to sign it?");
  await expect(answered).toContainText("Preferred version: Dub Mix");
  await shot(contactPage, "contact-history-phone");
  await contactPage.close();
  // Their own page keeps the answer under the question it was given to.
  await recipient.page.reload();
  await expect(recipient.page.getByLabel("Would you like to sign it?")).toHaveValue(
    "Yes, let's talk",
  );

  // Words changed while someone writes: nothing is sent, and nothing typed is lost.
  await recipient.page.goto(`/l/${dj.token}`);
  await recipient.page.getByLabel("Where would you play it?").fill("At sunrise");
  await query(
    `update page_version set words = words || '{"comment": "Which set is it for?"}'
     where workspace_id = $1 and roles = '{dj}'`,
    [workspaceId],
  );
  await recipient.page.getByRole("button", { name: "Send feedback" }).click();
  await expect(recipient.page.getByText(/The question above your comment changed/)).toBeVisible();
  await expect(recipient.page.getByLabel("Which set is it for?")).toHaveValue("At sunrise");
  const djAnswer = () =>
    query(`select comment, comment_question from feedback where listen_link_id = $1`, [dj.linkId]);
  expect(await djAnswer()).toEqual([]);
  await shot(recipient.page, "question-changed-phone");
  await recipient.page.getByRole("button", { name: "Send feedback" }).click();
  await expect(recipient.page.getByText("Thank you. Your feedback was saved.")).toBeVisible();
  expect(await djAnswer()).toEqual([
    { comment: "At sunrise", comment_question: "Which set is it for?" },
  ]);

  // The plan ends: the same links show LinkTrack's own page, and the versions are kept.
  await query(
    `update workspace_plan_grant set ends_at = now() - interval '1 minute' where workspace_id = $1`,
    [workspaceId],
  );
  await recipient.page.goto(`/l/${dj.token}`);
  await expect(recipient.page.getByText("Will you play it?")).toBeVisible();
  await expect(recipient.page.getByText("Made for your peak time.")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(/Your page versions are kept/)).toBeVisible();
  await expect(page.getByRole("radio", { name: /DJs/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save this page" })).toHaveCount(0);
  await query(`update workspace_plan_grant set ends_at = null where workspace_id = $1`, [
    workspaceId,
  ]);
  await recipient.page.reload();
  await expect(recipient.page.getByText("Made for your peak time.")).toBeVisible();

  // On a phone, also a very small one, and deleting from there.
  await page.setViewportSize(PHONE);
  await page.reload();
  await page.getByRole("radio", { name: /Harbour A&R people/ }).check({ force: true });
  await shot(page, "editor-phone");
  await page.setViewportSize(SMALL_PHONE);
  await expectNoSidewaysScroll(page);
  await shot(page, "editor-small-phone");
  await page.getByRole("button", { name: "Delete this page version" }).focus();
  await page.keyboard.down("Enter");
  await expect(page.getByText("The page version is deleted.")).toBeVisible();
  await page.keyboard.up("Enter");
  await expect(page.getByRole("radio", { name: /Normal page/ })).toBeFocused();
  await recipient.page.goto(`/l/${label.token}`);
  await expect(recipient.page.getByText("Gonna spin it?")).toBeVisible();
  await recipient.close();
});

test("words from two windows: neither the newer words nor what was typed is lost", async ({
  page,
}) => {
  const { workspaceId } = await newArtist(page);
  await givePro(workspaceId);
  await query(
    `insert into page_version (workspace_id, name, roles, words, position)
     values ($1, 'DJs', '{dj}', '{"opening": "First line"}', 1)`,
    [workspaceId],
  );
  const openingLine = async () =>
    (
      await query<{ opening: string }>(
        `select words->>'opening' as opening from page_version
         where workspace_id = $1 order by position`,
        [workspaceId],
      )
    ).map((row) => row.opening);
  const otherWindow = (opening: string) =>
    query(
      `update page_version set words = jsonb_build_object('opening', $2::text)
       where workspace_id = $1`,
      [workspaceId, opening],
    );
  await page.goto("/settings/look/versions");
  const opening = page.getByLabel("Opening line");
  const saveButton = page.getByRole("button", { name: "Save this page" });
  const stale = page.getByText(/This page version was changed somewhere else/);
  await expect(opening).toHaveValue("First line");

  // Changed in another window: nothing is replaced, and the typed text stays.
  await opening.fill("My line");
  await otherWindow("Newer line");
  await saveButton.click();
  await expect(stale).toBeVisible();
  await expect(opening).toHaveValue("My line");
  expect(await openingLine()).toEqual(["Newer line"]);
  await page.getByRole("button", { name: "Use the saved one" }).click();
  await expect(opening).toHaveValue("Newer line");
  await expect(page.getByLabel("Name", { exact: true })).toBeFocused();

  // Changed again, and now the typed one is wanted: a second press replaces it.
  await opening.fill("My line");
  await otherWindow("Newest line");
  await saveButton.click();
  await expect(stale).toBeVisible();
  await save(page);
  expect(await openingLine()).toEqual(["My line"]);

  // Deleted in another window, with a new one not saved yet: both texts stay.
  await page.getByRole("button", { name: "For labels" }).click();
  await opening.fill("New label line");
  await page.getByRole("radio", { name: /DJs/ }).check({ force: true });
  await opening.fill("Kept DJ line");
  await query(`delete from page_version where workspace_id = $1`, [workspaceId]);
  await saveButton.click();
  await expect(page.getByText(/This page version was deleted in another window/)).toBeVisible();
  await expect(opening).toHaveValue("Kept DJ line");
  await page.getByRole("radio", { name: /Labels/ }).check({ force: true });
  await expect(opening).toHaveValue("New label line");
  await page.getByRole("radio", { name: /DJs/ }).check({ force: true });
  await save(page);
  await page.getByRole("radio", { name: /Labels/ }).check({ force: true });
  await expect(opening).toHaveValue("New label line");
  await save(page);
  expect(await openingLine()).toEqual(["Kept DJ line", "New label line"]);

  // On a phone the preview is below the form; a button goes there, also from the keyboard.
  await page.setViewportSize(PHONE);
  await page.getByRole("button", { name: "See the page" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Preview", exact: true })).toBeFocused();
  await expect(previewOf(page).getByText("New label line")).toBeInViewport();
});

test("on Basic page versions can be tried, the server refuses to save them, and nobody sees one", async ({
  page,
  browser,
}) => {
  await page.setViewportSize(PHONE);
  const { workspaceId, dj } = await newArtist(page);
  await page.goto("/settings/look/versions");
  await expect(page.getByRole("heading", { name: "Page versions need Pro or Max" })).toBeVisible();
  await page.getByRole("button", { name: "For DJs" }).click();
  await expect(previewOf(page).getByText("if this works in your sets")).toBeVisible();
  // No button that would only refuse.
  await expect(page.getByRole("button", { name: "Save this page" })).toHaveCount(0);
  await expect(page.getByText("What you change here is only a preview.")).toBeVisible();
  await expectNoSidewaysScroll(page);
  await shot(page, "editor-basic-phone");

  // The request that works on Pro does nothing with a Basic session.
  const proPage = await (await browser.newContext()).newPage();
  const pro = await newArtist(proPage);
  await givePro(pro.workspaceId);
  await proPage.goto("/settings/look/versions");
  await proPage.getByRole("button", { name: "For DJs" }).click();
  const request = proPage.waitForRequest((sent) => sent.headers()["next-action"] !== undefined);
  await save(proPage);
  const sent = await request;
  expect(await savedVersions(pro.workspaceId)).toHaveLength(1);
  const { "next-action": action = "", "content-type": contentType = "" } = sent.headers();
  const forged = await page.request.post("/settings/look/versions", {
    headers: {
      "next-action": action,
      "content-type": contentType,
      accept: "text/x-component",
      origin: new URL(page.url()).origin,
    },
    data: sent.postDataBuffer() ?? Buffer.alloc(0),
  });
  expect(await forged.text()).toContain("plan_needed");
  expect(await savedVersions(workspaceId)).toEqual([]);
  await proPage.context().close();

  // A version that is in the database anyway is not shown either.
  await query(
    `insert into page_version (workspace_id, name, roles, words, position)
     values ($1, 'DJs', '{dj}', '{"opening": "Hidden line"}', 1)`,
    [workspaceId],
  );
  const recipient = await openAsRecipient(browser);
  await recipient.page.goto(`/l/${dj.token}`);
  await expect(recipient.page.getByText("Will you play it?")).toBeVisible();
  await expect(recipient.page.getByText("Hidden line")).toHaveCount(0);
  await recipient.close();

  await page.getByRole("link", { name: "See the plans" }).click();
  const line = "Page versions: other words for DJs, labels, producers and press";
  await expect(page.getByRole("listitem", { name: "Pro" })).toContainText(line);
  await expect(page.getByRole("listitem", { name: "Max" })).toContainText(line);
  await expect(page.getByRole("listitem", { name: "Basic" })).not.toContainText(line);
});
