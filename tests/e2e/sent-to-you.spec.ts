import { expect, test, type Browser, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { setPlatformAccess } from "./support/admin";
import { pulseWav } from "./support/audio";
import { readListenLink, seedListenLink } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { fitsSmallPhone, PHONE, shoot, SMALL_PHONE } from "./support/screens";
import { emailWasSent } from "./support/sent-to-you";

// The first instance has no track pool, and "Sent to you" for admins and testers only
// (playwright.config.ts). Fictional people and example.com addresses.

test.skip(!canReachDatabase, "needs the suite's isolated database to seed promos");

const LIST = "/pool/inbox?show=sent";
const UNKNOWN = "AAAAAAAAAAAAAAAAAAAAAA";

/** An artist who tries the list and nothing else. */
async function signInAsReader(page: Page) {
  const member = await signInAsNewMember(page, { ownWorkspace: true, emailVerified: true });
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query("insert into pool_tester (email, features) values ($1, '{sentToYou}')", [
      member.email,
    ]);
  } finally {
    await pool.end();
  }
  return member;
}

/** The sound of every promo: no test asks Dropbox for anything. */
async function withSound(page: Page) {
  await page.route(/\/l\/[^/]+\/audio/, (route) =>
    route.fulfill({ contentType: "audio/wav", body: pulseWav(20) }),
  );
}

async function inNewBrowser(browser: Browser, work: (page: Page) => Promise<void>) {
  const context = await browser.newContext();
  try {
    await work(await context.newPage());
  } finally {
    await context.close();
  }
}

const rowOf = (page: Page) =>
  page.getByRole("list", { name: "Promos" }).getByRole("listitem").filter({ hasText: "Night" });
const playing = (page: Page) => page.getByRole("region", { name: "Playing" });

test("an artist without the pool plays a promo and answers it in the list", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const { email } = await signInAsReader(page);
  const { linkId, token } = await seedListenLink();
  await emailWasSent(linkId, email);
  await withSound(page);

  await page.setViewportSize(PHONE);
  await page.goto("/dashboard");
  await page.getByRole("banner").getByRole("link", { name: "Inbox" }).click();
  await expect(page.getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
  await expect(page.getByText(`Every promo that artists sent to ${email}`)).toBeVisible();
  // Nothing of the pool is there, and with one part there are no tabs.
  await expect(page.getByRole("link", { name: /Messages|Notifications|Saved/ })).toHaveCount(0);
  await expect(page.getByText("Email about new messages")).toHaveCount(0);

  const row = rowOf(page);
  await expect(row).toContainText("Nova Lights");
  await expect(row).toContainText("30 days left");
  await expect(row.getByRole("img", { name: "New" })).toBeVisible();
  // Looking at the list opens nothing.
  expect((await readListenLink(linkId)).link).toMatchObject({ sessions: 0, plays: 0 });

  // The same promo is open from the email as well.
  await inNewBrowser(browser, async (fromEmail) => {
    await fromEmail.goto(`/l/${token}`);
    await expect(fromEmail.getByRole("button", { name: /^Play Night Drive/ })).toBeVisible();

    // One press on the cover is one play.
    await row.getByRole("button", { name: "Play Night Drive (Extended Mix)" }).click();
    await expect(playing(page)).toBeVisible();
    await expect(
      row.getByRole("button", { name: "Pause Night Drive (Extended Mix)" }),
    ).toBeVisible();
    await expect
      .poll(async () => (await readListenLink(linkId)).link?.plays, { timeout: 40_000 })
      .toBe(1);
  });

  await expect(playing(page)).toContainText("What do you think? Only Nova Lights sees it.");
  await playing(page).getByRole("button", { name: "4 out of 5" }).click();
  await expect(playing(page)).toContainText("Thank you. Nova Lights sees your 4.");
  await expect(row).toContainText("You said 4");
  expect((await readListenLink(linkId)).feedback).toMatchObject({ rating: 4 });
  // The list came again, and the music went on.
  await expect(playing(page).getByRole("button", { name: /^Pause Night Drive/ })).toBeVisible();

  // The comment is on the same page as from the email, with what was said already.
  await playing(page).getByRole("link", { name: "Comment" }).click();
  await expect(page.getByRole("heading", { name: "Your feedback" })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`/l/~${linkId}`);
  await expect(page.getByRole("radio", { name: "4 out of 5" })).toBeChecked();
  await page.getByRole("link", { name: 'Back to "Sent to you"' }).click();
  await expect(rowOf(page)).toContainText("You said 4");
  expect((await readListenLink(linkId)).link?.plays).toBe(1);
});

test("nobody else gets anything from the address of a promo", async ({ page, browser }) => {
  const { email } = await signInAsReader(page);
  const { linkId } = await seedListenLink("open", { allowDownload: true });
  await emailWasSent(linkId, email);
  const address = `/l/~${linkId}`;

  // The page names nobody, and no cache may keep it for the next person.
  const own = await page.goto(address);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  expect(own?.headers()["cache-control"]).toContain("private");
  expect(own?.headers()["cache-control"]).toContain("no-store");

  /**
   * What the server says, without the address itself and what is new in every
   * answer. Of a page only that the promo is not in it: its parts come in the
   * order they are ready, and what it shows is compared in the browser.
   */
  const answer = async (visitor: Page, key: string, part: string, request: object = {}) => {
    const response = await visitor.request.fetch(`/l/${key}${part}`, {
      maxRedirects: 0,
      ...request,
    });
    const headers = response.headers();
    for (const changes of ["date", "content-security-policy", "content-length", "etag"]) {
      delete headers[changes];
    }
    const withoutKey = (text: string) =>
      text.replaceAll(key, "KEY").replaceAll(encodeURIComponent(key), "KEY");
    if (headers.location) headers.location = withoutKey(headers.location);
    const body = withoutKey(await response.text());
    expect(body, part).not.toMatch(/Night Drive|Nova Lights|Avery/);
    const isPage = headers["content-type"]?.startsWith("text/html");
    return { status: response.status(), headers, body: isPage ? "" : body };
  };
  const reads = ["", "/audio", "/artwork", "/download", "/download/file", "/download/retry"];
  const expectClosed = async (visitor: Page) => {
    await visitor.goto(`/l/${UNKNOWN}`);
    await expect(
      visitor.getByRole("heading", { name: "This link is not available" }),
    ).toBeVisible();
    const words = await visitor.locator("body").innerText();
    const title = await visitor.title();
    await visitor.goto(address);
    expect(await visitor.locator("body").innerText()).toBe(words);
    expect(await visitor.title()).toBe(title);
    expect(new URL(visitor.url()).pathname).toBe(address);
    const asked: [part: string, request?: object][] = [
      ...[...reads, "/soundcloud", "/catalog", "/opt-out", "/unsubscribe", "/privacy"].map(
        (part): [string] => [part],
      ),
      ["/audio", { headers: { Range: "bytes=0-1" } }],
      ["/beacon", { method: "POST", data: "{}" }],
      ["/out", { method: "POST", data: "{}" }],
      ["/soundcloud/open", { method: "POST", data: '{"sid":"x","visible":true}' }],
    ];
    for (const [part, request] of asked) {
      const closed = await answer(visitor, `~${linkId}`, part, request);
      expect(closed, part).toEqual(await answer(visitor, UNKNOWN, part, request));
      expect(closed.headers["cache-control"], part).toContain("no-store");
    }
  };

  await inNewBrowser(browser, expectClosed);
  await inNewBrowser(browser, async (stranger) => {
    await signInAsReader(stranger);
    await expectClosed(stranger);
    await stranger.goto(LIST);
    await expect(stranger.getByText("No promos at the moment.")).toBeVisible();
  });
});

test("an admin lets an artist try it, and takes it back", async ({ page, browser }) => {
  const admin = await signInAsNewMember(page, { ownWorkspace: true });
  await setPlatformAccess(admin.userId, { admin: true, twoFactor: true });
  await inNewBrowser(browser, async (artist) => {
    const { email } = await signInAsNewMember(artist, { ownWorkspace: true, emailVerified: true });
    const { linkId } = await seedListenLink();
    await emailWasSent(linkId, email);
    const inbox = artist.getByRole("link", { name: "Inbox" });
    await artist.goto("/dashboard");
    await expect(artist.getByRole("link", { name: "Tracks" }).first()).toBeVisible();
    await expect(inbox).toHaveCount(0);

    await page.goto("/admin/testers");
    await expect(page.getByRole("checkbox", { name: "Sent to you" })).toBeChecked();
    await expect(page.getByText(/^Sent to you, .*they need Pro or Max too/)).toBeVisible();
    // With private pools as well, the way over would lead there, and to the inbox from there.
    await page.getByRole("checkbox", { name: "Private pools" }).uncheck();
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Add tester" }).click();
    await expect(page.getByRole("link", { name: email })).toBeVisible();

    await artist.reload();
    await inbox.filter({ visible: true }).click();
    await expect(rowOf(artist)).toBeVisible();

    await page.getByRole("button", { name: `Take ${email} off the list` }).click();
    await expect(page.getByText(email)).toHaveCount(0);
    await artist.goto(LIST);
    await expect(artist.getByText("Page not found").first()).toBeVisible();
    await artist.goto(`/l/~${linkId}`);
    await expect(artist.getByRole("heading", { name: "This link is not available" })).toBeVisible();
  });
});

test("another address of the account changes the list at once", async ({ page }) => {
  // An admin has it with every address. The list of testers would close it here as well.
  const { email, userId } = await signInAsNewMember(page, {
    ownWorkspace: true,
    emailVerified: true,
  });
  await setPlatformAccess(userId, { admin: true, twoFactor: false });
  const { linkId } = await seedListenLink();
  await emailWasSent(linkId, email);
  await page.goto(LIST);
  await expect(rowOf(page)).toBeVisible();

  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query('update "user" set email_verified = false where id = $1', [userId]);
    await page.reload();
    await expect(page.getByText("Your email address is not confirmed yet")).toBeVisible();
    await expect(rowOf(page)).toHaveCount(0);

    const moved = `moved-${email}`;
    await pool.query('update "user" set email_verified = true, email = $2 where id = $1', [
      userId,
      moved,
    ]);
    await page.reload();
    await expect(page.getByText(moved)).toBeVisible();
    await expect(page.getByText("No promos at the moment.")).toBeVisible();
  } finally {
    await pool.end();
  }
  await page.goto(`/l/~${linkId}`);
  await expect(page.getByRole("heading", { name: "This link is not available" })).toBeVisible();
});

test("the list works with the keyboard alone, and opts out", async ({ page }) => {
  const { email } = await signInAsReader(page);
  const { linkId } = await seedListenLink();
  await emailWasSent(linkId, email);
  await withSound(page);
  await page.goto(LIST);

  const cover = rowOf(page).getByRole("button");
  await cover.focus();
  await page.keyboard.press("Enter");
  await expect(cover).toHaveAccessibleName(/^Pause/);
  // The same key stops it, and the focus stayed where it was.
  await page.keyboard.press("Enter");
  await expect(cover).toHaveAccessibleName(/^Play/);
  await expect(cover).toBeFocused();
  await playing(page).getByRole("button", { name: "5 out of 5" }).focus();
  await page.keyboard.press("Space");
  await expect(playing(page)).toContainText("Nova Lights sees your 5.");

  await rowOf(page).getByRole("link").focus();
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Do not contact me again" }).click();
  await page.waitForURL(/\/opt-out$/);
  // Before the scripts are there a press works as well, and shows no way back.
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Stop messages" }).click();
  await expect(
    page.getByRole("heading", { name: "You will not receive more messages" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to the page" }).click();
  await expect(page.getByText("No promos at the moment.")).toBeVisible();
});

test("the list fits a small phone, from left to right and from right to left", async ({ page }) => {
  const { email } = await signInAsReader(page);
  for (const minutesAgo of [1, 60 * 24 * 3, 60 * 24 * 9]) {
    const { linkId } = await seedListenLink();
    await emailWasSent(linkId, email, { minutesAgo });
  }
  await withSound(page);
  await page.setViewportSize(SMALL_PHONE);
  await page.goto(LIST);
  await expect(rowOf(page)).toHaveCount(3);
  await rowOf(page).first().getByRole("button").click();
  await expect(playing(page)).toBeVisible();
  await fitsSmallPhone(page, "sent-to-you");
  await shoot(page, "sent-to-you");
});
