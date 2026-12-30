import { devices, expect, test, type Locator, type Page } from "@playwright/test";
import { query, seedCampaign, type Person, type SeedOptions } from "./support/campaign-message";
import { openMessage as openRow } from "./support/campaign-review";
import { openDisclosure } from "./support/disclosure";
import { showPreview } from "./support/phone-preview";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// The campaign is written directly: this spec is about its message, and sends nothing.

async function openMessage(page: Page, people: readonly Person[], options?: SeedOptions) {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, people, options);
  await page.goto(`/campaigns/${campaignId}/message`);
  return {
    workspaceId,
    campaignId,
    subject: page.getByRole("textbox", { name: "Subject" }),
    body: page.getByRole("textbox", { name: "Message" }),
    preview: page.getByRole("region", { name: /What .+ gets|Example of what people get/ }),
  };
}

const selectAll = (field: Locator) => field.press("ControlOrMeta+a");

test("an artist writes a message with tags and sees what each person gets", async ({ page }) => {
  const { campaignId, subject, body, preview } = await openMessage(page, [
    { name: "Maya Stone" },
    { name: "Theo Sample", channel: "soundcloud" },
    { name: "Zoe Example" },
  ]);

  // A new campaign starts from a text that is ready to send.
  await expect(page.getByRole("button", { name: "A friend" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(preview).toContainText("Maya, Night Drive (Extended Mix) before it's out");
  await expect(page.getByText("Has a name, a track and a listening link")).toBeVisible();

  // Typed, inserted and typed-as-code fields all become tags.
  await subject.click();
  await selectAll(subject);
  await page.keyboard.type("For ");
  await page.getByRole("button", { name: "Add Name" }).click();
  await page.keyboard.type(", from {{artist}}");
  await expect(subject).toHaveText("For Name, from My name");
  await expect(subject.locator("[data-field]")).toHaveCount(2);
  // The own words no longer match a starting text.
  await expect(page.getByRole("button", { name: "A friend" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  await body.click();
  await selectAll(body);
  await page.keyboard.type("Hi {{first_name}},");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Here is ");
  await page.getByRole("button", { name: "Add Track" }).click();
  await expect(page.getByText("Still missing: a listening link")).toBeVisible();
  await expect(page.getByText("This message has no listening link.")).toBeVisible();
  await page.keyboard.type(":");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Add Listening link" }).click();
  await expect(page.getByText("Has a name, a track and a listening link")).toBeVisible();

  // Exactly the email, with the private link masked.
  await expect(preview).toContainText("For Maya, from Nova Lights");
  await expect(preview).toContainText("From Nova Lights, to Maya Stone");
  await expect(preview).toContainText("1 of 3");
  const mayaText = await preview.getByTestId("message-preview").innerText();
  expect(mayaText).toContain("Hi Maya,\n\nHere is Night Drive (Extended Mix):\nhttp");
  expect(mayaText).toContain("/l/••••••••");
  expect(mayaText).toContain("/l/••••••••/opt-out");

  await page.getByRole("button", { name: "Next person" }).click();
  await expect(preview).toContainText("To Theo Sample, on SoundCloud");
  await expect(preview).not.toContainText("For Theo, from Nova Lights");
  await page.getByRole("button", { name: "Next person" }).click();
  await expect(preview).toContainText("3 of 3");
  await expect(preview).toContainText("For Zoe, from Nova Lights");
  await expect(page.getByRole("button", { name: "Next person" })).toBeDisabled();
  const zoeText = await preview.getByTestId("message-preview").innerText();

  await expect(page.getByText("Next saves your message. Nothing is sent yet.")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Message saved. 3 drafts updated." }),
  ).toBeVisible();

  // Stored in the same format as before.
  const [stored] = await query<{ subject_template: string; body_template: string }>(
    "select subject_template, body_template from campaign where id = $1",
    [campaignId],
  );
  expect(stored?.subject_template).toBe("For {{first_name}}, from {{artist}}");
  expect(stored?.body_template.replaceAll("\r\n", "\n")).toBe(
    "Hi {{first_name}},\n\nHere is {{track}}:\n{{listen_link}}",
  );

  // The review step shows the same text, still waiting for approval.
  await page.getByRole("button", { name: "Next: review 3 messages" }).click();
  const zoe = await openRow(page, "Zoe Example");
  await expect(zoe).toContainText("For Zoe, from Nova Lights");
  expect(await zoe.getByTestId("message-preview").innerText()).toBe(zoeText);
  await expect(zoe.getByText("Draft", { exact: true })).toBeVisible();

  // A message of their own is kept, and the preview says so.
  await zoe.getByText("Edit this message").click();
  await zoe.getByRole("textbox", { name: "Message" }).fill("Only for you, Zoe:\n{{listen_link}}");
  await expect(
    zoe.getByRole("textbox", { name: "Message" }).locator("[data-field=listen_link]"),
  ).toHaveText("Listening link");
  await zoe.getByRole("button", { name: "Save this message" }).click();
  await expect(zoe.getByTestId("message-preview")).toContainText("Only for you, Zoe:");
  await page.goto(`/campaigns/${campaignId}/message`);
  await expect(body).toContainText("Here is Track:");
  await page.getByRole("button", { name: "Next person" }).click();
  await page.getByRole("button", { name: "Next person" }).click();
  await expect(preview).toContainText("You wrote Zoe a message of their own.");
  await expect(preview).toContainText("Only for you, Zoe:");
});

test("tags are added, deleted, copied and undone as one piece", async ({ page }) => {
  const { subject, body } = await openMessage(page, [{ name: "Maya Stone" }]);

  await subject.click();
  await selectAll(subject);
  await page.keyboard.type("Hi {{first_name}}");
  await expect(subject).toHaveText("Hi Name");
  await page.keyboard.press("Backspace");
  await expect(subject).toHaveText("Hi");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(subject).toHaveText("Hi Name");
  // The caret steps over a tag, and typing goes where it is.
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("dear ");
  await expect(subject).toHaveText("Hi dear Name");
  // A click on a tag puts the caret beside it.
  const tag = subject.locator("[data-field=first_name]");
  await tag.click({ position: { x: 3, y: 8 } });
  await page.keyboard.type("old ");
  await expect(subject).toHaveText("Hi dear old Name");
  const width = (await tag.boundingBox())?.width ?? 0;
  await tag.click({ position: { x: width - 3, y: 8 } });
  await page.keyboard.type("!");
  await expect(subject).toHaveText("Hi dear old Name!");
  // The subject stays on one line.
  await page.keyboard.press("Enter");
  await expect(page.locator("input[name=subject]")).toHaveValue("Hi dear old {{first_name}}!");

  // Copying puts the stored format on the clipboard, and pasting reads it.
  await selectAll(subject);
  await page.keyboard.press("ControlOrMeta+c");
  await body.click();
  await selectAll(body);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(body).toHaveText("Hi dear old Name!");
  await expect(body.locator("[data-field=first_name]")).toHaveCount(1);

  // Everything works from the keyboard, the fields behind "More" included.
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Tab");
  const more = page.getByRole("button", { name: "More…" });
  await expect(more).toBeFocused();
  await expect(page.getByRole("button", { name: "Add Nickname" })).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(more).toHaveAttribute("aria-expanded", "true");
  // This track has no SoundCloud link to offer.
  await expect(page.getByRole("button", { name: "Add SoundCloud link" })).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Add Nickname" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(body).toBeFocused();
  await expect(body).toHaveText("Hi dear old Name! Nickname");
  await expect(more).toHaveAttribute("aria-expanded", "false");

  // A field the subject cannot hold goes into the message instead.
  await subject.click();
  await page.getByRole("button", { name: "Add Listening link" }).click();
  await expect(body.locator("[data-field=listen_link]")).toHaveCount(1);
  await expect(subject.locator("[data-field=listen_link]")).toHaveCount(0);
});

test("a tag is picked with a click, then removed or changed", async ({ page }) => {
  const { subject, body } = await openMessage(page, [{ name: "Maya Stone" }]);
  await body.click();
  await selectAll(body);
  await page.keyboard.type("Hear {{track}}, {{first_name}}.");
  const bar = page.getByRole("group", { name: "Add to the message" });
  const track = body.locator("[data-field=track]");
  const saved = page.locator("input[name=body]");

  await track.click();
  await expect(track).toHaveAttribute("data-picked");
  await expect(bar.getByRole("button", { name: "Add Name" })).toHaveCount(0);
  await bar.getByRole("button", { name: "Remove" }).click();
  await expect(saved).toHaveValue("Hear, {{first_name}}.");
  await expect(body).toBeFocused();
  await expect(bar.getByRole("button", { name: "Add Name" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(saved).toHaveValue("Hear {{track}}, {{first_name}}.");

  await track.click();
  await bar.getByRole("button", { name: "Change to…" }).click();
  await bar.getByRole("button", { name: "Change to Genre" }).click();
  await expect(saved).toHaveValue("Hear {{genre}}, {{first_name}}.");

  // Deleting takes the picked tag, on whichever side of it the press was.
  const genre = body.locator("[data-field=genre]");
  const wide = (await genre.boundingBox())?.width ?? 0;
  for (const x of [3, wide - 3]) {
    for (const key of ["Backspace", "Delete"]) {
      await genre.click({ position: { x, y: 8 } });
      await expect(genre).toHaveAttribute("data-picked");
      await page.keyboard.press(key);
      await expect(saved).toHaveValue("Hear, {{first_name}}.");
      await page.keyboard.press("ControlOrMeta+z");
      await expect(saved).toHaveValue("Hear {{genre}}, {{first_name}}.");
    }
  }

  // The arrow keys pick a tag too, and a screen reader hears it. The text stays in place.
  const above = async () => (await body.boundingBox())?.y;
  const before = await above();
  // Not with Home: on a Mac it moves the page and not the caret.
  await genre.click({ position: { x: 3, y: 8 } });
  await bar.getByRole("button", { name: "Keep" }).click();
  await expect(genre).not.toHaveAttribute("data-picked");
  await page.keyboard.press("ArrowRight");
  await expect(genre).toHaveAttribute("data-picked");
  await expect(page.getByText(/^Genre is selected\./)).toBeAttached();
  expect(await above()).toBe(before);
  await page.keyboard.press("Shift+Tab");
  await expect(bar.getByRole("button", { name: "Keep Genre" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(body).toBeFocused();
  await expect(genre).not.toHaveAttribute("data-picked");

  // Typing, "Keep" and the other text all let go of a tag.
  const name = body.locator("[data-field=first_name]");
  await name.click();
  await expect(name).toHaveAttribute("data-picked");
  await page.keyboard.type("x");
  await expect(name).not.toHaveAttribute("data-picked");
  await name.click();
  await bar.getByRole("button", { name: "Keep" }).click();
  await expect(name).not.toHaveAttribute("data-picked");
  await expect(body).toBeFocused();
  await name.click();
  const inSubject = subject.locator("[data-field=first_name]");
  await inSubject.click();
  await expect(name).not.toHaveAttribute("data-picked");
  await expect(inSubject).toHaveAttribute("data-picked");
  const subjectBar = page.getByRole("group", { name: "Add to the subject" });
  await subjectBar.getByRole("button", { name: "Change to…" }).click();
  // A field the subject cannot hold is not offered there.
  await expect(subjectBar.getByRole("button", { name: "Change to Listening link" })).toHaveCount(0);
});

test("with a phone's keyboard open the tags stay in sight, and deleting keeps the page still", async ({
  page,
  browser,
  context,
}) => {
  const { campaignId } = await openMessage(page, [{ name: "Maya Stone" }]);
  const phone = await browser.newContext({
    ...devices["iPhone 15"],
    baseURL: new URL(page.url()).origin,
    storageState: await context.storageState(),
  });
  const phonePage = await phone.newPage();
  // No emulator opens a keyboard: the part of the page above it is told by hand.
  await phonePage.addInitScript(() => {
    const viewport = new EventTarget();
    const state = { height: 659, offsetTop: 0, scale: 1 };
    for (const key of ["height", "offsetTop", "scale"] as const) {
      Object.defineProperty(viewport, key, { get: () => state[key] });
    }
    Object.defineProperty(window, "visualViewport", { value: viewport });
    window.addEventListener("test-keyboard", () => {
      state.height = 330;
      viewport.dispatchEvent(new Event("resize"));
    });
  });
  await phonePage.goto(`/campaigns/${campaignId}/message`);
  const body = phonePage.getByRole("textbox", { name: "Message" });
  // Text that a tool fills in while the editor starts is lost.
  await expect(body).toHaveAttribute("data-lexical-editor", "true");
  await body.fill(`${"A line of the message.\n".repeat(30)}The very last line of the message`);
  await expect(body).toContainText("The very last line of the message");
  await expect(body).toBeFocused();
  const barAbove = phonePage.locator("[data-above-keyboard]");
  await expect(barAbove).toHaveCount(0);
  await phonePage.evaluate(() => window.dispatchEvent(new Event("test-keyboard")));
  await expect(barAbove).toBeVisible();
  const box = await barAbove.boundingBox();
  expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(330);

  // The caret stands near the bar, where the page used to make room for bars that
  // the keyboard covers. The very first delete must not move it, nor 50 of them.
  await expect(body).toBeFocused();
  await phonePage.keyboard.type("!");
  const caretBottom = () =>
    phonePage.evaluate(
      () => document.getSelection()?.getRangeAt(0).getBoundingClientRect().bottom ?? 0,
    );
  const barTop = (await barAbove.boundingBox())?.y ?? 0;
  await phonePage.evaluate((by) => window.scrollBy(0, by), (await caretBottom()) - barTop + 25);
  const place = () => phonePage.evaluate(() => window.scrollY);
  const start = await place();
  for (let count = 0; count < 50; count++) {
    await phonePage.keyboard.press("Backspace");
    expect(await place()).toBe(start);
  }
  await phonePage.screenshot({ path: test.info().outputPath("keyboard-open.png") });

  // The caret is above the bar, where it can be seen.
  expect(await caretBottom()).toBeLessThan(barTop);
  await barAbove.getByRole("button", { name: "Add Track" }).tap();
  await expect(body).toBeFocused();
  await expect(body.locator("[data-field=track]")).toHaveCount(1);
  await body.locator("[data-field=track]").tap();
  await phonePage.screenshot({ path: test.info().outputPath("tag-picked.png") });
  await barAbove.getByRole("button", { name: "Remove" }).tap();
  await expect(body.locator("[data-field=track]")).toHaveCount(0);
  await barAbove.getByRole("button", { name: "More…" }).tap();
  await phonePage.screenshot({ path: test.info().outputPath("more-open.png") });
  await expect(barAbove.getByRole("button", { name: "Add Nickname" })).toBeInViewport();

  // A preset has no bar of steps, and its text stays above the tag buttons too.
  await phonePage.goto("/campaigns/presets/new");
  await expect(body).toHaveAttribute("data-lexical-editor", "true");
  await body.fill("A line of the preset.\n".repeat(30));
  await phonePage.evaluate(() => window.dispatchEvent(new Event("test-keyboard")));
  await expect(barAbove).toBeVisible();
  await phonePage.keyboard.type("The last line");
  await expect
    .poll(async () => (await caretBottom()) - ((await barAbove.boundingBox())?.y ?? 0))
    .toBeLessThan(0);
  // A line that wraps, or text that something above it pushes down, comes back into sight.
  const aboveBar = async () => (await caretBottom()) - ((await barAbove.boundingBox())?.y ?? 0);
  await phonePage.keyboard.type(" goes on for so long that it needs another line of its own");
  await expect.poll(aboveBar).toBeLessThan(0);
  await body.evaluate((field) => {
    field.style.marginTop = "60px";
  });
  await phonePage.keyboard.type(" here");
  await expect.poll(aboveBar).toBeLessThan(0);
  await phonePage.screenshot({ path: test.info().outputPath("preset-keyboard-open.png") });
  await phone.close();
});

test("text put in by another tool replaces all of the old text", async ({ page }) => {
  const { body } = await openMessage(page, [{ name: "Maya Stone" }]);
  await expect(body.locator("[data-field]").last()).toHaveText("My name");
  await body.click();
  // Tools that fill in text may insert it before the browser reports the selection.
  await body.evaluate((field) => {
    window.addEventListener("selectionchange", (event) => event.stopImmediatePropagation(), true);
    document.getSelection()?.selectAllChildren(field);
  });
  await page.keyboard.insertText("Only this");
  await expect(body).toHaveText("Only this");
});

test("a track with a SoundCloud link offers it under More", async ({ page }) => {
  const { body, preview } = await openMessage(page, [{ name: "Maya Stone" }], {
    soundcloudLink: true,
  });
  const more = page.getByRole("button", { name: "More…" });
  const soundcloud = page.getByRole("button", { name: "Add SoundCloud link" });
  // A press before the page's scripts run does nothing.
  await expect(async () => {
    if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
    await expect(soundcloud).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await soundcloud.click();
  await expect(body.locator("[data-field=soundcloud_link]")).toHaveText("SoundCloud link");
  await expect(preview).toContainText(/\/l\/•+\/soundcloud/);
});

test("starting texts fill the message and never replace own words without asking", async ({
  page,
}) => {
  const { subject, body, preview } = await openMessage(page, []);
  const dj = page.getByRole("button", { name: "A DJ I don't know" });
  const label = page.getByRole("button", { name: "A label" });

  // Nobody is in the campaign yet: the preview says that it is an example.
  await expect(preview).toContainText("Nobody is in this campaign yet");
  await expect(preview).toContainText("Hi Sam,");
  await expect(page.getByRole("button", { name: "Next: pick people" })).toBeEnabled();

  await dj.click();
  await expect(dj).toHaveAttribute("aria-pressed", "true");
  await expect(body).toContainText("I'm My name. Track isn't released yet");

  await subject.fill("My own subject");
  await label.click();
  const dialog = page.getByRole("alertdialog", { name: "Replace your text?" });
  await dialog.getByRole("button", { name: "Keep my text" }).click();
  await expect(subject).toHaveText("My own subject");
  await label.click();
  await dialog.getByRole("button", { name: "Replace my text" }).click();
  await expect(label).toHaveAttribute("aria-pressed", "true");
  await expect(subject).toHaveText("Name, a demo from My name");
});

test("the composer says in plain words what is wrong", async ({ page }) => {
  const { subject, body, preview } = await openMessage(page, [{ name: "Maya Stone" }]);
  const save = page.getByRole("button", { name: "Next: review the message" });

  // A value nobody filled in.
  await body.fill("Hi {{first_name}}, it runs at {{bpm}} BPM:\n{{listen_link}}");
  await expect(preview).toContainText(
    "BPM has no value for Maya, so this message can't be written",
  );
  await expect(save).toBeEnabled();

  // A field that does not exist.
  await body.fill("Hi {{nope}}\n{{listen_link}}");
  await expect(page.getByText("LinkTrack can't fill in “nope”.")).toBeVisible();
  await expect(body).toHaveAttribute("aria-invalid", "true");
  await expect(body).toHaveAccessibleDescription(/LinkTrack can't fill in “nope”/);
  await expect(preview).toContainText("Fix the problem shown under your text");
  await expect(save).toBeDisabled();

  // A field in the wrong place is called by its name.
  await body.fill("Hi {{first_name}}\n{{listen_link}}");
  await subject.fill("{{listen_link}}");
  await expect(
    page.getByText("“Listening link” can only go in the message, not the subject."),
  ).toBeVisible();

  // More text than fits.
  await subject.fill("a".repeat(203));
  await expect(page.getByText("This is 3 characters too long.")).toBeVisible();
  await expect(save).toBeDisabled();
});

test("the message screen fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { body, preview } = await openMessage(page, [
    { name: "Maximiliana Longname-Example-Of-The-Northern-Lights" },
    { name: "Maya Stone" },
  ]);
  await body.fill(`{{track}}\n${"https://example.com/".padEnd(300, "x")}\n{{listen_link}}`);
  await page.getByRole("button", { name: "More…" }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // The preview is one tap away, over the page, and keeps the person that was picked.
  await expect(preview).toBeHidden();
  const top = () => page.evaluate(() => window.scrollY);
  const before = await top();
  await showPreview(page);
  await expect(preview).toContainText("Night Drive (Extended Mix)");
  await page.getByRole("button", { name: "Next person" }).click();
  await expect(preview).toContainText("What Maya gets");
  await page.screenshot({ path: test.info().outputPath("preview-open-phone.png") });
  await page.getByRole("button", { name: "Hide preview" }).click();
  await expect(preview).toBeHidden();
  expect(await top()).toBe(before);
  await expect(page.getByRole("button", { name: "Show preview" })).toBeFocused();
  // A tap does the same, and a drag over the open preview leaves the page where it is.
  await page.getByRole("button", { name: "Show preview" }).click();
  await expect(preview).toContainText("What Maya gets");
  for (const y of [300, 820]) {
    await page.mouse.move(100, y);
    await page.mouse.wheel(0, 400);
    await page.mouse.wheel(0, -900);
  }
  await page.waitForTimeout(200);
  expect(await top()).toBe(before);
  // A phone turned to a wide screen shows it beside the text.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole("button", { name: "Hide preview" })).toHaveCount(0);
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("What Maya gets");
  await expect(body).toBeVisible();
});

test("a corrected track title reaches every draft but the personal one", async ({ page }) => {
  const { campaignId, subject, body } = await openMessage(page, [
    { name: "Maya Stone" },
    { name: "Theo Sample" },
    { name: "Zoe Example" },
  ]);
  await subject.fill("{{track}}");
  await body.fill("Hi {{first_name}}, this is {{track}}\n{{listen_link}}");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Message saved. 3 drafts updated." }),
  ).toBeVisible();

  await page.goto(`/campaigns/${campaignId}/review`);
  const theo = await openRow(page, "Theo Sample");
  await theo.getByText("Edit this message").click();
  await theo.getByRole("textbox", { name: "Message" }).fill("Only for Theo:\n{{listen_link}}");
  await theo.getByRole("button", { name: "Save this message" }).click();
  await expect(theo.getByTestId("message-preview")).toContainText("Only for Theo:");

  const [track] = await query<{ id: string }>("select track_id as id from campaign where id = $1", [
    campaignId,
  ]);
  await page.goto(`/tracks/${track?.id}`);
  await openDisclosure(page, "Details");
  await page.getByLabel("Title", { exact: true }).fill("Harbour Lights");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  await page.goto(`/campaigns/${campaignId}/review`);
  const maya = await openRow(page, "Maya Stone");
  await expect(maya.getByTestId("message-preview")).toContainText("this is Harbour Lights");
  await expect((await openRow(page, "Theo Sample")).getByTestId("message-preview")).toContainText(
    "Only for Theo:",
  );

  // Only Theo's text is his own, so a new shared message reaches the other two.
  await page.goto(`/campaigns/${campaignId}/message`);
  await subject.fill("New: {{track}}");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Message saved. 2 drafts updated" }),
  ).toContainText("1 personal message");
});
