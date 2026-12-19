import { expect, test, type Locator } from "@playwright/test";
import { query, seedCampaign } from "./support/campaign-message";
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

  // Back to a ready-made text: that one is not the artist's own, so the
  // template goes in without asking, with its fields still fields.
  await page.getByRole("button", { name: "A label" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Replace my text" }).click();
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
  await expect(page).toHaveURL(/\/campaigns\/templates$/);
  const list = page.getByRole("list", { name: "Your templates" });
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
  await expect(page.getByText("No templates yet.")).toBeVisible();
});
