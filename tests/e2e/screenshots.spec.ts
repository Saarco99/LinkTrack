import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedContacts } from "./support/contacts";

test.skip(
  process.env.CAPTURE_SCREENSHOTS !== "1",
  "set CAPTURE_SCREENSHOTS=1 to regenerate the README screenshots",
);
test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "screenshot capture requires the isolated E2E database and app",
);

const output = "docs/screenshots";

async function seedLibrary(workspaceId: string): Promise<{ trackTitle: string }> {
  const trackTitle = "Harbour Lights";
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `insert into artist_profile (workspace_id, display_name)
       values ($1, 'Nova Lights') on conflict do nothing`,
      [workspaceId],
    );
    await pool.query(
      `insert into track (workspace_id, title, version, bpm, genre)
       values ($1, $2, 'Extended Mix', 124, 'Melodic house')`,
      [workspaceId, trackTitle],
    );
    await pool.query(
      `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host,
         smtp_port, smtp_security, smtp_username, credentials_encrypted)
       values ($1, 'Nova Studio', 'Nova Lights', 'nova@example.com', 'smtp.example.com', 587,
         'starttls', 'nova@example.com', 'not-used-by-this-spec')`,
      [workspaceId],
    );
  } finally {
    await pool.end();
  }
  await seedContacts(workspaceId, [
    { name: "Mara Example", email: "mara@example.com", genres: ["Melodic house"] },
    { name: "Ines Example", email: "ines@example.com", genres: ["Deep house"] },
    { name: "Theo Example", email: "theo@example.com", genres: ["Techno"] },
  ]);
  return { trackTitle };
}

async function prepareReview(page: Page, trackTitle: string): Promise<void> {
  await page.getByRole("link", { name: "Campaigns", exact: true }).click();
  await page.getByRole("link", { name: "New campaign" }).click();
  await page.getByLabel("Campaign name").fill("Harbour Lights — DJ promo");
  await page
    .getByLabel("Track", { exact: true })
    .selectOption({ label: `${trackTitle} (Extended Mix) (no streaming link yet)` });
  await page.getByLabel("Send from").selectOption({ label: "Nova Studio <nova@example.com>" });
  await page.getByLabel("Plays per recipient").selectOption({ label: "3 plays" });
  await page.getByRole("button", { name: "Create campaign" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\/recipients$/);

  await page.getByLabel("Mara Example", { exact: true }).check();
  await page.getByLabel("Ines Example", { exact: true }).check();
  await page.getByRole("button", { name: "Add 2 contacts" }).click();
  await page.getByRole("link", { name: "Next: write the message" }).click();

  await page
    .getByRole("textbox", { name: "Subject" })
    .fill("A new one for your sets, {{first_name}}");
  await page
    .getByRole("textbox", { name: "Message" })
    .fill("Hi {{first_name}},\n\nI thought this might fit your sets:\n{{listen_link}}\n\n— Nova");
  await page.getByRole("button", { name: "Save and check all 2" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Saved. 2 drafts updated." }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Review messages" }).first().click();
  await expect(page.getByRole("article", { name: "Mara Example" })).toBeVisible();
}

async function settleFonts(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
}

test("capture fictional desktop and iPhone README screenshots", async ({ browser, page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { trackTitle } = await seedLibrary(workspaceId);

  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: /Nova Lights/ })).toBeVisible();
  await settleFonts(page);
  await page.screenshot({ path: `${output}/home-desktop.png`, fullPage: true });

  await page.getByRole("link", { name: "Tracks", exact: true }).click();
  await expect(page.getByRole("link", { name: /Harbour Lights/ })).toBeVisible();
  await settleFonts(page);
  await page.screenshot({ path: `${output}/tracks-desktop.png`, fullPage: true });

  await page.getByRole("link", { name: "Contacts", exact: true }).click();
  await expect(page.getByRole("link", { name: "Mara Example" })).toBeVisible();
  await settleFonts(page);
  await page.screenshot({ path: `${output}/contacts-desktop.png`, fullPage: true });

  await prepareReview(page, trackTitle);
  await settleFonts(page);
  await page.screenshot({ path: `${output}/campaign-review-desktop.png`, fullPage: true });

  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  try {
    const { workspaceId: phoneWorkspaceId } = await signInAsNewMember(phone, {
      ownWorkspace: true,
    });
    await seedLibrary(phoneWorkspaceId);
    await phone.reload();
    await expect(phone.getByRole("heading", { name: /Nova Lights/ })).toBeVisible();
    await prepareReview(phone, trackTitle);
    await settleFonts(phone);
    await phone.screenshot({ path: `${output}/inbox-check-iphone-13.png`, fullPage: true });
  } finally {
    await phone.close();
  }
});
