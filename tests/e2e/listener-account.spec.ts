import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { deleteMessages, waitForMessage } from "../support/mailpit";
import { E2E_BASE_URL, E2E_MAIL_DATABASE_URL } from "./config";
import { signInAsNewMember } from "./support/member";

// Runs against the second instance (playwright.config.ts), where the pool is
// open and the mailer points at Mailpit. One story, in order (ADR-0007).
test.describe.configure({ mode: "serial" });

const listener = {
  name: "Wren Example",
  email: `wren-${Date.now()}@example.com`,
  password: "wren-long-password-123",
};
let page: Page;

test.beforeAll(async ({ browser }) => {
  // The first account of an instance is always an artist's. Without one here,
  // this file passed only after another one had signed somebody up.
  const owner = await browser.newPage();
  await signInAsNewMember(owner, { ownWorkspace: true, secondInstance: true });
  await owner.close();
  // Its own address: the sign-ins of other specs count towards the same limit.
  page = await browser.newPage({ extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.71" } });
});
test.afterAll(() => page.close());

/** Signs in as an account that has no workspace, and tells the pool who it is. */
async function becomeListener(who: Page, name: string) {
  const { userId, workspaceId } = await signInAsNewMember(who, {
    ownWorkspace: true,
    secondInstance: true,
  });
  const pool = new Pool({ connectionString: E2E_MAIL_DATABASE_URL, max: 1 });
  try {
    await pool.query("delete from workspace where id = $1", [workspaceId]);
    await pool.query('update "user" set name = $2, email_verified = true where id = $1', [
      userId,
      name,
    ]);
  } finally {
    await pool.end();
  }
  await who.goto("/dashboard");
  await expect(who).toHaveURL(/\/pool$/);
  await who.getByLabel("I am a").selectOption({ label: "Producer" });
  await who.getByRole("button", { name: "Continue" }).click();
  await expect(who.getByRole("heading", { name: "The pool" })).toBeVisible();
}

async function signIn() {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(listener.email);
  await page.getByLabel("Password").fill(listener.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

const sidewaysScroll = () =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("nothing of the pool exists while it is off", async ({ browser }) => {
  const visitor = await browser.newPage({ baseURL: E2E_BASE_URL });
  const askAll = async () => {
    for (const path of ["/sign-up/listener", "/pool", "/pool/settings", "/pool/security"]) {
      const text = await (await visitor.request.get(path)).text();
      expect(text, path).toContain("Page not found");
      expect(text, path).not.toMatch(/listener account|listener settings|the pool/i);
    }
    expect((await visitor.request.get("/pool/my-data")).status()).toBe(401);
  };
  await askAll();
  await signInAsNewMember(visitor, { ownWorkspace: true });
  await askAll();
  await visitor.close();
});

test("a listener signs up, confirms the address and says who they are", async () => {
  await page.goto("/sign-up/listener");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await page.getByLabel("Your name").fill(listener.name);
  await page.getByLabel("Email").fill(listener.email);
  await page.getByLabel("Password").fill(listener.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();

  const message = await waitForMessage(
    `to:"${listener.email}" subject:"Confirm your email for LinkTrack"`,
  );
  const link = /https?:\/\/\S+/.exec(message.text)?.[0];
  await deleteMessages([message.id]);
  if (!link) throw new Error("no link in the email");
  await page.goto(link);
  await signIn();

  await expect(page).toHaveURL(/\/pool$/);
  await expect(page.getByRole("heading", { name: "Tell us who you are" })).toBeVisible();
  await expect(page.getByLabel("Name artists see")).toHaveValue(listener.name);

  // Error state: what was filled in stays.
  await page.getByLabel("Name artists see").fill("DJ Wren");
  await page.getByLabel("Techno", { exact: true }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("I am a")).toBeFocused();
  await expect(page.getByLabel("Name artists see")).toHaveValue("DJ Wren");
  await expect(page.getByLabel("Techno", { exact: true })).toBeChecked();

  await page.getByLabel("I am a").selectOption({ label: "DJ" });
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "The pool" })).toBeVisible();
});

test("a listener gets nothing of the artist app", async () => {
  for (const path of [
    "/dashboard",
    "/tracks",
    "/contacts",
    "/campaigns",
    "/settings/profile",
    "/admin",
  ]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/pool$/);
  }
  const contacts = await page.request.get("/api/contacts/export", { maxRedirects: 0 });
  expect(contacts.status()).toBe(401);
});

test("the settings are saved, and the data comes as a file", async () => {
  await page.goto("/pool");
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("I am a").selectOption({ label: "Label" });
  await page.getByLabel("House", { exact: true }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: false })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("I am a")).toHaveValue("label");
  await expect(page.getByLabel("House", { exact: true })).toBeChecked();
  await expect(page.getByLabel("Techno", { exact: true })).toBeChecked();

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download my data" }).click();
  const data = JSON.parse(await readFile(await (await download).path(), "utf8")) as unknown;
  expect(data).toMatchObject({
    account: { email: listener.email, emailConfirmed: true },
    listener: { publicName: "DJ Wren", role: "label" },
  });

  await page.getByRole("link", { name: "Password and two-step sign-in" }).click();
  await expect(page).toHaveURL(/\/pool\/security$/);
  await expect(page.getByRole("main").getByRole("heading").first()).toBeVisible();
});

test("every screen fits a small phone, also right-to-left", async ({ browser }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ["/pool", "/pool/settings", "/pool/security"]) {
    await page.goto(path);
    await expect(page.getByRole("main").getByRole("heading").first()).toBeVisible();
    await expect(page.getByText("Loading", { exact: false })).toHaveCount(0);
    expect(await sidewaysScroll(), path).toBeLessThanOrEqual(0);
    const name = path.replaceAll("/", "-").slice(1);
    await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
    await page.evaluate(() => document.documentElement.setAttribute("dir", "rtl"));
    expect(await sidewaysScroll(), `${path} right-to-left`).toBeLessThanOrEqual(0);
  }
  const visitor = await browser.newPage({ viewport: { width: 320, height: 640 } });
  await visitor.goto(new URL("/sign-up/listener", page.url()).toString());
  await expect(visitor.getByRole("button", { name: "Create account" })).toBeVisible();
  expect(
    await visitor.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  await visitor.screenshot({ path: testInfo.outputPath("sign-up.png"), fullPage: true });
  await visitor.close();
});

test("a listener starts sending music, and stays a listener", async ({ browser }) => {
  // A listener of their own: the next test deletes the first one's whole account.
  const context = await browser.newContext({
    extraHTTPHeaders: { "x-forwarded-for": "203.0.113.72" },
  });
  const artist = await context.newPage();
  await becomeListener(artist, "Ines Corvo");
  await artist.goto("/pool/settings");
  await expect(artist.getByRole("button", { name: "Delete my account" })).toBeVisible();
  await artist.getByRole("button", { name: "Start sending my own music" }).click();
  await expect(artist).toHaveURL(/\/dashboard$/);
  await expect(artist.getByRole("navigation", { name: "Main" })).toBeVisible();

  await artist.goto("/pool/settings");
  await expect(artist.getByLabel("Name artists see")).toHaveValue("Ines Corvo");
  await expect(artist.getByRole("button", { name: "Start sending my own music" })).toHaveCount(0);
  await expect(artist.getByRole("button", { name: "Leave the pool" })).toBeVisible();
  await artist.getByRole("link", { name: "My music" }).click();
  await expect(artist).toHaveURL(/\/dashboard$/);
  await context.close();
});

test("a listener deletes the account by holding the button", async () => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/pool/settings");
  const button = page.getByRole("button", { name: "Delete my account" });
  await button.click();
  await expect(page.getByText("Hold the button until the bar is full.").last()).toBeVisible();
  await button.hover();
  await page.mouse.down();
  await expect(page).not.toHaveURL(/\/pool/);
  await page.mouse.up();

  await page.goto("/pool");
  await expect(page).toHaveURL(/\/sign-in/);
  await signIn();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in/);
});
