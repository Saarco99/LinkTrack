import { expect, test, type Locator } from "@playwright/test";
import {
  giveStarterTemplates,
  query,
  seedCampaign,
  takeTemplate,
} from "./support/campaign-message";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { showPreview } from "./support/phone-preview";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

const write = async (field: Locator, text: string) => {
  await field.click();
  await field.press("ControlOrMeta+a");
  await field.page().keyboard.type(text);
};

test("an artist writes another text for WhatsApp, and each person gets theirs", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [
    { name: "Maya Stone" },
    { name: "Theo Sample", channel: "whatsapp" },
    { name: "Zoe Example", channel: "soundcloud" },
  ]);
  await page.goto(`/campaigns/${campaignId}/message`);
  const choices = page.getByRole("group", { name: "Who gets this text" });
  const choice = (name: string | RegExp) => choices.getByRole("button", { name });
  const body = page.getByRole("textbox", { name: "Message" });
  const preview = page.getByRole("region", { name: /What .+ gets/ });
  await expect(choices.getByRole("button")).toHaveText([
    "Everyone",
    "Email",
    "SoundCloud",
    "WhatsApp",
  ]);
  await expect(choice("Everyone")).toHaveAttribute("aria-pressed", "true");
  await write(body, "Dear {{first_name}}, the long story: {{listen_link}}");

  // Until there is another text, WhatsApp gets the one for everyone.
  await choice("WhatsApp").click();
  await expect(page.getByText("WhatsApp gets the text for everyone.")).toBeVisible();
  await expect(body).toHaveCount(0);
  await expect(preview).toContainText("To Theo Sample, on WhatsApp");
  await expect(preview).toContainText("Dear Theo, the long story:");

  await page.getByRole("button", { name: "Write another text for WhatsApp" }).click();
  await expect(body).toContainText("the long story");
  await expect(page.getByRole("textbox", { name: "Subject" })).toHaveCount(0);
  await write(body, "Yo {{first_name}} {{listen_link}}");
  await expect(preview).toContainText("Yo Theo");

  // The others keep the text for everyone, and the page says who gets it.
  await choice("Everyone").click();
  await expect(body).toContainText("the long story");
  await expect(preview).toContainText("Dear Maya, the long story:");
  await expect(page.getByText("This text goes to people on Email and SoundCloud.")).toBeVisible();

  // Taking the own text away can be undone.
  await choice(/^WhatsApp/).click();
  await page.getByRole("button", { name: "Use the text for everyone" }).click();
  await expect(preview).toContainText("Dear Theo");
  await page.getByRole("button", { name: "Take my text back" }).click();
  await expect(preview).toContainText("Yo Theo");

  // A mistake in a text that is not on screen is named with its platform.
  await write(body, "Yo {{nope}}");
  await choice("Email").click();
  await expect(page.getByText("Fix the text for WhatsApp first.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await choice(/^WhatsApp/).click();
  await write(body, "Yo {{first_name}} {{listen_link}}");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/3 messages/)).toBeVisible();
  await page.reload();
  await choice(/^WhatsApp/).click();
  await expect(body).toContainText("Yo Name");
  expect(
    await query(
      `select m.body from message m join campaign_recipient r on r.id = m.campaign_recipient_id
       where m.workspace_id = $1 order by r.display_name_snapshot`,
      [workspaceId],
    ),
  ).toEqual([
    { body: "Dear Maya, the long story: {{listen_link}}" },
    { body: "Yo Theo {{listen_link}}" },
    { body: "Dear Zoe, the long story: {{listen_link}}" },
  ]);
});

test("a template brings its subject to the text for emails, and to no other", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await giveStarterTemplates(workspaceId);
  const campaignId = await seedCampaign(workspaceId, [
    { name: "Maya Stone" },
    { name: "Theo Sample", channel: "whatsapp" },
  ]);
  await page.goto(`/campaigns/${campaignId}/message`);
  const choices = page.getByRole("group", { name: "Who gets this text" });
  const body = page.getByRole("textbox", { name: "Message" });
  const subject = page.getByRole("textbox", { name: "Subject" });
  await expect(subject).toContainText("what do you think of");

  await choices.getByRole("button", { name: "WhatsApp" }).click();
  await page.getByRole("button", { name: "Write another text for WhatsApp" }).click();
  await takeTemplate(page, "A label");
  await expect(body).toContainText("Would you sign it?");

  await choices.getByRole("button", { name: "Email" }).click();
  await page.getByRole("button", { name: "Write another text for Email" }).click();
  await expect(subject).toContainText("what do you think of");
  await takeTemplate(page, "A label");
  await expect(body).toContainText("Would you sign it?");
  await expect(subject).toContainText("a demo from");
});

test("a typed text for a platform is there again after Back", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [
    { name: "Maya Stone" },
    { name: "Theo Sample", channel: "whatsapp" },
  ]);
  await page.goto("/campaigns");
  await page.goto(`/campaigns/${campaignId}/message`);
  const whatsapp = page
    .getByRole("group", { name: "Who gets this text" })
    .getByRole("button", { name: /^WhatsApp/ });
  await whatsapp.click();
  await page.getByRole("button", { name: "Write another text for WhatsApp" }).click();
  const body = page.getByRole("textbox", { name: "Message" });
  await write(body, "Kept for Theo {{listen_link}}");
  await page.goBack();
  await page.goForward();
  await expect(page.getByText("This is the text you had not saved yet.")).toBeVisible();
  await whatsapp.click();
  await expect(body).toContainText("Kept for Theo");
});

test("with people on one platform there is nothing to choose", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Maya Stone" }]);
  await page.goto(`/campaigns/${campaignId}/message`);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Who gets this text" })).toHaveCount(0);
});

test("a text stays in sight when its platform is the only one left", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [
    { name: "Theo Sample", channel: "whatsapp" },
  ]);
  await query(
    `update campaign set subject_template = 'Hi', body_template = 'For everyone {{listen_link}}',
       channel_texts = $2 where id = $1`,
    [
      campaignId,
      JSON.stringify({ whatsapp: "Only for Theo {{listen_link}}", instagram: "{{listen_link}}" }),
    ],
  );
  await page.goto(`/campaigns/${campaignId}/message`);
  const choices = page.getByRole("group", { name: "Who gets this text" });
  await expect(choices.getByRole("button")).toHaveText([/Everyone/, /Instagram/, /WhatsApp/]);
  await expect(page.getByText(/^Every platform has a text of its own/)).toBeVisible();
  await choices.getByRole("button", { name: /^WhatsApp/ }).click();
  await expect(page.getByRole("textbox", { name: "Message" })).toContainText("Only for Theo");
  await choices.getByRole("button", { name: /^Instagram/ }).click();
  await expect(
    page.getByText("Nobody in this campaign is on Instagram at the moment."),
  ).toBeVisible();
});

test("the preview shows somebody who gets the text on screen", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [
    { name: "Ada Example", channel: "whatsapp" },
    { name: "Maya Stone" },
  ]);
  await query(
    `update campaign set subject_template = 'Hi', body_template = 'For everyone {{listen_link}}',
       channel_texts = '{"whatsapp":"Only for Ada {{listen_link}}"}' where id = $1`,
    [campaignId],
  );
  await page.goto(`/campaigns/${campaignId}/message`);
  const preview = page.getByRole("region", { name: /What .+ gets/ });
  await expect(preview).toContainText("For everyone");
  const choices = page.getByRole("group", { name: "Who gets this text" });
  await choices.getByRole("button", { name: /^WhatsApp/ }).click();
  await expect(preview).toContainText("Only for Ada");
  await choices.getByRole("button", { name: "Everyone" }).click();
  await expect(preview).toContainText("For everyone");
});

test("an empty text that is not on screen is named, and the keyboard keeps its place", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [
    { name: "Maya Stone" },
    { name: "Theo Sample", channel: "whatsapp" },
  ]);
  await page.goto(`/campaigns/${campaignId}/message`);
  const choices = page.getByRole("group", { name: "Who gets this text" });
  const body = page.getByRole("textbox", { name: "Message" });
  await choices.getByRole("button", { name: "WhatsApp" }).click();
  const writeOwn = page.getByRole("button", { name: "Write another text for WhatsApp" });
  await writeOwn.press("Enter");
  await expect(body).toBeFocused();
  await write(body, "Yo {{first_name}} {{listen_link}}");
  await page.getByRole("button", { name: "Use the text for everyone" }).press("Enter");
  await expect(writeOwn).toBeFocused();
  // Another choice in between loses nothing.
  await choices.getByRole("button", { name: "Email" }).click();
  await choices.getByRole("button", { name: "WhatsApp" }).click();
  await page.getByRole("button", { name: "Take my text back" }).press("Enter");
  await expect(body).toBeFocused();
  await expect(body).toContainText("Yo");

  await choices.getByRole("button", { name: "Everyone" }).click();
  await body.click();
  await body.press("ControlOrMeta+a");
  await body.press("Delete");
  await choices.getByRole("button", { name: /^WhatsApp/ }).click();
  await expect(page.getByText("Fix the text for Everyone first.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});

test("the choices fit a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [
    { name: "Maya Stone" },
    { name: "Theo Sample", channel: "whatsapp" },
    { name: "Zoe Example", channel: "soundcloud" },
  ]);
  await page.goto(`/campaigns/${campaignId}/message`);
  await page.getByRole("button", { name: "WhatsApp" }).click();
  await page.getByRole("button", { name: "Write another text for WhatsApp" }).click();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  await showPreview(page);
  await expect(page.getByText("To Theo Sample, on WhatsApp")).toBeVisible();
});
