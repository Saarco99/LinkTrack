import { expect, test, type Browser, type Page } from "@playwright/test";
import { deleteMessages, waitForMessage } from "../support/mailpit";
import { becomeListener } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { COMPUTER, fitsSmallPhone, PHONE, shoot } from "./support/screens";

// Runs against the second instance (playwright.config.ts), where private pools
// are open and the mailer points at Mailpit. One story, in order (ADR-0012).
// Fictional people and example.com addresses.
test.describe.configure({ mode: "serial" });

const mara = {
  name: "Mara Voss",
  email: `mara-${Date.now()}@example.com`,
  password: "mara-long-password-123",
};
/** What breaks the rules of a page, such as a script from somewhere else. */
const violations: string[] = [];

let artist: Page;
let guest: Page;
let friend: Page;
let workspaceId: string;
let pool: string;
let used: string;

async function newPerson(browser: Browser, address: string): Promise<Page> {
  const context = await browser.newContext({
    viewport: PHONE,
    // Its own address: the sign-ins of other specs count towards the same limit.
    extraHTTPHeaders: { "X-Forwarded-For": address },
  });
  const page = await context.newPage();
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) violations.push(message.text());
  });
  return page;
}

test.beforeAll(async ({ browser }) => {
  artist = await newPerson(browser, "203.0.113.81");
  guest = await newPerson(browser, "203.0.113.82");
  friend = await newPerson(browser, "203.0.113.83");
  ({ workspaceId } = await signInAsNewMember(artist, {
    ownWorkspace: true,
    secondInstance: true,
    emailVerified: true,
    name: "Nova Lights",
  }));
  await becomeListener(friend, "Ines Example");
});
test.afterAll(async () => {
  for (const page of [artist, guest, friend]) await page.context().close();
});

const main = (page: Page) => page.getByRole("main");
const list = (page: Page, name: string) => page.getByRole("region", { name });
const person = (page: Page, name: string) =>
  list(page, "In the pool")
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name, exact: true }) });

/** Holds a button as long as it asks for. */
async function hold(page: Page, name: string) {
  const button = main(page).getByRole("button", { name, exact: true });
  await button.focus();
  await page.keyboard.down("Enter");
  await page.waitForTimeout(1_200);
  await page.keyboard.up("Enter");
}

/** The answer of a pool that never was: the same status and words, and no name. */
async function expectNoPool(page: Page, path: string) {
  const never = path.replace(/[0-9a-f-]{36}/, "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11");
  const answerTo = async (address: string) => {
    const response = await page.goto(address);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    return [response?.status(), await page.locator("body").innerText()];
  };
  const real = await answerTo(path);
  expect(await page.content(), path).not.toMatch(/Night Crew|Late Crew|Nova Lights/);
  expect(await answerTo(never), path).toEqual(real);
}

async function invite(forWhom: string): Promise<string> {
  await artist.goto(`${pool}/people`);
  await artist.getByLabel("Who is it for?").fill(forWhom);
  await artist.getByRole("button", { name: "Make an invitation link" }).click();
  await expect(artist.getByText(`Send this link to ${forWhom} yourself`)).toBeVisible();
  const url = await artist.getByLabel("Invitation link").inputValue();
  expect(url).toMatch(/\/join\/[A-Za-z0-9_-]{22}$/);
  return new URL(url).pathname;
}

test("an artist on Pro makes a private pool, and on Basic learns what it takes", async () => {
  await artist.goto("/pool/private");
  // They never said who they are in the pool.
  await artist.getByLabel("I am a").selectOption({ label: "Producer" });
  await artist.getByRole("button", { name: "Continue" }).click();
  await artist.goto("/pool");
  await artist
    .getByRole("navigation", { name: "Pool" })
    .getByRole("link", { name: "Private" })
    .click();
  await expect(artist.getByRole("heading", { name: "Private pools", level: 1 })).toBeVisible();
  await expect(artist.getByText("You are not in a private pool yet. Make one")).toBeVisible();
  await shoot(artist, "private-none");
  await artist.getByRole("link", { name: "New private pool" }).click();
  await expect(artist.getByText("Private pools come with Pro")).toBeVisible();
  await expect(main(artist).getByRole("textbox")).toHaveCount(0);
  await shoot(artist, "private-basic");

  await queryMail(
    "insert into workspace_plan_grant (workspace_id, plan, note) values ($1, 'pro', 'Test')",
    [workspaceId],
  );
  await artist.reload();
  await artist.getByRole("button", { name: "Make the pool" }).click();
  await expect(artist.getByLabel("Name of the pool")).toBeFocused();
  await expect(artist.getByText("This field is required.")).toBeVisible();
  await artist.getByLabel("Name of the pool").fill("Night Crew");
  await shoot(artist, "private-new");
  await artist.getByRole("button", { name: "Make the pool" }).click();

  await expect(artist).toHaveURL(/\/pool\/private\/[0-9a-f-]{36}\/people\?made=1$/);
  await expect(artist.getByRole("heading", { name: "Night Crew", level: 1 })).toBeVisible();
  await expect(artist.getByText("Nobody is in it before you invite them.")).toBeVisible();
  await expect(artist.getByText("1 of 50 people are in.")).toBeVisible();
  pool = new URL(artist.url()).pathname.replace(/\/people$/, "");

  // One pool is what Pro has.
  await artist.goto("/pool/private/new");
  await expect(artist.getByText("as many as your plan has")).toBeVisible();
  await expect(main(artist).getByRole("textbox")).toHaveCount(0);
});

test("somebody without an account comes in with a link, and lands in the pool", async () => {
  test.setTimeout(60_000);
  used = await invite("Mara");
  await shoot(artist, "private-invited");

  const response = await guest.goto(used);
  const headers = response?.headers() ?? {};
  expect(headers["x-robots-tag"]).toContain("noindex");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  await expect(guest.getByRole("heading", { name: "Night Crew", level: 1 })).toBeVisible();
  await expect(guest.getByText("Nova Lights invites you to")).toBeVisible();
  // What a messenger shows names neither the pool nor the artist.
  const head = await guest.locator("head").innerHTML();
  expect(head).toContain("An invitation on LinkTrack");
  expect(head).not.toMatch(/Night Crew|Nova/);
  await fitsSmallPhone(guest, "join");
  await shoot(guest, "join-signed-out");

  await guest.getByRole("button", { name: "Join, it is free" }).click();
  await expect(guest).toHaveURL(/\/sign-up\/listener\?invited=1$/);
  await shoot(guest, "join-sign-up");
  await guest.getByLabel("Your name").fill(mara.name);
  await guest.getByLabel("Email").fill(mara.email);
  await guest.getByLabel("Password").fill(mara.password);
  await guest.getByRole("button", { name: "Create account" }).click();
  await expect(guest.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  const message = await waitForMessage(
    `to:"${mara.email}" subject:"Confirm your email for LinkTrack"`,
  );
  const link = /https?:\/\/\S+/.exec(message.text)?.[0];
  await deleteMessages([message.id]);
  if (!link) throw new Error("no link in the email");
  await guest.goto(link);
  await guest.goto("/sign-in");
  await guest.getByLabel("Email").fill(mara.email);
  await guest.getByLabel("Password").fill(mara.password);
  await guest.getByRole("button", { name: "Sign in" }).click();

  // The browser kept the invitation.
  await expect(guest).toHaveURL(new RegExp(`${used}$`));
  await expect(guest.getByLabel("Name artists see")).toHaveValue(mara.name);
  await guest.getByLabel("Name artists see").fill("DJ Mara");
  await guest.getByRole("button", { name: "Join the pool" }).click();
  await expect(guest.getByLabel("I am a")).toBeFocused();
  await expect(guest.getByLabel("Name artists see")).toHaveValue("DJ Mara");
  await shoot(guest, "join-who");
  await guest.getByLabel("I am a").selectOption({ label: "DJ" });
  await guest.getByRole("button", { name: "Join the pool" }).click();

  await expect(guest).toHaveURL(new RegExp(`${pool}\\?joined=1$`));
  await expect(guest.getByText("You are in.")).toBeVisible();
  await expect(guest.getByText("No tracks in here yet.")).toBeVisible();
  await shoot(guest, "private-joined");
  // Later visits stay where they are.
  await guest.goto("/pool/private");
  await expect(guest).toHaveURL(/\/pool\/private$/);
  await expect(main(guest).getByRole("link", { name: "Night Crew" })).toBeVisible();
  // Only artists make one.
  await expect(guest.getByRole("link", { name: "New private pool" })).toHaveCount(0);
});

test("a link lets one person in, and says the same about every other try", async () => {
  await friend.goto(used);
  await expect(
    friend.getByRole("heading", { name: "This invitation does not work" }),
  ).toBeVisible();
  const afterUse = await main(friend).innerText();
  await shoot(friend, "join-over");
  await friend.goto("/join/AAAAAAAAAAAAAAAAAAAAAA");
  expect(await main(friend).innerText()).toBe(afterUse);

  const second = await invite("Ines");
  // The maker's own look at it uses nothing up.
  await artist.goto(second);
  await expect(artist.getByText("You are in this pool already.")).toBeVisible();
  await friend.goto(second);
  await expect(friend.getByText("You join as Ines Example.")).toBeVisible();
  await shoot(friend, "join-listener");
  await friend.getByRole("button", { name: "Join the pool" }).click();
  await expect(friend).toHaveURL(new RegExp(`${pool}\\?joined=1$`));
});

test("the maker sees how people came, and a manager invites as well", async () => {
  await artist.goto(`${pool}/people`);
  await expect(person(artist, "DJ Mara")).toContainText(
    "Came with the link for Mara that Nova Lights made",
  );
  // Somebody who only listens sees who is there, and nothing to change.
  await guest.goto(`${pool}/people`);
  await expect(person(guest, "Nova Lights")).toContainText("made this pool");
  await expect(person(guest, "Ines Example")).not.toContainText("Came with");
  await expect(guest.getByLabel("Who is it for?")).toHaveCount(0);
  await expect(guest.getByRole("button", { name: /^Take out/ })).toHaveCount(0);
  await expect(guest.getByRole("link", { name: "Settings" })).toHaveCount(0);

  await artist.getByRole("button", { name: "Make manager: DJ Mara" }).click();
  await expect(artist.getByText("DJ Mara can now invite people")).toBeVisible();
  await expect(artist.getByRole("heading", { name: "In the pool" })).toBeFocused();
  await expect(person(artist, "DJ Mara")).toContainText("manager");
  await fitsSmallPhone(artist, "private-people");
  await shoot(artist, "private-people");

  await guest.reload();
  await guest.getByRole("button", { name: "Make an invitation link" }).click();
  await expect(guest.getByText("Send this link yourself")).toBeVisible();
  const open = list(guest, "Open invitations");
  await expect(open.getByRole("listitem")).toContainText("Invited by DJ Mara");
  await guest.getByRole("button", { name: "Take back the invitation for Somebody" }).click();
  await expect(open.getByText("That link opens nothing any more.")).toBeVisible();
  await expect(open.getByRole("heading", { name: "Open invitations" })).toBeFocused();
  await expect(open.getByText("No link is open now.")).toBeVisible();
});

test("somebody who is taken out has nothing of the pool from then on", async () => {
  await friend.goto(pool);
  await expect(friend.getByRole("heading", { name: "Night Crew", level: 1 })).toBeVisible();
  await artist.goto(`${pool}/people`);
  const out = artist.getByRole("button", { name: "Take out Ines Example" });
  // A short press only explains.
  await out.click({ delay: 50 });
  await expect(
    person(artist, "Ines Example")
      .getByRole("status")
      .filter({ hasText: "Hold the button until the bar is full." }),
  ).toBeVisible();
  await hold(artist, "Take out Ines Example");
  await expect(artist.getByText("Ines Example is out and hears nothing any more.")).toBeVisible();
  await expect(person(artist, "Ines Example")).toHaveCount(0);

  for (const page of [pool, `${pool}/people`, `${pool}/settings`]) {
    await expectNoPool(friend, page);
  }
  await friend.goto("/pool/private");
  await expect(friend.getByText("You are not in a private pool yet.")).toBeVisible();
});

test("the maker renames the pool, and only they have its settings", async () => {
  await expectNoPool(guest, `${pool}/settings`);
  await artist.goto(pool);
  await artist.getByRole("link", { name: "Settings" }).click();
  await artist.getByLabel("Name of the pool").fill("Late Crew");
  await artist.getByLabel("Only me and the managers").check();
  await artist.getByRole("button", { name: "Save", exact: true }).click();
  await expect(artist.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(artist.getByRole("heading", { name: "Late Crew", level: 1 })).toBeVisible();
  await fitsSmallPhone(artist, "private-settings");
  await shoot(artist, "private-settings");
  await artist.setViewportSize(COMPUTER);
  await artist.reload();
  await expect(artist.getByLabel("Name of the pool")).toHaveValue("Late Crew");
  await expect(artist.getByLabel("Only me and the managers")).toBeChecked();
  await artist.setViewportSize(PHONE);
});

test("people leave, and the maker closes the pool for everybody", async () => {
  const again = await invite("Ines");
  await friend.goto(again);
  await friend.getByRole("button", { name: "Join the pool" }).click();
  await expect(friend.getByText("You are in.")).toBeVisible();
  await friend.goto(`${pool}/people`);
  await hold(friend, "Leave the pool");
  await expect(friend).toHaveURL(/\/pool\/private\?left=1$/);
  await expect(friend.getByText("You left the pool.")).toBeVisible();
  await expect(main(friend).getByRole("link", { name: "Late Crew" })).toHaveCount(0);

  // Who leaves the listener side reads before that their pool closes with it,
  // and that they leave those of others.
  await artist.goto("/pool/settings");
  await expect(artist.getByText("Late Crew")).toBeVisible();
  const leaves = "You also leave the private pools of others";
  await expect(artist.getByText(leaves)).toHaveCount(0);
  await guest.goto("/pool/settings");
  await expect(guest.getByText(leaves)).toBeVisible();
  await artist.goto(`${pool}/settings`);
  await hold(artist, "Close the pool");
  await expect(artist).toHaveURL(/\/pool\/private\?closed=1$/);
  await expect(artist.getByText("The pool is closed.")).toBeVisible();
  await expect(artist.getByText("You are not in a private pool yet.")).toBeVisible();
  await expectNoPool(guest, pool);
  await guest.goto("/pool/private");
  await expect(guest.getByText("You are not in a private pool yet.")).toBeVisible();

  expect(violations).toEqual([]);
});
