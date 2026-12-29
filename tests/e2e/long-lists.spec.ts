import { expect, test } from "@playwright/test";
import { query, seedCampaign } from "./support/campaign-message";
import { approveAll } from "./support/campaign-review";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(!canReachDatabase, "needs the e2e database");

test("a long list comes in pages, and a search finds a row on any of them", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await query(
    `insert into track (workspace_id, title, updated_at)
     select $1, 'Echo ' || n, now() - n * interval '1 minute' from generate_series(1, 60) n`,
    [workspaceId],
  );
  await query(
    `insert into campaign (workspace_id, track_id, name, link_expiry_days, created_at)
     select $1, id, title || ' promo', 30, updated_at from track where workspace_id = $1`,
    [workspaceId],
  );

  await page.goto("/tracks");
  const main = page.getByRole("main");
  await expect(main.getByRole("listitem")).toHaveCount(50);
  await expect(main.getByRole("link", { name: "Echo 60" })).toHaveCount(0);
  await main.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(/\/tracks\?page=2$/);
  await expect(main.getByRole("link", { name: "Echo 60" })).toBeVisible();
  await expect(main.getByRole("listitem")).toHaveCount(10);

  // From page 2, for a track of page 1.
  const find = main.getByRole("searchbox", { name: "Find a track" });
  await find.fill("echo 49");
  await find.press("Enter");
  await expect(main.getByRole("listitem")).toHaveCount(1);
  await expect(main.getByRole("link", { name: "Echo 49" })).toBeVisible();
  await find.fill("nothing like it");
  await main.getByRole("button", { name: "Find" }).click();
  await expect(main.getByText("No track matches that.")).toBeVisible();
  await main.getByRole("link", { name: "Show all" }).click();
  await expect(find).toHaveValue("");
  await expect(main.getByRole("listitem")).toHaveCount(50);

  await page.goto("/campaigns");
  await expect(main.getByRole("row")).toHaveCount(26);
  await main.getByRole("searchbox", { name: "Find a campaign" }).fill("echo 60");
  await main.getByRole("button", { name: "Find" }).click();
  await expect(main.getByRole("row")).toHaveCount(2);
  await expect(main.getByRole("link", { name: "Echo 60 promo" })).toBeVisible();

  await page.setViewportSize({ width: 360, height: 740 });
  const wider = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
  expect(await wider()).toBe(0);
  await page.goto("/tracks");
  await expect(main.getByRole("listitem")).toHaveCount(50);
  expect(await wider()).toBe(0);
});

test("approves a campaign with more than a thousand messages at once", async ({ page }) => {
  // A thousand rows on one page take a slow computer a while.
  test.slow();
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, []);
  const people = 1_050;
  await query(
    `update campaign set subject_template = 'Night Drive', body_template = 'Hi {{listen_link}}'
     where id = $1`,
    [campaignId],
  );
  await query(
    `with person as (
       insert into contact (workspace_id, name, email, email_normalized)
       select $1, 'Person ' || n, 'p' || n || '@example.com', 'p' || n || '@example.com'
       from generate_series(1, $3::int) n returning id, email
     ), recipient as (
       insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel)
       select $1, $2, id, 'email' from person returning id, contact_id
     )
     insert into message (workspace_id, campaign_recipient_id, channel_account_id, to_address,
       subject, body)
     select $1, recipient.id, campaign.channel_account_id, person.email, 'Night Drive',
       'Hi {{listen_link}}'
     from recipient join person on person.id = recipient.contact_id
     join campaign on campaign.id = $2`,
    [workspaceId, campaignId, people],
  );

  await page.goto(`/campaigns/${campaignId}/review`);
  await approveAll(page, people);
  expect(
    await query(
      `select state, count(*)::int as count from message where workspace_id = $1 group by state`,
      [workspaceId],
    ),
  ).toEqual([{ state: "queued", count: people }]);
});
