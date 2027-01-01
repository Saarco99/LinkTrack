import { expect, test, type Locator } from "@playwright/test";
import {
  giveStarterTemplates,
  query,
  seedCampaign,
  takeTemplate,
} from "./support/campaign-message";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// The campaign is written directly: this spec is about templates, and sends nothing.

const selectAll = (field: Locator) => field.press("ControlOrMeta+a");

test("save a message as a template, use it again and manage it", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Maya Stone" }]);
  await page.goto(`/campaigns/${campaignId}/message`);
  const subject = page.getByRole("textbox", { name: "Subject" });
  const body = page.getByRole("textbox", { name: "Message" });
  await expect(page.getByText("No templates yet.")).toBeVisible();

  // The artist's own words, with fields.
  await subject.click();
  await selectAll(subject);
  await page.keyboard.type("{{first_name}}, my new one");
  await body.click();
  await selectAll(body);
  await page.keyboard.type("Hey {{first_name}}, here it is: {{listen_link}}");
  await expect(subject.locator("[data-field]")).toHaveCount(1);

  // Saving needs a name.
  await page.getByRole("button", { name: "Save as template" }).click();
  const saveDialog = page.getByRole("dialog", { name: "Save as template" });
  await saveDialog.getByRole("button", { name: "Save template" }).click();
  await expect(saveDialog).toContainText("This field is required.");
  await saveDialog.getByRole("textbox", { name: "Template name" }).fill("DJs I know");
  await saveDialog.getByRole("button", { name: "Save template" }).click();
  await expect(saveDialog).toBeHidden();
  await expect(page.getByText("Saved as the template “DJs I know”.")).toBeVisible();

  expect(
    await query("select name, subject, body from message_template where workspace_id = $1", [
      workspaceId,
    ]),
  ).toEqual([
    {
      name: "DJs I know",
      subject: "{{first_name}}, my new one",
      body: "Hey {{first_name}}, here it is: {{listen_link}}",
    },
  ]);

  // Once saved as a template, the words are kept, so another template
  // replaces them without asking. That one is not the artist's own either,
  // so theirs goes back in without asking, with its fields still fields.
  await giveStarterTemplates(workspaceId);
  await page.reload();
  await takeTemplate(page, "A label");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(subject).toContainText("a demo from");
  await page.getByRole("combobox", { name: "Pick a template" }).selectOption("DJs I know");
  await page.getByRole("button", { name: "Use template" }).click();
  await expect(subject).toHaveText("Name, my new one");
  await expect(subject.locator("[data-field]")).toHaveCount(1);
  await expect(body.locator("[data-field]")).toHaveCount(2);

  // Own words are never replaced without asking.
  await subject.click();
  await selectAll(subject);
  await page.keyboard.type("My own subject");
  await page.getByRole("button", { name: "Use template" }).click();
  const replace = page.getByRole("alertdialog");
  await expect(replace).toContainText("“DJs I know” comes with its own subject and message.");
  await replace.getByRole("button", { name: "Keep my text" }).click();
  await expect(subject).toHaveText("My own subject");
  await page.getByRole("button", { name: "Use template" }).click();
  await replace.getByRole("button", { name: "Replace my text" }).click();
  await expect(subject).toHaveText("Name, my new one");

  // The list: rename, then delete after a confirmation.
  await page.getByRole("link", { name: "Manage templates" }).click();
  await page
    .getByRole("alertdialog", { name: "Leave without saving?" })
    .getByRole("button", { name: "Leave without saving" })
    .click();
  await expect(page).toHaveURL(/\/campaigns\/templates$/);
  const all = page.getByRole("list", { name: "Your templates" });
  const list = all.getByRole("listitem").filter({ has: page.getByText(/DJs I know|Close DJs/) });
  await expect(list).toContainText("DJs I know");
  await list.getByRole("button", { name: "Rename" }).click();
  const nameField = list.getByRole("textbox", { name: "New name for “DJs I know”" });
  await nameField.fill(" ");
  await list.getByRole("button", { name: "Save name" }).click();
  await expect(list).toContainText("This field is required.");
  await nameField.fill("Close DJs");
  await list.getByRole("button", { name: "Save name" }).click();
  await expect(list).toContainText("Name saved.");
  await expect(list).toContainText("Close DJs");
  await expect(list.getByRole("button", { name: "Rename" })).toBeFocused();

  await list.getByRole("button", { name: "Delete “Close DJs”" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete “Close DJs”?" });
  await confirm.getByRole("button", { name: "Delete template" }).click();
  await expect(page.getByText("Template deleted.")).toBeVisible();
  await expect(list).toHaveCount(0);
  // The ones LinkTrack began the list with go the same way.
  for (const name of ["A label", "A DJ I don't know"]) {
    await all.getByRole("button", { name: `Delete “${name}”` }).click();
    await page.getByRole("button", { name: "Delete template" }).click();
    await expect(all.getByText(name, { exact: true })).toHaveCount(0);
  }
  await expect(page.getByText("No templates yet.")).toBeVisible();
});

test("one template can be where every new campaign's message starts", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Maya Stone" }]);
  for (const name of ["Labels", "DJs I know"]) {
    await query(
      `insert into message_template (workspace_id, name, subject, body) values ($1, $2, $3, $4)`,
      [workspaceId, name, `{{first_name}}, for ${name}`, "Hey {{first_name}}:\n{{listen_link}}"],
    );
  }
  const subject = page.getByRole("textbox", { name: "Subject" });
  const openMessageStep = async () => {
    await page.goto(`/campaigns/${campaignId}/message`);
    await expect(subject).toBeVisible();
  };

  // No default: LinkTrack's own friendly text, as before.
  await openMessageStep();
  await expect(subject).toContainText("what do you think of");

  await page.goto("/campaigns/templates");
  const list = page.getByRole("list", { name: "Your templates" });
  const labels = list.getByRole("listitem").filter({ hasText: "Labels" });
  const djs = list.getByRole("listitem").filter({ hasText: "DJs I know" });
  await labels.getByRole("button", { name: "Use for new campaigns: “Labels”" }).click();
  await expect(labels).toContainText("New campaigns now start with “Labels”.");
  await expect(labels).toContainText("Used for new campaigns");
  // Choosing another moves the default.
  await djs.getByRole("button", { name: "Use for new campaigns: “DJs I know”" }).click();
  await expect(djs).toContainText("Used for new campaigns");
  await expect(labels).not.toContainText("Used for new campaigns");
  await expect(djs.getByRole("button", { name: /^Stop using/ })).toBeFocused();
  if (process.env.E2E_SHOTS) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${process.env.E2E_SHOTS}/templates-default-phone.png` });
  }

  await openMessageStep();
  await expect(subject).toHaveText("Name, for DJs I know");
  // The template's text is not the artist's own: another one replaces it without asking.
  await takeTemplate(page, "Labels");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(subject).toHaveText("Name, for Labels");

  // Clearing it brings back LinkTrack's own text.
  await page.goto("/campaigns/templates");
  await djs.getByRole("button", { name: "Stop using for new campaigns: “DJs I know”" }).click();
  await expect(djs).toContainText("New campaigns start with LinkTrack’s own text again.");
  await openMessageStep();
  // What was picked before and never saved is still there, until the artist starts over.
  await expect(subject).toHaveText("Name, for Labels");
  await page.getByRole("button", { name: "Start over" }).click();
  await expect(subject).toContainText("what do you think of");

  // Deleting the default clears it too.
  await page.goto("/campaigns/templates");
  await labels.getByRole("button", { name: "Use for new campaigns: “Labels”" }).click();
  await expect(labels).toContainText("Used for new campaigns");
  await labels.getByRole("button", { name: "Delete “Labels”" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete “Labels”?" });
  await expect(confirm).toContainText("new campaigns start with LinkTrack’s own text again");
  await confirm.getByRole("button", { name: "Delete template" }).click();
  await expect(page.getByText("Template deleted.")).toBeVisible();
  await openMessageStep();
  await expect(subject).toContainText("what do you think of");
});
