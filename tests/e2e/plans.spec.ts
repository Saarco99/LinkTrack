import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { E2E_MAIL_DATABASE_URL } from "./config";
import { setPlatformAccess } from "./support/admin";
import { signInAsNewMember } from "./support/member";

// Runs against the second instance, where plans are on.

async function query(text: string, values: unknown[]): Promise<void> {
  const pool = new Pool({ connectionString: E2E_MAIL_DATABASE_URL, max: 1 });
  try {
    await pool.query(text, values);
  } finally {
    await pool.end();
  }
}

test("a new artist is on Basic, and a plan they are given counts at once", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, {
    ownWorkspace: true,
    secondInstance: true,
  });
  await page.getByRole("link", { name: "Plan", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You are on Basic" })).toBeVisible();
  await expect(page.getByText("0 MB of 1 GB used")).toBeVisible();
  await expect(page.getByRole("listitem", { name: "Basic" })).toContainText("Your plan");
  await expect(page.getByRole("listitem", { name: "Pro" })).toContainText("Opens soon");

  await query(
    `insert into workspace_plan_grant (workspace_id, plan, ends_at, note)
     values ($1, 'pro', '2999-01-31T23:59:59.999Z', 'Beta tester')`,
    [workspaceId],
  );
  await page.reload();
  await expect(page.getByRole("heading", { name: "You are on Pro" })).toBeVisible();
  await expect(page.getByText("It lasts until Jan 31, 2999")).toBeVisible();
  await expect(page.getByText("0 MB of 10 GB used")).toBeVisible();
  // The admin's reason is not for the artist.
  await expect(page.getByText("Beta tester")).toHaveCount(0);
});

test("full storage is explained, and the page fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const { workspaceId } = await signInAsNewMember(page, {
    ownWorkspace: true,
    secondInstance: true,
  });
  await query(
    `with t as (insert into track (workspace_id, title) values ($1, 'Long Set') returning id)
     insert into track_audio (workspace_id, track_id, storage_key, original_name, content_type, size_bytes)
     select $1, id, $2, 'long-set.wav', 'audio/wav', 1073741824 from t`,
    [workspaceId, `${workspaceId}/long-set.wav`],
  );
  await page.goto("/settings/plan");
  await expect(page.getByText("1 GB of 1 GB used")).toBeVisible();
  await expect(page.getByText("Your storage is full")).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: test.info().outputPath("plan-phone.png"), fullPage: true });
});

test("two accounts with one mailbox share Basic, and the admin sees them", async ({
  page,
  browser,
}) => {
  const name = randomUUID().replaceAll("-", "");
  const member = { ownWorkspace: true, secondInstance: true };
  const first = await signInAsNewMember(await (await browser.newContext()).newPage(), member);
  const second = await signInAsNewMember(page, member);
  for (const [userId, email] of [
    [first.userId, `${name}@gmail.com`],
    [second.userId, `${name}+two@gmail.com`],
  ]) {
    await query(`update "user" set email = $2, email_verified = true where id = $1`, [
      userId,
      email,
    ]);
  }
  await query(
    `with t as (insert into track (workspace_id, title) values ($1, 'Long Set') returning id)
     insert into track_audio (workspace_id, track_id, storage_key, original_name, content_type, size_bytes)
     select $1, id, $2, 'long-set.wav', 'audio/wav', 536870912 from t`,
    [first.workspaceId, `${first.workspaceId}/long-set.wav`],
  );
  await page.goto("/settings/plan");
  await expect(page.getByText("512 MB of 1 GB used")).toBeVisible();
  await expect(page.getByText("This counts 512 MB in your other accounts.")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("plan-shared.png"), fullPage: true });

  await setPlatformAccess(second.userId, { admin: true, twoFactor: true, secondInstance: true });
  await page.goto(`/admin/users/${second.userId}`);
  await expect(
    page.getByRole("heading", { name: "Other accounts with the same mailbox" }),
  ).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("admin-shared.png"), fullPage: true });
  await page.getByRole("link", { name: `${name}@gmail.com` }).click();
  await expect(page.getByRole("heading", { name: `${name}@gmail.com` })).toBeVisible();
});

test("teams and groups can write for a deal, below the plans", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of ["/plans", "/settings/plan"]) {
    if (path === "/settings/plan") {
      await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
    }
    await page.goto(path);
    const box = page.getByRole("region", { name: "Teams and groups" });
    await expect(box).toContainText("For a label, a management company or a group of artists");
    await expect(box.getByRole("link", { name: "Email us about a team deal" })).toHaveAttribute(
      "href",
      "mailto:support@example.com?subject=Team%20or%20group%20deal%20for%20LinkTrack",
    );
  }
  await page.goto("/plans");
  await page.getByRole("region", { name: "Teams and groups" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("plans-team-deals-phone.png") });
});
