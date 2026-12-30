import { expect, test, type Page } from "@playwright/test";
import { query, seedCampaign } from "./support/campaign-message";
import { approveAll, openMessage } from "./support/campaign-review";
import { canReachDatabase, signInAsNewMember } from "./support/member";

// Review is open in one tab while another one changes the messages: only the
// words the artist saw are approved. Fictional people and example.com only.

test.skip(!canReachDatabase, "needs database access");

/** A campaign with a saved message, open on Review; `share` saves another one in a second tab. */
async function review(page: Page) {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [
    { name: "Maya Stone" },
    { name: "Theo Sample" },
  ]);
  const share = async (body: string) => {
    const tab = await page.context().newPage();
    await tab.goto(`/campaigns/${campaignId}/message`);
    await tab.getByRole("textbox", { name: "Subject" }).fill("{{track}}");
    await tab.getByRole("textbox", { name: "Message" }).fill(body);
    await tab.getByRole("button", { name: "Save", exact: true }).click();
    await expect(tab.getByRole("status").filter({ hasText: "Message saved." })).toBeVisible();
    await tab.close();
  };
  await share("Hi {{first_name}}, first words\n{{listen_link}}");
  await page.goto(`/campaigns/${campaignId}/review`);
  const states = async () =>
    (
      await query<{ state: string }>(
        `select m.state from message m join campaign_recipient r on r.id = m.campaign_recipient_id
         where r.campaign_id = $1 order by m.state`,
        [campaignId],
      )
    ).map((row) => row.state);
  return { share, states };
}

test("“Approve all” leaves messages that changed in another tab", async ({ page }) => {
  const { share, states } = await review(page);
  await expect(page.getByRole("button", { name: "Approve and send 2 messages" })).toBeVisible();
  await share("Hi {{first_name}}, other words\n{{listen_link}}");

  await page.getByRole("button", { name: "Approve and send 2 messages" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Hold to send 2 messages" })
    .click({ delay: 2300 });
  await expect(
    page.getByText(
      "2 messages changed after you opened the page, so they were not approved: Maya Stone and Theo Sample. Read them again, then approve them.",
    ),
  ).toBeVisible();
  expect(await states()).toEqual(["draft", "draft"]);

  // Now the page shows the new words, so the same button approves them.
  const maya = await openMessage(page, "Maya Stone");
  await expect(maya.getByTestId("message-preview")).toContainText("other words");
  await approveAll(page, 2);
  expect(await states()).toEqual(["queued", "queued"]);
  await expect(page.getByText("changed after you opened the page")).toHaveCount(0);
});

test("a change behind the open question is not approved", async ({ page }) => {
  const { share, states } = await review(page);
  const maya = await openMessage(page, "Maya Stone");
  await maya.getByRole("button", { name: "Approve and send the message to Maya Stone" }).click();
  await expect.poll(states).toEqual(["draft", "queued"]);

  // Her email waits, so the page reads itself again every few seconds.
  const theo = await openMessage(page, "Theo Sample");
  await page.getByRole("button", { name: "Approve and send 1 message", exact: true }).click();
  await share("Hi {{first_name}}, other words\n{{listen_link}}");
  await expect(theo.getByTestId("message-preview")).toContainText("other words", {
    timeout: 20_000,
  });
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Hold to send 1 message" })
    .click({ delay: 2300 });
  await expect(
    page.getByText("The message to Theo Sample changed after you opened the page"),
  ).toBeVisible();
  expect(await states()).toEqual(["draft", "queued"]);
});

test("a text put back to the shared message is approved with the others", async ({ page }) => {
  const { states } = await review(page);
  const maya = await openMessage(page, "Maya Stone");
  await maya.getByText("Edit this message").click();
  await maya.getByRole("textbox", { name: "Message" }).fill("Only for Maya\n{{listen_link}}");
  await maya.getByRole("button", { name: "Save this message" }).click();
  await expect(maya.getByTestId("message-preview")).toContainText("Only for Maya");
  await maya.getByRole("button", { name: "Use the shared message" }).click();
  await expect(maya.getByTestId("message-preview")).toContainText("first words");
  await approveAll(page, 2);
  expect(await states()).toEqual(["queued", "queued"]);
});

test("one message is approved with the words on the page, also right after an edit", async ({
  page,
}) => {
  const { share, states } = await review(page);
  const maya = await openMessage(page, "Maya Stone");
  await share("Hi {{first_name}}, other words\n{{listen_link}}");
  await maya.getByRole("button", { name: "Approve and send the message to Maya Stone" }).click();
  await expect(
    maya.getByText(
      "This message changed after you opened the page, so it was not approved. Read it again, then approve it.",
    ),
  ).toBeVisible();
  await expect(maya.getByTestId("message-preview")).toContainText("other words");
  expect(await states()).toEqual(["draft", "draft"]);

  await maya.getByRole("button", { name: "Approve and send the message to Maya Stone" }).click();
  await expect.poll(states).toEqual(["draft", "queued"]);

  // The button saves the edit first, and approves what it saved.
  const theo = await openMessage(page, "Theo Sample");
  await theo.getByText("Edit this message").click();
  await theo.getByRole("textbox", { name: "Message" }).fill("Only for Theo\n{{listen_link}}");
  await theo.getByRole("button", { name: "Approve and send the message to Theo Sample" }).click();
  await expect.poll(states).toEqual(["queued", "queued"]);
  const [saved] = await query<{ body: string }>(
    "select body from message where body like 'Only for Theo%' order by updated_at desc limit 1",
    [],
  );
  expect(saved?.body).toContain("Only for Theo");
});
