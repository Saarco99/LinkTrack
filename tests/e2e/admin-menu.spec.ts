import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { emailOf, setPlatformAccess } from "./support/admin";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { signOut } from "./support/person-menu";

test.skip(!canReachDatabase, "needs the e2e database");

const adminLinks = (page: Page) => page.locator('a[href^="/admin"]');

async function openAdminAsAdmin(page: Page): Promise<string> {
  const { userId } = await signInAsNewMember(page, { ownWorkspace: true });
  await setPlatformAccess(userId, { admin: true, twoFactor: true });
  await page.goto("/admin");
  await expect(page.getByText("Sign-ups, last 7 days")).toBeVisible();
  return userId;
}

/** An artist with a support ticket and a line in the admin audit list. */
async function artistInAdminLists(page: Page) {
  const { userId, workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  const words = `Ticket words ${userId}`;
  try {
    const ticket = await pool.query<{ id: string }>(
      "insert into support_ticket (workspace_id, user_id, message) values ($1, $2, $3) returning id",
      [workspaceId, userId, words],
    );
    await pool.query(
      "insert into admin_audit_event (action, target_type, target_id, note) values ('user_signed_out', 'user', $1, $2)",
      [userId, words],
    );
    return { userId, ticketId: ticket.rows[0]?.id ?? "", words, email: await emailOf(userId) };
  } finally {
    await pool.end();
  }
}

/** What the server answers for a page: as a document, and as the app asks for it. */
async function answersFor(page: Page, path: string): Promise<string> {
  const [html, inApp] = await Promise.all([
    page.request.get(path),
    page.request.get(path, { headers: { RSC: "1" } }),
  ]);
  expect(html.ok(), path).toBe(true);
  expect(inApp.ok(), path).toBe(true);
  expect(inApp.headers()["content-type"], path).toContain("text/x-component");
  return `${await html.text()}\n${await inApp.text()}`;
}

test("no admin page sends a regular account anything about others", async ({ page, browser }) => {
  const others = await browser.newContext();
  try {
    const artist = await artistInAdminLists(await others.newPage());
    const lists = ["/users", `/users/${artist.userId}`, "/tickets", `/tickets/${artist.ticketId}`];
    const audit = `/audit?target=${artist.userId}`;

    // An admin's answers hold it, so its absence below means something.
    const adminPage = await others.newPage();
    await openAdminAsAdmin(adminPage);
    for (const path of [...lists, audit]) {
      const answer = await answersFor(adminPage, `/admin${path}`);
      expect(answer.includes(artist.email) || answer.includes(artist.words), path).toBe(true);
    }

    await signInAsNewMember(page, { ownWorkspace: true });
    const rest = ["", "/health", "/plans", "/legal", "/two-factor"];
    for (const path of [...lists, audit, ...rest]) {
      const answer = await answersFor(page, `/admin${path}`);
      expect(answer, path).not.toContain(artist.email);
      expect(answer, path).not.toContain(artist.words);
      await page.goto(`/admin${path}`);
      await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
      await expect(adminLinks(page)).toHaveCount(0);
    }
  } finally {
    await others.close();
  }
});

/** A tab of an earlier account says whose it is, as when Back brings its menu up again. */
const oldTabSpeaks = (page: Page, userId: string) =>
  page.evaluate((id) => {
    const channel = new BroadcastChannel("linktrack-account");
    channel.postMessage(id);
    channel.close();
  }, userId);

test("what is typed stays when a second or an old tab shows up", async ({ page, context }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/tracks/new");
  const title = page.getByLabel("Title", { exact: true });
  await title.fill("Half written");

  const secondTab = await context.newPage();
  await secondTab.goto("/dashboard");
  await expect(secondTab.getByRole("link", { name: "Tracks", exact: true }).first()).toBeVisible();

  const asked = page.waitForResponse(/\/api\/auth\/get-session/);
  await oldTabSpeaks(secondTab, "00000000-0000-4000-8000-000000000000");
  await asked;
  await page.waitForTimeout(1000);
  await expect(title).toHaveValue("Half written");
});

test("an open tab goes to the sign-in page when another one signs out", async ({
  page,
  context,
}) => {
  await openAdminAsAdmin(page);
  const secondTab = await context.newPage();
  await secondTab.goto("/dashboard");
  await signOut(secondTab);
  await expect(secondTab).toHaveURL(/\/sign-in$/);
  await expect(page).toHaveURL(/\/sign-in/);
});

test("an open tab follows the account that signs in from another tab", async ({
  page,
  context,
}) => {
  await openAdminAsAdmin(page);
  const secondTab = await context.newPage();
  await signInAsNewMember(secondTab, { ownWorkspace: true });
  await expect(adminLinks(secondTab)).toHaveCount(0);

  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(adminLinks(page)).toHaveCount(0);
  await expect(page.getByText("Sign-ups, last 7 days")).toHaveCount(0);
});

test("the Admin link goes away with the admin rights", async ({ page }) => {
  const userId = await openAdminAsAdmin(page);
  await setPlatformAccess(userId, { admin: false, twoFactor: true });
  // A slow page may have found out by itself, and then there is no link to press.
  await page
    .getByRole("link", { name: "System health" })
    .click({ timeout: 15_000 })
    .catch(() => expect(adminLinks(page)).toHaveCount(0));
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(adminLinks(page)).toHaveCount(0);
});
