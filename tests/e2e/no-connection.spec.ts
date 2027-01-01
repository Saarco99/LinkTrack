import { mkdirSync } from "node:fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { query, seedCampaign } from "./support/campaign-message";
import { openMessage } from "./support/campaign-review";
import { seedListenLink } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";

// A press without a connection keeps the page and what was typed on it.
// pool-offline.spec.ts does the same for the pool. Fictional people only.

test.skip(!canReachDatabase, "needs database access");

/** Set to a folder to keep pictures of the screens. */
const SHOTS = process.env.OFFLINE_SCREENSHOTS;
const SIZES = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
];

/** Nothing runs off the side, on a small phone, a phone and a computer. */
async function expectToFit(page: Page, name: string) {
  const before = page.viewportSize()!;
  for (const size of SIZES) {
    await page.setViewportSize(size);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width);
    if (!SHOTS) continue;
    mkdirSync(SHOTS, { recursive: true });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${name}-${size.width}.png` });
  }
  await page.setViewportSize(before);
}

const notice = (page: Page) =>
  page.getByRole("alert").filter({ hasText: "LinkTrack did not answer." });

/** Every Server Action that leaves the page from now on. */
function countActions(page: Page) {
  const sent: string[] = [];
  page.on("request", (request) => {
    const action = request.headers()["next-action"];
    if (action) sent.push(action);
  });
  return sent;
}

async function review(page: Page) {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [
    { name: "Maya Stone" },
    { name: "Theo Sample" },
  ]);
  await page.goto(`/campaigns/${campaignId}/message`);
  await page.getByRole("textbox", { name: "Subject" }).fill("{{track}}");
  await page
    .getByRole("textbox", { name: "Message" })
    .fill("Hi {{first_name}}, listen to this\n{{listen_link}}");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Message saved." })).toBeVisible();
  await page.goto(`/campaigns/${campaignId}/review`);
  const states = async () =>
    (
      await query<{ state: string }>(
        `select m.state from message m join campaign_recipient r on r.id = m.campaign_recipient_id
         where r.campaign_id = $1 order by m.state`,
        [campaignId],
      )
    ).map((row) => row.state);
  return { states, campaignId };
}

async function holdToSend(page: Page, messages: string) {
  await page.getByRole("button", { name: `Approve and send ${messages}`, exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: `Hold to send ${messages}` })
    .click({ delay: 2300 });
}

const UNKNOWN = "LinkTrack could not be reached, so this page does not know what was approved.";
const SHOWN = "LinkTrack answers again. This page now shows what was approved.";

test("“Hold to send” without a connection stays on Review and approves nothing later", async ({
  page,
  context,
}) => {
  const { states } = await review(page);
  const sent = countActions(page);
  await expect(page.getByRole("button", { name: "Approve and send 2 messages" })).toBeVisible();
  await context.setOffline(true);
  await holdToSend(page, "2 messages");
  await expect(page.getByText(UNKNOWN)).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Maya Stone" })).toBeVisible();
  await expectToFit(page, "approve-unknown");

  await context.setOffline(false);
  await expect(page.getByText(SHOWN)).toBeVisible({ timeout: 15_000 });
  await expectToFit(page, "approve-shown");
  // Asked once, by the artist's own press. Nothing repeated it.
  expect(sent).toHaveLength(1);
  expect(await states()).toEqual(["draft", "draft"]);

  await holdToSend(page, "2 messages");
  await expect(page.getByText("2 messages approved.")).toBeVisible();
  await expect(page.getByText(SHOWN)).toHaveCount(0);
  expect(await states()).toEqual(["queued", "queued"]);
});

test("an approval whose answer got lost is shown, and not sent again", async ({ page }) => {
  const { states } = await review(page);
  const sent = countActions(page);
  // The request arrives, and the connection goes before the answer.
  let isDown = false;
  await page.route("**/*", async (route) => {
    const isApproval = route.request().headers()["next-action"] !== undefined;
    if (isApproval && !isDown) {
      await route.fetch();
      isDown = true;
    }
    return isDown ? route.abort("connectionreset") : route.continue();
  });
  await holdToSend(page, "2 messages");
  await expect(page.getByText(UNKNOWN)).toBeVisible();
  expect(await states()).toEqual(["queued", "queued"]);
  // Still not reachable: the page waits, and is not lost to the browser's error page.
  await page.waitForTimeout(6000);
  await expect(page.getByText(UNKNOWN)).toBeVisible();

  isDown = false;
  await page.unroute("**/*");
  await expect(page.getByText(SHOWN)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Everything is approved. You can leave this page.")).toBeVisible();
  expect(sent).toHaveLength(1);
});

test("approving one message without a connection says the same next to it", async ({
  page,
  context,
}) => {
  const { states } = await review(page);
  const maya = await openMessage(page, "Maya Stone");
  await maya.getByRole("button", { name: "Approve and send the message to Maya Stone" }).click();
  await expect.poll(states).toEqual(["draft", "queued"]);
  // Her email waits, so the page reads itself again every few seconds. Not now, or it would be gone.
  const theo = await openMessage(page, "Theo Sample");
  await context.setOffline(true);
  await theo.getByRole("button", { name: "Approve and send the message to Theo Sample" }).click();
  await expect(theo.getByText(UNKNOWN)).toBeVisible();
  await page.waitForTimeout(6000);
  await expect(theo.getByText(UNKNOWN)).toBeVisible();
  await context.setOffline(false);
  await expect(theo.getByText(SHOWN)).toBeVisible({ timeout: 15_000 });
  expect(await states()).toEqual(["draft", "queued"]);
});

test("a form keeps what was typed and chosen, and still opens the next page", async ({
  page,
  context,
}) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/contacts/new");
  await page.getByLabel("Name", { exact: true }).fill("Maya Stone");
  await page.getByLabel("Email", { exact: true }).fill("maya@example.com");
  const role = page.getByLabel("Role", { exact: true });
  await role.selectOption("label");
  const save = page.getByRole("button", { name: "Create contact" }).first();

  await context.setOffline(true);
  await save.click();
  await expect(notice(page)).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Maya Stone");
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue("maya@example.com");
  await expect(role).toHaveValue("label");
  await expectToFit(page, "form-notice");
  // And once more: one failure does not use it up.
  await save.click();
  await expect(notice(page)).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Maya Stone");

  // The action ends with a redirect, which goes through.
  await context.setOffline(false);
  await save.click();
  await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { name: "Maya Stone" })).toBeVisible();
  await expect(notice(page)).toHaveCount(0);

  // A single button on a page from the server.
  await context.setOffline(true);
  await page.getByRole("button", { name: "Archive" }).click();
  await expect(notice(page)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Maya Stone" })).toBeVisible();
  // The line goes with the next press.
  await page.getByRole("heading", { name: "Maya Stone" }).click();
  await expect(notice(page)).toHaveCount(0);
  await context.setOffline(false);
  await page.getByRole("button", { name: "Archive" }).click();
  await expect(page.getByRole("button", { name: "Restore" })).toBeVisible();
});

test("“Saved” goes when the next save gets no answer", async ({ page, context }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/settings/profile");
  const name = page.getByLabel("Artist name");
  await name.fill("Nova Lights");
  const save = page.getByRole("button", { name: "Save profile" });
  await save.click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await context.setOffline(true);
  await name.fill("Nova Nights");
  await save.click();
  await expect(notice(page)).toBeVisible();
  await expect(page.getByText("Saved.", { exact: true })).toHaveCount(0);
  await expect(name).toHaveValue("Nova Nights");
  await context.setOffline(false);
});

test("signing out without a connection stays signed in and keeps the page", async ({
  page,
  context,
}) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/contacts");
  const signOut = page.getByRole("button", { name: "Sign out" }).filter({ visible: true });
  await context.setOffline(true);
  await signOut.click();
  await expect(notice(page)).toBeVisible();
  await expect(page).toHaveURL(/\/contacts$/);
  await context.setOffline(false);
  await signOut.click();
  await expect(page).toHaveURL(/\/sign-in/);
});

test("signing in without a connection says so and can be tried again", async ({
  page,
  context,
}) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("maya@example.com");
  await page.getByLabel("Password").fill("not-a-real-password");
  await context.setOffline(true);
  const submit = page.getByRole("button", { name: "Sign in", exact: true });
  await submit.click();
  await expect(page.getByRole("alert").filter({ hasText: /\w/ })).toBeVisible();
  await expect(submit).toBeEnabled();
  await expect(page.getByLabel("Email")).toHaveValue("maya@example.com");
  await context.setOffline(false);
});

/** Makes the page fail when it next draws the list with this item, until `mendList`. */
const breakList = (page: Page, item: string) =>
  page.evaluate((known) => {
    const { map } = Array.prototype;
    Object.assign(window, { mendList: () => (Array.prototype.map = map) });
    Array.prototype.map = function (this: unknown[], ...rest: Parameters<typeof map>) {
      if (this.includes(known)) throw new Error("maya@example.com could not be drawn");
      return map.apply(this, rest);
    } as typeof map;
  }, item);
const mendList = (page: Page) => page.evaluate("mendList()");

async function expectTryAgain(page: Page, context: BrowserContext, name: string) {
  const title = page.getByRole("heading", { level: 1, name: "Something went wrong" });
  await expect(title).toBeVisible();
  await expect(title).toBeFocused();
  await expect(page.getByText("maya@example.com could not be drawn")).toHaveCount(0);
  await mendList(page);
  await expectToFit(page, name);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("LinkTrack still does not answer.")).toBeVisible();
  await context.setOffline(false);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(title).toHaveCount(0);
}

test("a page that fails has LinkTrack's own error page, with the menu and a way back", async ({
  page,
  context,
}) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/contacts/new");
  await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Maya Stone");
  await breakList(page, "press");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Create contact" }).first().click();
  const menu = page.getByRole("navigation", { name: "Main" });
  await expect(menu.getByRole("link", { name: "Contacts" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open your dashboard" })).toBeVisible();
  await expectTryAgain(page, context, "error-app");
  await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
});

test("when nothing else is left, the last error page is LinkTrack's own as well", async ({
  page,
  context,
}) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/contacts/new");
  await page.getByLabel("Name", { exact: true }).fill("Maya Stone");
  await breakList(page, "press");
  // The other error pages look their words up by key, and next-intl reports
  // one that fails. With the report failing too, they have nothing to draw.
  await page.evaluate(() => {
    const { indexOf } = String.prototype;
    String.prototype.indexOf = function (this: string, ...rest: Parameters<typeof indexOf>) {
      if (String(this) === "again") throw new Error("no words");
      return indexOf.apply(this, rest);
    };
    const { error } = console;
    console.error = (...said: unknown[]) => {
      if (said[0] instanceof Error && /no words/.test(said[0].message)) throw said[0];
      error(...said);
    };
  });
  await context.setOffline(true);
  await page.getByRole("button", { name: "Create contact" }).first().click();
  const title = page.getByRole("heading", { name: "Something went wrong" });
  await expect(title).toBeVisible();
  // The fonts come with the root layout, which is gone.
  await expect(title).toHaveCSS("font-family", /geist.?pixel/i);
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expectToFit(page, "error-global");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("LinkTrack still does not answer.")).toBeVisible();
});

test("a recipient's page that fails has no link into the app", async ({ page, context }) => {
  const { token } = await seedListenLink();
  await page.goto(`/l/${token}`);
  await expect(page.getByRole("button", { name: "Send feedback" })).toBeEnabled();
  await breakList(page, "5");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
  await expect(page.getByRole("link")).toHaveCount(0);
  await expectTryAgain(page, context, "error-listen");
  await expect(page.getByRole("button", { name: /feedback/ })).toBeVisible();
});

test("feedback without a connection keeps the words", async ({ page, context }) => {
  const { token } = await seedListenLink();
  await page.goto(`/l/${token}`);
  const comment = page.locator("textarea[name=comment]");
  await comment.fill("The break at two minutes is lovely.");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect(notice(page)).toBeVisible();
  await expect(comment).toHaveValue("The break at two minutes is lovely.");
  await expectToFit(page, "listen-notice");
  await context.setOffline(false);
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByRole("button", { name: "Update feedback" })).toBeVisible();
});
