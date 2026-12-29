import { readFile } from "node:fs/promises";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_MAIL_DATABASE_URL } from "./config";
import { openDisclosure } from "./support/disclosure";
import { waitForSave } from "./support/saving";
import { seedListenLinkForTrack } from "./support/listening";
import { hidePreview, showPreview } from "./support/phone-preview";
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

test("a DJ and a label in one campaign get their own words and questions, and it all goes and comes back with the plan", async ({
  page,
  browser,
}) => {
  // One story from the settings to the results, with four people in it.
  test.setTimeout(90_000);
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
  await expect(preview.getByRole("group", { name: "Would you like to sign it?" })).toBeVisible();
  await expect(preview.getByLabel("When could you release it?")).toBeVisible();
  // What they would change goes in the comment box, which every page has.
  await expect(preview.getByLabel("Comment", { exact: true })).toBeVisible();
  await expect(preview.getByText("What would you change?")).toHaveCount(0);
  await expect(preview.getByText("Will you play it?")).toHaveCount(0);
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
  await page.getByLabel("The comment label").fill("Anything else?");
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
    {
      ...dj,
      name: "dj",
      opening: "Made for your peak time.",
      question: "Will you play it?",
      written: "Where will you play it?",
      notAsked: "Would you like to sign it?",
    },
    {
      ...label,
      name: "label",
      opening: "Thanks for listening. I would love to know if this fits your label.",
      question: "Would you like to sign it?",
      written: "When could you release it?",
      notAsked: "Will you play it?",
    },
  ];
  for (const { token, name, opening, question, written, notAsked } of pages) {
    await recipient.page.goto(`/l/${token}`);
    await expect(recipient.page.getByText(opening)).toBeVisible();
    const main = recipient.page.getByRole("group", { name: question });
    await expect(main.getByRole("button")).toHaveCount(3);
    await expect(recipient.page.getByLabel(written)).toBeVisible();
    await expect(recipient.page.getByText(notAsked)).toHaveCount(0);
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

  // The label answers their own question, with the keyboard. Only the play question is "will play".
  await recipient.page.goto(`/l/${label.token}`);
  const sign = recipient.page.getByRole("group", { name: "Would you like to sign it?" });
  await recipient.page.getByLabel("Anything else?").fill("Let's talk");
  await sign.getByRole("button", { name: "Yes" }).focus();
  await recipient.page.keyboard.press("Enter");
  await expect(sign.getByRole("button", { name: "Yes" })).toHaveAttribute("aria-pressed", "true");
  await expect(sign.getByText("Thanks, the artist will see your answer.")).toBeVisible();
  await recipient.page.getByLabel("When could you release it?").fill("Next spring");
  await recipient.page.getByLabel("Which version would you release?").fill("Dub Mix");
  // The press before did not empty the form.
  await expect(recipient.page.getByLabel("Anything else?")).toHaveValue("Let's talk");
  await recipient.page.getByRole("button", { name: "Send feedback" }).click();
  await expect(recipient.page.getByText("Thank you. Your feedback was saved.")).toBeVisible();
  await shot(recipient.page, "label-answered-phone");
  const willPlay = async (linkId: string) =>
    (
      await query<{ will_play: string | null }>(
        `select will_play from feedback where listen_link_id = $1`,
        [linkId],
      )
    ).map((row) => row.will_play);
  expect(await willPlay(label.linkId)).toEqual([null]);
  // The DJ in the same campaign answers "Will you play it?".
  await recipient.page.goto(`/l/${dj.token}`);
  await recipient.page.getByRole("button", { name: "I'll play it" }).click();
  await expect(recipient.page.getByText("Thanks, the artist will see your answer.")).toBeVisible();
  expect(await willPlay(dj.linkId)).toEqual(["yes"]);

  // The artist reads the answers with their questions, also after asking something else.
  await query(
    `update page_version set words = words || '{"comment": "Any changes?"}',
       questions = '[{"kind": "yes_maybe_no", "text": "Shall we sign it?"}]'
     where workspace_id = $1 and roles = '{label}'`,
    [workspaceId],
  );
  const [person] = await query<{ id: string; campaign: string }>(
    `select r.contact_id as id, r.campaign_id as campaign from listen_link l
       join campaign_recipient r on r.id = l.campaign_recipient_id
     where l.id = $1`,
    [label.linkId],
  );
  const contactPage = await page.context().newPage();
  await contactPage.setViewportSize(PHONE);
  await contactPage.goto(`/contacts/${person?.id}`);
  await openDisclosure(contactPage, "Activity");
  const answered = contactPage.getByRole("listitem").filter({ hasText: "Let's talk" });
  await expect(answered).toContainText("Would you like to sign it?Yes");
  await expect(answered).toContainText("When could you release it?“Next spring”");
  await expect(answered).toContainText("Anything else?");
  await expect(answered).toContainText("Preferred version: Dub Mix");
  await shot(contactPage, "contact-history-phone");
  await query(
    `insert into message (workspace_id, campaign_recipient_id, state, sent_at)
     select workspace_id, id, 'sent', now() from campaign_recipient where campaign_id = $1`,
    [person?.campaign],
  );
  await query(
    `update campaign set status = 'active', subject_template = 'Night Drive',
       body_template = 'Hi {{listen_link}}' where id = $1`,
    [person?.campaign],
  );
  await contactPage.goto(`/campaigns/${person?.campaign}/review`);
  const results = contactPage.getByRole("region", { name: "Campaign results" });
  const counts = results.getByRole("region", { name: "Answers to your questions" });
  await expect(counts.getByRole("listitem")).toHaveCount(1);
  await expect(counts.getByRole("listitem")).toContainText(
    "Would you like to sign it?Yes1Maybe0No01 person answered",
  );
  const said = results.getByRole("region", { name: "What people said" });
  await expect(said.getByRole("listitem")).toHaveCount(1);
  await expect(said.getByRole("listitem")).toContainText("“Next spring”");
  await shot(contactPage, "campaign-results-phone");
  await contactPage.setViewportSize(SMALL_PHONE);
  await expectNoSidewaysScroll(contactPage);
  await contactPage.setViewportSize({ width: 1280, height: 900 });
  await shot(contactPage, "campaign-results-desktop");
  const [download] = await Promise.all([
    contactPage.waitForEvent("download"),
    results.getByRole("link", { name: "Download as a spreadsheet" }).click(),
  ]);
  const csv = (await readFile((await download.path()) ?? "", "utf8")).trim().split("\r\n");
  expect(csv[0]?.endsWith('"Answers to your own questions"')).toBe(true);
  expect(
    csv.find((line) =>
      line.endsWith('"Would you like to sign it? Yes | When could you release it? Next spring"'),
    ),
  ).toContain('"Dub Mix","Anything else?","Let\'s talk"');
  await contactPage.close();
  // Their own page keeps the comment under the question it was given to, and asks the new one.
  await recipient.page.goto(`/l/${label.token}`);
  await expect(recipient.page.getByLabel("Anything else?")).toHaveValue("Let's talk");
  await expect(
    recipient.page
      .getByRole("group", { name: "Shall we sign it?" })
      .getByRole("button", { pressed: true }),
  ).toHaveCount(0);

  // Words changed while someone writes: nothing is sent, and nothing typed is lost.
  await recipient.page.goto(`/l/${dj.token}`);
  await recipient.page.getByLabel("Where will you play it?").fill("Harbour Club");
  await recipient.page.getByLabel("Comment").fill("At sunrise");
  await query(
    `update page_version set words = words || '{"comment": "Which set is it for?"}',
       questions = '[{"kind": "short_text", "text": "Which city?"}]'
     where workspace_id = $1 and roles = '{dj}'`,
    [workspaceId],
  );
  await recipient.page.getByRole("button", { name: "Send feedback" }).click();
  await expect(recipient.page.getByText(/The questions on this page changed/)).toBeVisible();
  await expect(recipient.page.getByLabel("Which set is it for?")).toHaveValue("At sunrise");
  await expect(recipient.page.getByLabel("Which city?")).toHaveValue("");
  await expect(
    recipient.page.getByText("the page no longer asks “Where will you play it?”"),
  ).toBeVisible();
  await expect(recipient.page.getByText("“Harbour Club”")).toBeVisible();
  const djAnswer = () =>
    query(`select comment, comment_question from feedback where listen_link_id = $1`, [dj.linkId]);
  expect(await djAnswer()).toEqual([{ comment: null, comment_question: null }]);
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
  await expect(page.getByText("The page version is deleted.", { exact: false })).toBeVisible();
  await page.keyboard.up("Enter");
  await expect(page.getByRole("radio", { name: /Normal page/ })).toBeFocused();
  await recipient.page.goto(`/l/${label.token}`);
  await expect(recipient.page.getByText("Gonna spin it?")).toBeVisible();
  await recipient.close();
});

test("the artist writes questions of their own, and a changed question is never answered by accident", async ({
  page,
  browser,
}) => {
  await page.setViewportSize(PHONE);
  const { workspaceId, label } = await newArtist(page);
  await givePro(workspaceId);
  await page.goto("/settings/look/versions");
  await page.getByRole("button", { name: "Start empty" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Labels");
  await page.getByRole("checkbox", { name: "Label" }).check();
  const editor = page.getByRole("group", { name: "Questions on this page" });
  const asksPlay = editor.getByRole("checkbox", { name: "Ask “Will you play it?”" });
  await expect(asksPlay).toBeChecked();
  await asksPlay.uncheck();

  // A new question takes the focus, and starts as yes, maybe or no.
  const add = editor.getByRole("button", { name: "Add a question" });
  await add.press("Enter");
  const first = editor.getByRole("group", { name: "Question 1" });
  await expect(first.getByLabel("Your question")).toBeFocused();
  await page.keyboard.type("When could it come out?");
  await first.getByLabel("How people answer").selectOption("Choose one of your answers");
  await first.getByLabel("Answer 1", { exact: true }).fill("This year");
  await first.getByRole("button", { name: "Add an answer" }).press("Enter");
  await expect(first.getByLabel("Answer 3", { exact: true })).toBeFocused();
  await page.keyboard.type("this year");
  await add.click();
  await page.getByRole("button", { name: "Save this page" }).click();
  await expect(first.getByText("Write this answer, or remove it.")).toBeVisible();
  await expect(first.getByLabel("Answer 2", { exact: true })).toBeFocused();
  await expect(first.getByText("You already have this one. Use other words.")).toBeVisible();
  const other = editor.getByRole("group", { name: "Question 2" });
  await expect(other.getByText("Write your question, or remove it.")).toBeVisible();
  expect(await savedVersions(workspaceId)).toEqual([]);
  await shot(page, "questions-errors-phone");

  await other.getByRole("button", { name: "Remove this question" }).click();
  await expect(other).toHaveCount(0);
  await expect(editor).toBeFocused();
  await first.getByRole("button", { name: "Remove answer 3" }).click();
  await first
    .getByLabel("Answer 2", { exact: true })
    .fill("Next year, with a remix by somebody else");
  const preview = previewOf(page);
  await showPreview(page);
  await expect(
    preview.getByRole("group", { name: "When could it come out?" }).getByRole("button"),
  ).toHaveText(["This year", "Next year, with a remix by somebody else"]);
  await expect(preview.getByText("Will you play it?")).toHaveCount(0);
  await page.setViewportSize(SMALL_PHONE);
  await shot(page, "preview-small-phone");
  await hidePreview(page);
  await expectNoSidewaysScroll(page);
  for (const button of await editor.getByRole("button").all()) {
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  expect(await unreadableText(page)).toEqual([]);
  await shot(page, "questions-editor-small-phone");
  await save(page);

  // On the smallest phone every button is easy to press.
  const recipient = await openAsRecipient(browser, SMALL_PHONE);
  await recipient.page.goto(`/l/${label.token}`);
  const when = recipient.page.getByRole("group", { name: "When could it come out?" });
  await expect(when).toBeVisible();
  for (const button of await when.getByRole("button").all()) {
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await expectNoSidewaysScroll(recipient.page);
  await shot(recipient.page, "choose-one-small-phone");
  const answers = () =>
    query(
      `select a.question, a.answer from feedback_answer a join feedback f on f.id = a.feedback_id
       where f.listen_link_id = $1 order by a.created_at`,
      [label.linkId],
    );
  // The artist turns the question around while the page is open: the press saves nothing.
  await query(
    `update page_version set questions = replace(questions::text, 'When could', 'When should')::jsonb
     where workspace_id = $1`,
    [workspaceId],
  );
  await when.getByRole("button", { name: "This year" }).click();
  await expect(recipient.page.getByText(/so your last answer was not saved/)).toBeVisible();
  const asked = recipient.page.getByRole("group", { name: "When should it come out?" });
  await expect(asked).toBeVisible();
  await expect(when).toHaveCount(0);
  expect(await answers()).toEqual([]);
  await shot(recipient.page, "stale-press-small-phone");
  await asked.getByRole("button", { name: "This year" }).click();
  await expect(asked.getByText("Thanks, the artist will see your answer.")).toBeVisible();
  await expect(recipient.page.getByText(/so your last answer was not saved/)).toHaveCount(0);
  expect(await answers()).toEqual([{ question: "When should it come out?", answer: "This year" }]);
  // After the page opens again, the answer is still there.
  const ask = (comment: string, written: string) =>
    query(
      `update page_version set words = words || jsonb_build_object('comment', $2::text),
         questions = jsonb_build_array(questions -> 0,
           jsonb_build_object('kind', 'short_text', 'text', $3::text))
       where workspace_id = $1`,
      [workspaceId, comment, written],
    );
  await ask("Where did you play it?", "What would you change?");
  await recipient.page.reload();
  await expect(asked.getByRole("button", { name: "This year" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // The artist asks other things while this person types. A press on a button does
  // not move their words under a question they never read.
  await recipient.page.getByLabel("Where did you play it?").fill("Nowhere yet");
  await recipient.page.getByLabel("What would you change?").fill("Shorter break please");
  await ask("What do you love about it?", "What would you add?");
  const next = asked.getByRole("button", { name: "Next year, with a remix by somebody else" });
  await next.click();
  await expect(next).toHaveAttribute("aria-pressed", "true");
  await expect(recipient.page.getByLabel("Where did you play it?")).toHaveValue("Nowhere yet");
  await expect(recipient.page.getByLabel("What would you change?")).toHaveValue(
    "Shorter break please",
  );
  const sendFeedback = recipient.page.getByRole("button", { name: /feedback$/ });
  await sendFeedback.click();
  await expect(recipient.page.getByText(/so nothing was sent yet/)).toBeVisible();
  const comments = () =>
    query(`select comment, comment_question from feedback where listen_link_id = $1`, [
      label.linkId,
    ]);
  expect(await comments()).toEqual([{ comment: null, comment_question: null }]);
  await expect(recipient.page.getByLabel("What do you love about it?")).toHaveValue("Nowhere yet");
  await expect(recipient.page.getByLabel("What would you add?")).toHaveValue("");
  await expect(recipient.page.getByText("“Shorter break please”")).toBeVisible();
  await shot(recipient.page, "typed-while-changed-small-phone");
  await recipient.page.getByLabel("What do you love about it?").fill("The bass");
  await sendFeedback.click();
  await expect(recipient.page.getByText("Thank you. Your feedback was saved.")).toBeVisible();
  expect(await comments()).toEqual([
    { comment: "The bass", comment_question: "What do you love about it?" },
  ]);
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

  // On a phone the preview opens over the page, also from the keyboard.
  await page.setViewportSize(PHONE);
  await expect(previewOf(page)).toBeHidden();
  await showPreview(page);
  await expect(previewOf(page).getByText("New label line")).toBeInViewport();
  await hidePreview(page);
  await expect(opening).toHaveValue("New label line");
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
  await showPreview(page);
  await expect(previewOf(page).getByText("if this works in your sets")).toBeVisible();
  await hidePreview(page);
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
  const request = waitForSave(proPage);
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
  const line =
    "Page versions: other words and your own questions for DJs, labels, producers and press";
  await expect(page.getByRole("listitem", { name: "Pro" })).toContainText(line);
  await expect(page.getByRole("listitem", { name: "Max" })).toContainText(line);
  await expect(page.getByRole("listitem", { name: "Basic" })).not.toContainText(line);
});

test("the artist looks at the page of one person, picks another one, and leaves parts out", async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);
  const { workspaceId, dj, label } = await newArtist(page);
  await givePro(workspaceId);
  await query(
    `update artist_profile set bio = 'Two sisters from the harbour.',
       links = '{"instagram": "https://www.instagram.com/novalights.example"}' where workspace_id = $1`,
    [workspaceId],
  );
  await query(`update track set highlight_seconds = 135 where workspace_id = $1`, [workspaceId]);
  await page.goto("/settings/look/versions");
  await page.getByRole("button", { name: "For labels" }).click();
  const preview = previewOf(page);
  await expect(preview.getByText("Two sisters from the harbour.")).toBeVisible();
  await expect(preview.getByText("Jump to the best moment (2:15)")).toBeVisible();
  await page.getByRole("checkbox", { name: "Your picture and the text about you" }).uncheck();
  await page.getByRole("checkbox", { name: "Your profile links" }).uncheck();
  await page
    .getByRole("checkbox", { name: "The button to the best moment of the track" })
    .uncheck();
  await expect(preview.getByText("Two sisters from the harbour.")).toHaveCount(0);
  await expect(preview.getByText("Instagram")).toHaveCount(0);
  await expect(preview.getByText("Jump to the best moment (2:15)")).toHaveCount(0);
  await save(page);
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Your profile links" })).not.toBeChecked();

  // The fixture has links only; Review lists messages.
  const [made] = await query<{ recipient: string }>(
    `insert into message (workspace_id, campaign_recipient_id, state, sent_at, subject, body)
     select r.workspace_id, r.id, 'sent', now(), 'Night Drive', 'Hi' from campaign_recipient r
     join listen_link l on l.campaign_recipient_id = r.id where l.id = any($1::uuid[])
     returning campaign_recipient_id as recipient`,
    [[dj.linkId, label.linkId]],
  );
  const [campaign] = await query<{ id: string }>(
    `select campaign_id as id from campaign_recipient where id = $1`,
    [made?.recipient],
  );
  const campaignId = campaign?.id;
  await query(
    `update campaign set status = 'active', subject_template = 'Night Drive',
       body_template = 'Hi {{listen_link}}' where id = $1`,
    [campaignId],
  );
  const [person] = await query<{ name: string; message: string }>(
    `select c.name, m.id as message from listen_link l
     join campaign_recipient r on r.id = l.campaign_recipient_id
     join contact c on c.id = r.contact_id join message m on m.campaign_recipient_id = r.id
     where l.id = $1`,
    [dj.linkId],
  );

  await page.setViewportSize(PHONE);
  await page.goto(`/campaigns/${campaignId}/review#${person?.message}`);
  const row = page.locator(`[data-message="${person?.message}"]`);
  await expect(row.getByText("Listening page: Normal page")).toBeVisible();
  const change = row.getByRole("button", { name: /^See or change the listening page/ });
  await change.click();
  const dialog = page.getByRole("dialog", { name: /^Listening page for/ });
  await expect(dialog.getByRole("radio", { name: "By their role: Normal page" })).toBeChecked();
  const theirs = dialog.getByRole("group", { name: /^The listening page .+ sees$/ });
  await expect(theirs.getByRole("heading", { name: "Night Drive" })).toBeVisible();
  await expect(theirs.getByText("Two sisters from the harbour.")).toBeVisible();
  await dialog.getByRole("radio", { name: "Labels" }).check();
  await expect(theirs.getByRole("group", { name: "Would you like to sign it?" })).toBeVisible();
  await expect(theirs.getByText("Two sisters from the harbour.")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("pick-phone.png") });
  await page.setViewportSize(SMALL_PHONE);
  await expectNoSidewaysScroll(page);
  expect(await dialog.evaluate((box) => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(0);
  await dialog.getByRole("button", { name: "Use this page" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByText("Listening page: Labels, picked by you")).toBeVisible();

  // The DJ now opens the page for labels, without the parts that it leaves out.
  const recipient = await openAsRecipient(browser);
  await recipient.page.goto(`/l/${dj.token}`);
  await expect(
    recipient.page.getByRole("group", { name: "Would you like to sign it?" }),
  ).toBeVisible();
  await expect(recipient.page.getByText("Two sisters from the harbour.")).toHaveCount(0);
  await expect(recipient.page.getByRole("link", { name: "Instagram" })).toHaveCount(0);
  await expect(recipient.page.getByText("Jump to the best moment (2:15)")).toHaveCount(0);
  await expect(recipient.page.locator(`footer a[href="/l/${dj.token}/opt-out"]`)).toBeVisible();

  // Back to the role: a DJ has no page version here, so the normal page, with everything.
  await change.click();
  await dialog.getByRole("radio", { name: /^By their role/ }).check();
  await dialog.getByRole("button", { name: "Use this page" }).click();
  await expect(row.getByText("Listening page: Normal page")).toBeVisible();
  await recipient.page.reload();
  await expect(recipient.page.getByText("Two sisters from the harbour.")).toBeVisible();
  await expect(recipient.page.getByRole("link", { name: "Instagram" })).toBeVisible();
  await expect(recipient.page.getByText("Jump to the best moment (2:15)")).toBeVisible();

  // A track that is out has one page for everybody, so there is nothing to pick.
  await query(
    `update track set release_day_set_at = now(), released_at = now() where workspace_id = $1`,
    [workspaceId],
  );
  await page.reload();
  await expect(row.getByRole("heading", { level: 3 })).toContainText(person?.name ?? "?");
  await expect(change).toHaveCount(0);
  await recipient.close();
});
